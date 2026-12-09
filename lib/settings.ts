import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { audit, db, nowIso } from "@/lib/db";
import {
  DEFAULT_RETENTION_YEARS,
  DOCUMENT_ROOT,
  ENTRY_DEADLINE_BUSINESS_DAYS,
  OWN_COMPANY_NAMES,
} from "@/lib/server/config";

// 管理画面から変えられる設定。未設定の項目は環境変数（なければ既定値）を使う。

export type Settings = {
  /** 確定した PDF の保存先。変更後に確定した文書から新しい場所に保存する */
  documentRoot: string;
  defaultRetentionYears: number;
  entryDeadlineDays: number;
  ownCompanyNames: string[];
};

type Key = "document_root" | "default_retention_years" | "entry_deadline_days" | "own_company_names";

function raw(): Partial<Record<Key, string>> {
  const rows = db().prepare("SELECT key, value FROM settings").all() as Array<{ key: Key; value: string }>;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function getSettings(): Settings {
  const r = raw();
  return {
    documentRoot: r.document_root ?? DOCUMENT_ROOT,
    defaultRetentionYears: r.default_retention_years ? Number(r.default_retention_years) : DEFAULT_RETENTION_YEARS,
    entryDeadlineDays: r.entry_deadline_days ? Number(r.entry_deadline_days) : ENTRY_DEADLINE_BUSINESS_DAYS,
    ownCompanyNames: r.own_company_names !== undefined ? splitNames(r.own_company_names) : OWN_COMPANY_NAMES,
  };
}

function splitNames(s: string): string[] {
  return s
    .split(/[,，\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 20);
}

/** 保存先の候補を確かめる（絶対パス・作成できる・書き込める） */
async function checkDocumentRoot(p: string): Promise<string | null> {
  if (!path.isAbsolute(p)) return "保存先は / から始まる絶対パスで指定してください";
  if (p.length > 500) return "保存先のパスが長すぎます";
  const resolved = path.resolve(p);
  if (resolved === "/" || resolved.split(path.sep).filter(Boolean).length < 2) {
    return "保存先にはルートに近すぎない専用のディレクトリを指定してください";
  }
  try {
    await fs.mkdir(resolved, { recursive: true });
    const probe = path.join(resolved, `.write-test-${process.pid}-${Date.now()}`);
    await fs.writeFile(probe, "");
    await fs.rm(probe);
  } catch (e) {
    return `保存先に書き込めません（${e instanceof Error ? e.message : String(e)}）`;
  }
  return null;
}

export async function updateSettings(
  actorId: number,
  input: { documentRoot?: unknown; defaultRetentionYears?: unknown; entryDeadlineDays?: unknown; ownCompanyNames?: unknown },
): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};
  const next: Partial<Record<Key, string>> = {};

  if (typeof input.documentRoot === "string") {
    const p = input.documentRoot.trim();
    const problem = await checkDocumentRoot(p);
    if (problem) errors.documentRoot = problem;
    else next.document_root = path.resolve(p);
  }
  if (input.defaultRetentionYears !== undefined) {
    const n = Number(input.defaultRetentionYears);
    if (!Number.isInteger(n) || n < 1 || n > 100) errors.defaultRetentionYears = "1〜100 の整数で指定してください";
    else next.default_retention_years = String(n);
  }
  if (input.entryDeadlineDays !== undefined) {
    const n = Number(input.entryDeadlineDays);
    if (!Number.isInteger(n) || n < 1 || n > 365) errors.entryDeadlineDays = "1〜365 の整数で指定してください";
    else next.entry_deadline_days = String(n);
  }
  if (typeof input.ownCompanyNames === "string") {
    next.own_company_names = splitNames(input.ownCompanyNames.slice(0, 2000)).join(",");
  }
  if (Object.keys(errors).length > 0) return errors;

  const before = getSettings();
  const now = nowIso();
  const stmt = db().prepare(
    "INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
  );
  for (const [k, v] of Object.entries(next)) stmt.run(k, v, actorId, now);
  audit("settings_updated", actorId, null, { before, after: getSettings() });
  return {};
}
