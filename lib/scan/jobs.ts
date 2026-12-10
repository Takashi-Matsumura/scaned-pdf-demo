import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { analyzePage } from "./image-checks";
import { checkPageWithVlm } from "./vlm";
import { extractMetadata } from "./extract";
import { getSettings } from "@/lib/settings";
import { checkPageSequence } from "./page-numbers";
import { getImagePpiByPage, getPageCount, getPageSizes, renderPage } from "./pdf";
import type { Issue, Job, PageResult, Verdict } from "./types";

// ジョブはメモリに、PDF とページ画像はローカルディスク（data/jobs）に置く。
// PDF は登録の申請まで残し、ジョブは保持期限を過ぎたら PDF ごと消す。

export const MAX_PAGES = 200;
/** 表示用の解像度（拡大しても読めるように高め） */
const DISPLAY_DPI = 200;
/** 巨大なページでメモリを使い切らないよう、画像化したときの長辺の上限を決める */
const MAX_LONG_SIDE_PX = 4000;
const MAX_PIXELS = 4000 * 4000;
/** PDF の仕様上の上限（200 インチ）を超える寸法は不正とみなす */
const MAX_PAGE_PT = 14400;
/** 解析・VLM 用は表示用を縮小して作る（閾値は 100dpi 相当で調整している） */
const ANALYSIS_SCALE = 0.5;
const VLM_CONCURRENCY = Math.max(1, Number(process.env.VLM_CONCURRENCY ?? 1));
const RETENTION_MS = Number(process.env.JOB_RETENTION_HOURS ?? 24) * 60 * 60 * 1000;
const DATA_DIR = path.join(process.cwd(), "data", "jobs");

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Store = {
  jobs: Map<string, Job>;
  events: EventEmitter;
  vlmActive: number;
  vlmWaiting: Array<() => void>;
};

// 開発時のホットリロードでも状態が消えないよう globalThis に置く
const g = globalThis as typeof globalThis & { __scanStore?: Store };
const store: Store =
  g.__scanStore ??
  (g.__scanStore = {
    jobs: new Map(),
    events: new EventEmitter().setMaxListeners(1000),
    vlmActive: 0,
    vlmWaiting: [],
  });

export function isValidJobId(id: string): boolean {
  return ID_RE.test(id);
}

export function getJob(id: string): Job | undefined {
  return store.jobs.get(id);
}

export function jobDir(id: string): string {
  if (!isValidJobId(id)) throw new Error("invalid job id");
  return path.join(DATA_DIR, id);
}

export function pageImagePath(id: string, page: number): string {
  return path.join(jobDir(id), `p-${page}.jpg`);
}

export function inputPdfPath(id: string): string {
  return path.join(jobDir(id), "input.pdf");
}

/** チェックとメタデータの読み取りがすべて終わったか */
export function isSettled(job: Job): boolean {
  return job.status !== "processing" && job.extraction.status !== "waiting" && job.extraction.status !== "running";
}

export function markRegistered(job: Job, documentId: number) {
  job.registeredDocumentId = documentId;
  emit(job);
}

/**
 * 申請しないスキャンを破棄する（二重スキャンだったときなど）。チェックが終わり、まだ申請していないものだけ。
 * 処理中に消すと処理が壊れるので、終わるまでは破棄できない
 */
export async function discardJob(job: Job): Promise<string | null> {
  if (!isSettled(job)) return "チェックが終わるまで破棄できません";
  if (job.registeredDocumentId !== null) return "登録を申請済みのため破棄できません";
  store.jobs.delete(job.id);
  await fs.rm(jobDir(job.id), { recursive: true, force: true });
  return null;
}

export function subscribe(id: string, listener: (job: Job) => void): () => void {
  const ev = `job:${id}`;
  store.events.on(ev, listener);
  return () => store.events.off(ev, listener);
}

function emit(job: Job) {
  store.events.emit(`job:${job.id}`, job);
}

async function withVlmSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (store.vlmActive >= VLM_CONCURRENCY) {
    await new Promise<void>((resolve) => store.vlmWaiting.push(resolve));
  }
  store.vlmActive++;
  try {
    return await fn();
  } finally {
    store.vlmActive--;
    store.vlmWaiting.shift()?.();
  }
}

const RANK: Record<Verdict, number> = { pending: 0, ok: 1, warn: 2, ng: 3 };

function worst(issues: Issue[]): Verdict {
  if (issues.some((i) => i.severity === "ng")) return "ng";
  if (issues.some((i) => i.severity === "warn")) return "warn";
  return "ok";
}

function pageVerdict(p: PageResult): Verdict {
  const v = worst(p.issues);
  // NG は VLM を待たずにすぐ返す。それ以外は全チェックが終わるまで保留
  if (v === "ng") return "ng";
  return p.stage === "done" ? v : "pending";
}

function jobVerdict(job: Job): Verdict {
  if (job.status === "error") return "ng";
  const verdicts = job.pages.map((p) => p.verdict);
  const docV = worst(job.documentIssues);
  if (job.status !== "done") {
    return verdicts.includes("ng") ? "ng" : "pending";
  }
  return [...verdicts, docV].reduce<Verdict>((a, b) => (RANK[b] > RANK[a] ? b : a), "ok");
}

async function cleanupExpired() {
  const now = Date.now();
  for (const [id, job] of store.jobs) {
    if (isSettled(job) && now - Date.parse(job.createdAt) > RETENTION_MS) {
      store.jobs.delete(id);
      await fs.rm(jobDir(id), { recursive: true, force: true });
    }
  }
  // サーバの再起動でメモリから消えたジョブのファイルも片付ける
  let names: string[] = [];
  try {
    names = await fs.readdir(DATA_DIR);
  } catch {
    return;
  }
  for (const name of names) {
    if (!isValidJobId(name) || store.jobs.has(name)) continue;
    const dir = path.join(DATA_DIR, name);
    const stat = await fs.stat(dir).catch(() => null);
    if (stat && now - stat.mtimeMs > 10 * 60_000) await fs.rm(dir, { recursive: true, force: true });
  }
}

/** アップロードされた PDF を保存し、チェックをバックグラウンドで開始する */
export async function createJob(fileName: string, pdf: Buffer, ownerId: number): Promise<Job> {
  await cleanupExpired();
  const id = randomUUID();
  const dir = jobDir(id);
  await fs.mkdir(dir, { recursive: true });
  const pdfPath = inputPdfPath(id);
  await fs.writeFile(pdfPath, pdf);

  const job: Job = {
    id,
    fileName: fileName.slice(0, 200),
    createdAt: new Date().toISOString(),
    status: "processing",
    pageCount: 0,
    pages: [],
    documentIssues: [],
    verdict: "pending",
    error: null,
    elapsedMs: null,
    ownerId,
    extraction: { status: "waiting", result: null, error: null },
    registeredDocumentId: null,
  };
  store.jobs.set(id, job);

  void runJob(job, pdfPath);
  return job;
}

async function runJob(job: Job, pdfPath: string) {
  const started = Date.now();
  const update = () => {
    for (const p of job.pages) p.verdict = pageVerdict(p);
    job.verdict = jobVerdict(job);
    emit(job);
  };

  try {
    const pageCount = await getPageCount(pdfPath);
    if (pageCount < 1) throw new Error("ページがありません");
    if (pageCount > MAX_PAGES) throw new Error(`ページ数が多すぎます（上限 ${MAX_PAGES} ページ）`);
    job.pageCount = pageCount;
    job.pages = Array.from({ length: pageCount }, (_, i) => ({
      page: i + 1,
      stage: "pending",
      metrics: null,
      vlm: null,
      issues: [],
      verdict: "pending",
      imageWidth: null,
      imageHeight: null,
    }));
    update();

    const ppiByPage = await getImagePpiByPage(pdfPath);
    const sizes = await getPageSizes(pdfPath, pageCount);
    const vlmTasks: Promise<void>[] = [];

    // ①画像解析は全ページを先に済ませ、すぐに結果を返す
    for (const page of job.pages) {
      // ページの寸法から解像度を決め、長辺が上限を超えないようにする
      const size = sizes.get(page.page);
      if (!size || !(size.w > 0 && size.h > 0) || size.w > MAX_PAGE_PT || size.h > MAX_PAGE_PT) {
        throw new Error(`${page.page}ページ目の寸法を読み取れないか、大きすぎます`);
      }
      const longSideIn = Math.max(size.w, size.h) / 72;
      const dpi = Math.max(1, Math.min(DISPLAY_DPI, Math.floor(MAX_LONG_SIDE_PX / longSideIn)));
      const raw = await renderPage(pdfPath, page.page, dpi);
      if (raw.width * raw.height > MAX_PIXELS) {
        throw new Error(`${page.page}ページ目の画像が大きすぎます`);
      }
      const source = () =>
        sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: raw.channels } });
      const png = await source()
        .resize(Math.round(raw.width * ANALYSIS_SCALE), Math.round(raw.height * ANALYSIS_SCALE))
        .png({ compressionLevel: 0 })
        .toBuffer();
      const ppi = ppiByPage.get(page.page) ?? null;
      const { metrics, issues, width, height } = await analyzePage(png, ppi);
      if (ppi === null) {
        issues.push({
          code: "no_scan_image",
          severity: "warn",
          message: "スキャン画像が含まれていないページです（電子作成の PDF の可能性）。",
          source: "image",
        });
      }
      const jpeg = await sharp(png).jpeg({ quality: 80 }).toBuffer(); // VLM に送る画像
      await fs.writeFile(pageImagePath(job.id, page.page), await source().jpeg({ quality: 80 }).toBuffer());
      page.metrics = metrics;
      page.issues = issues;
      page.imageWidth = width;
      page.imageHeight = height;
      page.stage = "image_checked";
      update();

      if (issues.some((i) => i.code === "blank")) {
        page.stage = "done";
        update();
        continue;
      }
      // ②VLM チェックはキューに積む（同時実行数は VLM_CONCURRENCY）
      vlmTasks.push(
        withVlmSlot(() => checkPageWithVlm(jpeg))
          .then((vlm) => {
            page.vlm = vlm;
            mergeVlmIssues(page);
          })
          .catch((e: unknown) => {
            page.issues.push({
              code: "vlm_failed",
              severity: "warn",
              message: `AIチェックを実行できませんでした（${e instanceof Error ? e.message : String(e)}）。目視で確認してください。`,
              source: "vlm",
            });
          })
          .finally(() => {
            page.stage = "done";
            update();
          }),
      );
    }

    await Promise.all(vlmTasks);
    job.documentIssues = checkPageSequence(job.pages);
    job.status = "done";
  } catch (e) {
    job.status = "error";
    job.error = e instanceof Error ? e.message : String(e);
  } finally {
    job.elapsedMs = Date.now() - started;
    if (job.status === "error") await fs.rm(pdfPath, { force: true });
    update();
  }

  // ③再スキャンが不要なら、登録用のメタデータを読み取る
  if (job.status !== "done" || job.verdict === "ng") {
    job.extraction = { status: "skipped", result: null, error: null };
    update();
    return;
  }
  job.extraction = { status: "running", result: null, error: null };
  update();
  try {
    const pageNos = job.pageCount > 1 ? [1, job.pageCount] : [1];
    const images = await Promise.all(
      pageNos.map((n) =>
        sharp(pageImagePath(job.id, n))
          .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 85 })
          .toBuffer(),
      ),
    );
    const result = await withVlmSlot(() => extractMetadata(images, getSettings().ownCompanyNames));
    job.extraction = { status: "done", result, error: null };
  } catch (e) {
    job.extraction = { status: "error", result: null, error: e instanceof Error ? e.message : String(e) };
  }
  update();
}

function mergeVlmIssues(page: PageResult) {
  const vlm = page.vlm;
  if (!vlm?.foreignObject) return;
  const where = vlm.foreignObjectWhere ? `（${vlm.foreignObjectWhere}）` : "";
  const fromImage = page.issues.find((i) => i.code === "foreign_object");
  if (fromImage) {
    // 画像解析と VLM の両方が検出 → NG
    fromImage.severity = "ng";
    fromImage.message = `指や付箋などが写り込んでいます${where}。取り除いて再スキャンしてください。`;
  } else {
    page.issues.push({
      code: "foreign_object",
      severity: "warn",
      message: `AIが写り込みの可能性を検出しました${where}。目視で確認してください。`,
      source: "vlm",
    });
  }
}
