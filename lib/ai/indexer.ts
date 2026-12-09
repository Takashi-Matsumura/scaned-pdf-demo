import "server-only";
import sharp from "sharp";
import { audit, db, nowIso, transaction } from "@/lib/db";
import { documentFilePath, getDocument } from "@/lib/docs/repository";
import { renderPage } from "@/lib/scan/pdf";
import { embed, ocrPage } from "./local";
import { invalidateVectorCache } from "./search";

// 登録が確定した文書の本文を、ページごとに読み取って検索用に保存する。
// サーバの中で 1 件ずつ順に処理する（OCR は重いため並列にしない）。

const CHUNK = 400;
const OVERLAP = 80;

type State = { running: boolean; started: boolean };
const g = globalThis as unknown as { __indexer?: State };
const state: State = (g.__indexer ??= { running: false, started: false });

/** 長い本文を、少し重ねながら一定の長さに区切る */
export function chunkText(text: string): string[] {
  const t = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!t) return [];
  if (t.length <= CHUNK) return [t];
  const out: string[] = [];
  for (let start = 0; start < t.length; start += CHUNK - OVERLAP) {
    out.push(t.slice(start, start + CHUNK));
    if (start + CHUNK >= t.length) break;
  }
  return out;
}

async function pageJpeg(pdf: string, page: number): Promise<Buffer> {
  const raw = await renderPage(pdf, page, 150);
  return sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: raw.channels } })
    .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
}

function setStatus(id: number, status: string, extra: { error?: string | null; pagesDone?: number } = {}) {
  db()
    .prepare(
      "UPDATE documents SET text_status = ?, text_error = ?, text_pages_done = COALESCE(?, text_pages_done) WHERE id = ? AND status IN ('registered', 'deleted')",
    )
    .run(status, extra.error ?? null, extra.pagesDone ?? null, id);
}

async function indexOne(id: number) {
  const doc = getDocument(id);
  if (!doc || doc.status !== "registered") return;
  const pdf = documentFilePath(doc);
  if (!pdf) throw new Error("PDF が見つかりません");
  setStatus(id, "running");
  const started = Date.now();
  // ページ単位で保存する（途中で止まっても、次は続きから読む）
  for (let page = doc.text_pages_done + 1; page <= doc.page_count; page++) {
    const text = await ocrPage(await pageJpeg(pdf, page));
    const pieces = chunkText(text);
    const vectors: Float32Array[] = [];
    for (let i = 0; i < pieces.length; i += 16) vectors.push(...(await embed(pieces.slice(i, i + 16))));
    transaction(() => {
      const current = getDocument(id);
      if (!current || current.status !== "registered") return; // 処理中に廃棄された
      db().prepare("DELETE FROM document_pages WHERE document_id = ? AND page = ?").run(id, page);
      db().prepare("DELETE FROM page_fts WHERE document_id = ? AND page = ?").run(id, page);
      db().prepare("DELETE FROM chunks WHERE document_id = ? AND page = ?").run(id, page);
      db().prepare("INSERT INTO document_pages (document_id, page, text) VALUES (?, ?, ?)").run(id, page, text);
      db().prepare("INSERT INTO page_fts (document_id, page, text) VALUES (?, ?, ?)").run(id, page, text);
      const ins = db().prepare("INSERT INTO chunks (document_id, page, text, embedding) VALUES (?, ?, ?, ?)");
      pieces.forEach((p, i) => ins.run(id, page, p, new Uint8Array(vectors[i].buffer)));
      setStatus(id, "running", { pagesDone: page });
    });
    invalidateVectorCache();
  }
  const chars = (db().prepare("SELECT COALESCE(SUM(LENGTH(text)), 0) AS n FROM document_pages WHERE document_id = ?").get(id) as { n: number }).n;
  setStatus(id, "done");
  audit("text_indexed", null, id, { pages: doc.page_count, chars, elapsedMs: Date.now() - started, at: nowIso() });
}

async function loop() {
  if (state.running) return;
  state.running = true;
  try {
    for (;;) {
      const next = db()
        .prepare("SELECT id FROM documents WHERE status = 'registered' AND text_status = 'queued' ORDER BY id LIMIT 1")
        .get() as { id: number } | undefined;
      if (!next) break;
      try {
        await indexOne(next.id);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error(`本文の読み取りに失敗しました（文書 ${next.id}）:`, message);
        setStatus(next.id, "error", { error: message.slice(0, 500) });
      }
    }
  } finally {
    state.running = false;
  }
}

/** 本文の読み取りを始める（すでに動いていれば何もしない） */
export function kickIndexer() {
  if (!state.started) {
    state.started = true;
    // 前回、処理の途中でサーバが止まった文書は、続きから読み直す
    db().prepare("UPDATE documents SET text_status = 'queued' WHERE text_status = 'running'").run();
  }
  void loop();
}

/** 読み直しの予約（失敗したもの、または指定した文書） */
export function requeue(documentId?: number): number {
  const r = documentId
    ? db()
        .prepare("UPDATE documents SET text_status = 'queued', text_pages_done = 0, text_error = NULL WHERE id = ? AND status = 'registered'")
        .run(documentId)
    : db()
        .prepare("UPDATE documents SET text_status = 'queued', text_pages_done = 0, text_error = NULL WHERE status = 'registered' AND text_status = 'error'")
        .run();
  kickIndexer();
  return Number(r.changes);
}

export function indexerSummary() {
  const rows = db()
    .prepare("SELECT text_status AS s, COUNT(*) AS n FROM documents WHERE status = 'registered' GROUP BY text_status")
    .all() as Array<{ s: string; n: number }>;
  return { ...Object.fromEntries(rows.map((r) => [r.s, r.n])), running: state.running } as Record<string, number> & { running: boolean };
}
