import "server-only";
import { createHash } from "node:crypto";
import { audit, db, nowIso, transaction } from "@/lib/db";
import { DEPT_CODE_RE } from "@/lib/auth/admin";
import { BOX3_API_TOKEN, BOX3_BASE_URL, BOX3_SYNC_ENABLED } from "@/lib/server/config";

// BoX3 の組織階層（本部 → 部 → 課）のうち「部」を、このアプリの部門マスタとそろえる。
// - 照合には box3_key を使う（BoX3 の API には ID がないため）。部の code は本部ごとの連番（01, 02 …）なので、
//   「本部の code/部の code」で照合する。code がなければ本部名・部名を使う
// - 部を持たない本部（事業部など）は、本部そのものを 1 つの部門として取り込む
// - 部門コードは確定した PDF の保存先のフォルダ名なので、既存の部門のコードは変えない
// - BoX3 からなくなった部門は消さず box3_missing = 1 にし、新しく選ぶ候補から外す
// - API トークンはサーバの中だけで使い、ログやエラーメッセージに出さない

const ENDPOINT = "/api/v1/organization/departments";
const TIMEOUT_MS = 15_000;

export class Box3Error extends Error {}

type Box3Unit = { code?: unknown; name?: unknown };
type Box3Response = {
  data?: {
    organizations?: Array<{ name?: unknown; isPrimary?: unknown; departments?: Array<Box3Unit & { sections?: Box3Unit[] }> }>;
  };
};

/** BoX3 の部（このアプリの部門の候補） */
export type Box3Section = {
  key: string;
  code: string | null;
  name: string;
  parentCode: string | null;
  parentName: string;
  /** 部を持たない本部を、そのまま部門として扱う */
  isDivision?: boolean;
};

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function sectionKey(code: string | null, parentCode: string | null, parentName: string, name: string): string {
  if (code) return `code:${parentCode ?? `name:${parentName}`}/${code}`;
  return `name:${parentName}/${name}`;
}

/** 部門コードの候補にする BoX3 の値。部の code は本部ごとの連番なので「本部の code-部の code」にする */
function box3CodeOf(s: Box3Section): string | null {
  if (s.isDivision) return s.parentCode;
  if (!s.code) return null;
  return s.parentCode ? `${s.parentCode}-${s.code}` : s.code;
}

/** BoX3 から部の一覧を取得する。失敗したら管理者向けの日本語メッセージで Box3Error を投げる */
export async function fetchBox3Sections(): Promise<{ organizationName: string; sections: Box3Section[] }> {
  if (!BOX3_SYNC_ENABLED) throw new Box3Error("BoX3 との同期は設定されていません（環境変数 BOX3_API_TOKEN が必要です）");
  let res: Response;
  try {
    res = await fetch(`${BOX3_BASE_URL}${ENDPOINT}`, {
      headers: { authorization: `Bearer ${BOX3_API_TOKEN}`, accept: "application/json" },
      cache: "no-store",
      // 転送には従わない（ログイン画面などの HTML を読まないため）
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    console.error("[box3] departments fetch failed:", e instanceof Error ? `${e.name}: ${(e.cause as { code?: string })?.code ?? e.message}` : e);
    throw new Box3Error(
      timeout
        ? "BoX3 から時間内に応答がありませんでした。しばらくしてからやり直してください"
        : "BoX3 に接続できませんでした。BoX3 が動いているか、このサーバから BoX3 に届くかを確認してください",
    );
  }
  if (res.status === 401) {
    throw new Box3Error("BoX3 の API トークンが無効か、有効期限が切れています。BoX3 でトークンを発行し直し、BOX3_API_TOKEN を更新してください");
  }
  if (res.status === 403) {
    throw new Box3Error("BoX3 の API トークンに「組織階層の読み取り（organization:departments:read）」の権限がありません");
  }
  if (!res.ok) {
    console.error("[box3] departments fetch: HTTP", res.status);
    throw new Box3Error(`BoX3 がエラーを返しました（HTTP ${res.status}）。しばらくしてからやり直してください`);
  }
  let body: Box3Response;
  try {
    body = (await res.json()) as Box3Response;
  } catch {
    throw new Box3Error("BoX3 の応答を読み取れませんでした");
  }
  const orgs = Array.isArray(body.data?.organizations) ? body.data.organizations : null;
  if (!orgs) throw new Box3Error("BoX3 の応答の形式が想定と違います");
  // 主の組織（公開中の組織）だけを使う。予定中の組織改編などは取り込まない
  const org = orgs.find((o) => o.isPrimary === true) ?? (orgs.length === 1 ? orgs[0] : undefined);
  if (!org) throw new Box3Error("BoX3 の応答に主の組織（isPrimary）がありません");

  const sections: Box3Section[] = [];
  for (const dept of Array.isArray(org.departments) ? org.departments : []) {
    const parentName = text(dept.name);
    const parentCode = text(dept.code) || null;
    const secs = (Array.isArray(dept.sections) ? dept.sections : []).filter((sec) => text(sec.name));
    if (secs.length === 0 && parentName) {
      // 部を持たない本部：本部そのものを部門にする（照合値は部と重ならないよう div: を付ける）
      const key = parentCode ? `div:${parentCode}` : `div:name:${parentName}`;
      sections.push({ key, code: parentCode, name: parentName, parentCode, parentName, isDivision: true });
      continue;
    }
    for (const sec of secs) {
      const name = text(sec.name);
      if (!name) continue;
      const code = text(sec.code) || null;
      sections.push({ key: sectionKey(code, parentCode, parentName, name), code, name, parentCode, parentName });
    }
  }
  return { organizationName: text(org.name), sections };
}

type DeptRow = {
  id: number;
  code: string;
  name: string;
  box3_key: string | null;
  box3_parent_name: string | null;
  box3_missing: number;
};

export type SyncAddition = {
  key: string;
  name: string;
  parentName: string;
  box3Code: string | null;
  /** 部門コードの候補。codeGenerated なら自動で作った値なので、管理者が確かめて書き換える */
  proposedCode: string;
  codeGenerated: boolean;
  note: string | null;
  /** 部を持たない本部を、そのまま部門にする */
  isDivision: boolean;
};
export type SyncChange = {
  departmentId: number;
  code: string;
  key: string;
  before: { name: string; parentName: string | null };
  after: { name: string; parentName: string };
  /** rename: 名前が変わった / parent: 本部が変わった / restore: BoX3 に戻った / link: 手動で作った部門を BoX3 と結び付ける */
  kinds: Array<"rename" | "parent" | "restore" | "link">;
};
export type SyncMissing = { departmentId: number; code: string; name: string; parentName: string | null };
export type SyncSkipped = { name: string; parentName: string; box3Code: string | null; reason: string };

export type SyncPlan = {
  organizationName: string;
  additions: SyncAddition[];
  changes: SyncChange[];
  missing: SyncMissing[];
  skipped: SyncSkipped[];
  unchanged: number;
  /** 確認した一覧と反映するときの一覧が同じかを確かめるための値 */
  fingerprint: string;
};

/** BoX3 の部の一覧と、このアプリの部門を突き合わせて、反映する内容を作る（まだ何も書き込まない） */
export function buildSyncPlan(organizationName: string, sections: Box3Section[]): SyncPlan {
  const depts = db()
    .prepare("SELECT id, code, name, box3_key, box3_parent_name, box3_missing FROM departments ORDER BY code")
    .all() as DeptRow[];
  const byKey = new Map(depts.filter((d) => d.box3_key).map((d) => [d.box3_key as string, d]));
  const byCode = new Map(depts.map((d) => [d.code, d]));
  const usedCodes = new Set(depts.map((d) => d.code));

  // 同じ照合値の部が複数あると、どれと結び付けるか決められないので取り込まない
  const count = new Map<string, number>();
  for (const s of sections) count.set(s.key, (count.get(s.key) ?? 0) + 1);

  const plan: Omit<SyncPlan, "fingerprint"> = { organizationName, additions: [], changes: [], missing: [], skipped: [], unchanged: 0 };
  const seen = new Set<string>();
  const linkedNow = new Set<number>();
  const pendingAdds: Array<Box3Section> = [];

  for (const s of sections) {
    if ((count.get(s.key) ?? 0) > 1) {
      plan.skipped.push({
        name: s.name,
        parentName: s.parentName,
        box3Code: box3CodeOf(s),
        reason: box3CodeOf(s) ? `BoX3 に code「${box3CodeOf(s)}」の部が複数あります` : "BoX3 に同じ本部・同じ名前の部が複数あります",
      });
      continue;
    }
    seen.add(s.key);
    const linked = byKey.get(s.key);
    if (linked) {
      const kinds: SyncChange["kinds"] = [];
      if (linked.name !== s.name) kinds.push("rename");
      if ((linked.box3_parent_name ?? "") !== s.parentName) kinds.push("parent");
      if (linked.box3_missing === 1) kinds.push("restore");
      if (kinds.length === 0) plan.unchanged++;
      else plan.changes.push(change(linked, s, kinds));
      continue;
    }
    // 手動で作った（BoX3 と結び付いていない）部門で、コードが同じものは同じ部門とみなして結び付ける
    const upper = box3CodeOf(s)?.toUpperCase() ?? null;
    const manual = upper ? byCode.get(upper) : undefined;
    if (manual && !manual.box3_key && !linkedNow.has(manual.id)) {
      linkedNow.add(manual.id);
      const kinds: SyncChange["kinds"] = ["link"];
      if (manual.name !== s.name) kinds.push("rename");
      plan.changes.push(change(manual, s, kinds));
      continue;
    }
    pendingAdds.push(s);
  }

  // 追加する部門のコード：BoX3 の code が形式に合い、まだ使われていなければ大文字にしてそのまま使う。
  // 空・形式違い・重複なら BX001 から順に候補を作る（反映前に管理者が書き換えられる）
  let seq = 1;
  const nextGenerated = () => {
    let c: string;
    do c = `BX${String(seq++).padStart(3, "0")}`;
    while (usedCodes.has(c));
    return c;
  };
  for (const s of pendingAdds) {
    const box3Code = box3CodeOf(s);
    const upper = box3Code?.toUpperCase() ?? "";
    let proposedCode: string;
    let note: string | null = null;
    if (upper && DEPT_CODE_RE.test(upper) && !usedCodes.has(upper)) {
      proposedCode = upper;
    } else {
      proposedCode = nextGenerated();
      note = !box3Code
        ? "BoX3 に code がありません"
        : !DEPT_CODE_RE.test(upper)
          ? `BoX3 の code「${box3Code}」は部門コードの形式に合いません`
          : `code「${upper}」はほかの部門で使われています`;
    }
    usedCodes.add(proposedCode);
    plan.additions.push({
      key: s.key,
      name: s.name,
      parentName: s.parentName,
      box3Code,
      proposedCode,
      codeGenerated: note !== null,
      note,
      isDivision: s.isDivision === true,
    });
  }

  for (const d of depts) {
    if (d.box3_key && d.box3_missing === 0 && !seen.has(d.box3_key)) {
      plan.missing.push({ departmentId: d.id, code: d.code, name: d.name, parentName: d.box3_parent_name });
    }
  }

  const fingerprint = createHash("sha256").update(JSON.stringify(plan)).digest("hex");
  return { ...plan, fingerprint };
}

function change(d: DeptRow, s: Box3Section, kinds: SyncChange["kinds"]): SyncChange {
  return {
    departmentId: d.id,
    code: d.code,
    key: s.key,
    before: { name: d.name, parentName: d.box3_parent_name },
    after: { name: s.name, parentName: s.parentName },
    kinds,
  };
}

export type ApplyResult =
  | { ok: true; added: number; changed: number; missing: number }
  | { ok: false; error: string; stale?: boolean; codeErrors?: Record<string, string> };

/**
 * 確認した内容を反映する。BoX3 から取り直して作った内容が、確認したもの（fingerprint）と違えば反映しない。
 * codes は追加する部門のコード（照合値 → コード）。管理者が書き換えた値を受け取る
 */
export async function applySync(actorId: number, fingerprint: unknown, codesRaw: unknown, skipRaw: unknown = []): Promise<ApplyResult> {
  const { organizationName, sections } = await fetchBox3Sections();
  const plan = buildSyncPlan(organizationName, sections);
  if (typeof fingerprint !== "string" || fingerprint !== plan.fingerprint) {
    return { ok: false, stale: true, error: "確認したあとに BoX3 またはこのアプリの部門が変わりました。もう一度「BoX3 から同期」で確認してください" };
  }
  const codes = (codesRaw && typeof codesRaw === "object" ? codesRaw : {}) as Record<string, unknown>;
  // 管理者が「取り込む」を外した追加は、今回は取り込まない（次の同期でまた候補に出る）
  const skip = new Set(Array.isArray(skipRaw) ? skipRaw.filter((k): k is string => typeof k === "string") : []);
  const additions = plan.additions.filter((a) => !skip.has(a.key));

  // 追加する部門のコードを確かめる（形式・既存の部門と重複しない・追加するもの同士で重複しない）
  const existing = new Set((db().prepare("SELECT code FROM departments").all() as Array<{ code: string }>).map((r) => r.code));
  const chosen = new Map<string, string>();
  const codeErrors: Record<string, string> = {};
  const taken = new Map<string, string>();
  for (const a of additions) {
    const raw = codes[a.key];
    const code = (typeof raw === "string" ? raw : a.proposedCode).trim().toUpperCase();
    if (!DEPT_CODE_RE.test(code)) codeErrors[a.key] = "英大文字・数字・「-」「_」の 20 文字以内にしてください";
    else if (existing.has(code)) codeErrors[a.key] = "ほかの部門で使われています";
    else if (taken.has(code)) codeErrors[a.key] = "追加するほかの部門と重なっています";
    else taken.set(code, a.key);
    chosen.set(a.key, code);
  }
  if (Object.keys(codeErrors).length > 0) return { ok: false, error: "部門コードを確認してください", codeErrors };

  const now = nowIso();
  transaction(() => {
    const d = db();
    const insert = d.prepare(
      "INSERT INTO departments (code, name, created_at, box3_key, box3_parent_name, box3_missing, box3_synced_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
    );
    for (const a of additions) insert.run(chosen.get(a.key) as string, a.name, now, a.key, a.parentName, now);
    const update = d.prepare(
      "UPDATE departments SET name = ?, box3_key = ?, box3_parent_name = ?, box3_missing = 0, box3_synced_at = ? WHERE id = ?",
    );
    for (const c of plan.changes) update.run(c.after.name, c.key, c.after.parentName, now, c.departmentId);
    const markMissing = d.prepare("UPDATE departments SET box3_missing = 1, box3_synced_at = ? WHERE id = ?");
    for (const m of plan.missing) markMissing.run(now, m.departmentId);
    // 変わらなかった部門も、同期した日時だけ更新する
    d.prepare("UPDATE departments SET box3_synced_at = ? WHERE box3_key IS NOT NULL AND box3_missing = 0").run(now);

    audit("departments_synced", actorId, null, {
      organizationName,
      added: additions.map((a) => ({ code: chosen.get(a.key), name: a.name, parentName: a.parentName, box3Code: a.box3Code })),
      changed: plan.changes.map((c) => ({ code: c.code, kinds: c.kinds, before: c.before, after: c.after })),
      missing: plan.missing.map((m) => ({ code: m.code, name: m.name })),
      skipped: plan.skipped.length,
      notImported: plan.additions.filter((a) => skip.has(a.key)).map((a) => a.name),
      unchanged: plan.unchanged,
    });
  });
  return { ok: true, added: additions.length, changed: plan.changes.length, missing: plan.missing.length };
}
