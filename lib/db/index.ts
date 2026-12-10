import "server-only";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { DB_PATH } from "@/lib/server/config";
import { nowIso, openDatabase } from "./core";

export { nowIso };

// 開発時のホットリロードで接続が増えないよう globalThis に置く
const g = globalThis as typeof globalThis & { __appDb?: DatabaseSync };

export function db(): DatabaseSync {
  return (g.__appDb ??= openDatabase(DB_PATH));
}

/** BEGIN IMMEDIATE で囲んで実行する（同期処理のみ） */
export function transaction<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    d.exec("COMMIT");
    return result;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

// ---- 監査ログ ----

export type AuditAction =
  | "login"
  | "login_failed"
  | "login_oidc_failed"
  | "oidc_linked"
  | "user_auto_created"
  | "user_approved"
  | "user_rejected"
  | "user_deleted"
  | "logout"
  | "password_changed"
  | "user_created"
  | "user_updated"
  | "password_reset"
  | "department_created"
  | "departments_synced"
  | "document_registered"
  | "document_confirmed"
  | "document_rejected"
  | "document_viewed"
  | "index_exported"
  | "settings_updated"
  | "document_corrected"
  | "document_deleted"
  | "document_restored"
  | "disposal_requested"
  | "disposal_cancelled"
  | "document_disposed"
  | "paper_disposed"
  | "link_added"
  | "link_removed"
  | "text_indexed"
  | "ai_search";

const GENESIS = "0".repeat(64);

function auditHash(prev: string, at: string, userId: number | null, action: string, documentId: number | null, detail: string) {
  return createHash("sha256")
    .update(JSON.stringify([prev, at, userId, action, documentId, detail]))
    .digest("hex");
}

/** 監査ログに1行追記する。呼び出し側のトランザクションの中でも外でも使える */
export function audit(action: AuditAction, userId: number | null, documentId: number | null, detail: Record<string, unknown> = {}) {
  const d = db();
  const last = d.prepare("SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1").get() as { hash: string } | undefined;
  const prev = last?.hash ?? GENESIS;
  const at = nowIso();
  const detailJson = JSON.stringify(detail);
  d.prepare(
    "INSERT INTO audit_log (at, user_id, action, document_id, detail, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(at, userId, action, documentId, detailJson, prev, auditHash(prev, at, userId, action, documentId, detailJson));
}

export type AuditRow = {
  id: number;
  at: string;
  user_id: number | null;
  user_name: string | null;
  action: AuditAction;
  document_id: number | null;
  detail: string;
};

/** ハッシュの連鎖をたどり、書き換え・削除・挿入がないかを確かめる */
export function verifyAuditChain(): { ok: boolean; count: number; brokenAt: number | null } {
  const rows = db()
    .prepare("SELECT id, at, user_id, action, document_id, detail, prev_hash, hash FROM audit_log ORDER BY id")
    .all() as Array<{
    id: number;
    at: string;
    user_id: number | null;
    action: string;
    document_id: number | null;
    detail: string;
    prev_hash: string;
    hash: string;
  }>;
  let prev = GENESIS;
  for (const r of rows) {
    if (r.prev_hash !== prev || auditHash(prev, r.at, r.user_id, r.action, r.document_id, r.detail) !== r.hash) {
      return { ok: false, count: rows.length, brokenAt: r.id };
    }
    prev = r.hash;
  }
  return { ok: true, count: rows.length, brokenAt: null };
}
