import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { audit, db, nowIso, transaction } from "@/lib/db";
import { ALL_DEPARTMENT_ROLES, CONFIRM_ROLES, type CurrentUser } from "@/lib/auth/roles";
import { DOCUMENT_ROOT, ENTRY_DEADLINE_BUSINESS_DAYS, STAGING_DIR } from "@/lib/server/config";
import {
  buildFileName,
  businessDaysBetween,
  documentCode,
  todayJst,
  type DocumentMetadata,
} from "./metadata";

export type Department = { id: number; code: string; name: string };

// node:sqlite の行はプロトタイプのないオブジェクトなので、クライアントに渡せる普通のオブジェクトにする
function plain<T>(row: unknown): T {
  return { ...(row as object) } as T;
}

export function listDepartments(): Department[] {
  return db().prepare("SELECT id, code, name FROM departments ORDER BY code").all().map((r) => plain<Department>(r));
}

export function getDepartment(id: number): Department | undefined {
  const row = db().prepare("SELECT id, code, name FROM departments WHERE id = ?").get(id);
  return row ? plain<Department>(row) : undefined;
}

export type DocumentStatus = "pending" | "registered" | "rejected";

export const STATUS_LABEL: Record<DocumentStatus, string> = {
  pending: "確認待ち",
  registered: "登録済み",
  rejected: "差し戻し",
};

export type DocumentRow = {
  id: number;
  status: DocumentStatus;
  department_id: number;
  department_code: string;
  department_name: string;
  doc_type: string;
  title: string;
  txn_date: string;
  counterparty: string;
  amount: number | null;
  received_date: string;
  contract_start: string | null;
  contract_end: string | null;
  auto_renewal: string;
  voucher_no: string;
  confidentiality: string;
  retention_until: string;
  paper_disposition: string;
  paper_location: string;
  notes: string;
  original_file_name: string;
  page_count: number;
  min_ppi: number | null;
  quality_verdict: string;
  quality_note: string;
  late_entry: number;
  sha256: string;
  size_bytes: number;
  staging_path: string | null;
  stored_path: string | null;
  registered_by: number;
  registered_by_name: string;
  registered_at: string;
  confirmed_by: number | null;
  confirmed_by_name: string | null;
  confirmed_at: string | null;
  rejected_by_name: string | null;
  rejected_at: string | null;
  rejected_reason: string | null;
};

const SELECT_DOCUMENT = `
  SELECT doc.*, dep.code AS department_code, dep.name AS department_name,
         ru.name AS registered_by_name, cu.name AS confirmed_by_name, xu.name AS rejected_by_name
    FROM documents doc
    JOIN departments dep ON dep.id = doc.department_id
    JOIN users ru ON ru.id = doc.registered_by
    LEFT JOIN users cu ON cu.id = doc.confirmed_by
    LEFT JOIN users xu ON xu.id = doc.rejected_by`;

export function getDocument(id: number): DocumentRow | undefined {
  const row = db().prepare(`${SELECT_DOCUMENT} WHERE doc.id = ?`).get(id);
  return row ? plain<DocumentRow>(row) : undefined;
}

export function canViewDocument(user: CurrentUser, doc: Pick<DocumentRow, "department_id">): boolean {
  return ALL_DEPARTMENT_ROLES.includes(user.role) || doc.department_id === user.departmentId;
}

/** 確定・差し戻しできるか。登録を申請した本人は確定できない（二人の目で確かめる） */
export function confirmBlocker(user: CurrentUser, doc: DocumentRow): string | null {
  if (doc.status !== "pending") return "確認待ちの文書ではありません";
  if (!CONFIRM_ROLES.includes(user.role)) return "確定・差し戻しは確認者・部門管理者・システム管理者が行います";
  if (user.role !== "admin" && doc.department_id !== user.departmentId) return "他部門の文書は確定できません";
  if (doc.registered_by === user.id) return "登録を申請した本人は確定できません。別の確認者に依頼してください";
  return null;
}

async function sha256File(file: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer);
    size += (chunk as Buffer).length;
  }
  return { sha256: hash.digest("hex"), size };
}

/** 保存先のフォルダの外を指していないことを確かめて絶対パスにする */
function resolveInside(root: string, rel: string): string {
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error("保存先のパスが不正です");
  return abs;
}

export function documentFilePath(doc: Pick<DocumentRow, "status" | "staging_path" | "stored_path">): string | null {
  if (doc.status === "registered" && doc.stored_path) return resolveInside(DOCUMENT_ROOT, doc.stored_path);
  if (doc.status === "pending" && doc.staging_path) return resolveInside(STAGING_DIR, doc.staging_path);
  return null;
}

function metadataColumns(m: DocumentMetadata) {
  return {
    department_id: m.departmentId,
    doc_type: m.docType,
    title: m.title,
    txn_date: m.txnDate,
    counterparty: m.counterparty,
    amount: m.amount,
    received_date: m.receivedDate,
    contract_start: m.contractStart,
    contract_end: m.contractEnd,
    auto_renewal: m.autoRenewal,
    voucher_no: m.voucherNo,
    confidentiality: m.confidentiality,
    retention_until: m.retentionUntil,
    paper_disposition: m.paperDisposition,
    paper_location: m.paperLocation,
    notes: m.notes,
  };
}

export type QualitySummary = {
  pageCount: number;
  minPpi: number | null;
  verdict: "ok" | "warn";
  note: string;
};

/** 登録を申請する。PDF を確認待ちの置き場所へ移し、文書を「確認待ち」で記録する */
export async function registerDocument(
  user: CurrentUser,
  sourcePdf: string,
  originalFileName: string,
  m: DocumentMetadata,
  quality: QualitySummary,
): Promise<number> {
  await fs.mkdir(STAGING_DIR, { recursive: true });
  const stagingName = `${randomUUID()}.pdf`;
  const stagingAbs = resolveInside(STAGING_DIR, stagingName);
  await fs.copyFile(sourcePdf, stagingAbs, fs.constants.COPYFILE_EXCL);
  try {
    const { sha256, size } = await sha256File(stagingAbs);
    const now = nowIso();
    const late = businessDaysBetween(m.receivedDate, todayJst()) > ENTRY_DEADLINE_BUSINESS_DAYS;
    const c = metadataColumns(m);
    return transaction(() => {
      const r = db()
        .prepare(
          `INSERT INTO documents (status, department_id, doc_type, title, txn_date, counterparty, amount, received_date,
             contract_start, contract_end, auto_renewal, voucher_no, confidentiality, retention_until, paper_disposition,
             paper_location, notes, original_file_name, page_count, min_ppi, quality_verdict, quality_note, late_entry,
             sha256, size_bytes, staging_path, registered_by, registered_at, updated_at)
           VALUES ('pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          c.department_id,
          c.doc_type,
          c.title,
          c.txn_date,
          c.counterparty,
          c.amount,
          c.received_date,
          c.contract_start,
          c.contract_end,
          c.auto_renewal,
          c.voucher_no,
          c.confidentiality,
          c.retention_until,
          c.paper_disposition,
          c.paper_location,
          c.notes,
          originalFileName.slice(0, 200),
          quality.pageCount,
          quality.minPpi,
          quality.verdict,
          quality.note.slice(0, 1000),
          late ? 1 : 0,
          sha256,
          size,
          stagingName,
          user.id,
          now,
          now,
        );
      const id = Number(r.lastInsertRowid);
      audit("document_registered", user.id, id, { metadata: m, sha256, size, lateEntry: late, quality });
      return id;
    });
  } catch (e) {
    await fs.rm(stagingAbs, { force: true });
    throw e;
  }
}

/** 変更前と変更後で値が違う項目を挙げる（監査ログ用） */
function diffMetadata(doc: DocumentRow, m: DocumentMetadata) {
  const after = metadataColumns(m);
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const [k, v] of Object.entries(after)) {
    const before = doc[k as keyof DocumentRow];
    if (before !== v) changes[k] = { before, after: v };
  }
  return changes;
}

/**
 * 登録を確定する。規則どおりのファイル名で保存先に書き出し（上書き不可・読み取り専用）、
 * メタデータの写し（.json）を横に置き、版 1 として記録する。
 */
export async function confirmDocument(user: CurrentUser, id: number, m: DocumentMetadata): Promise<void> {
  const doc = getDocument(id);
  if (!doc) throw new UserError("文書が見つかりません", 404);
  const blocker = confirmBlocker(user, doc);
  if (blocker) throw new UserError(blocker, 403);
  if (m.departmentId !== doc.department_id && user.role !== "admin") {
    throw new UserError("部門の変更はシステム管理者だけが行えます", 403);
  }
  const dept = getDepartment(m.departmentId);
  if (!dept) throw new UserError("部門が見つかりません", 400);

  const staging = documentFilePath(doc);
  if (!staging) throw new UserError("確認待ちの PDF が見つかりません", 500);
  const staged = await sha256File(staging);
  if (staged.sha256 !== doc.sha256) {
    throw new UserError("確認待ちの PDF が申請時から変わっています。確定を中止しました", 409);
  }

  const fileName = buildFileName(id, m);
  const rel = path.join(dept.code, m.txnDate.slice(0, 4), fileName);
  const finalAbs = resolveInside(DOCUMENT_ROOT, rel);
  const sidecarAbs = finalAbs.replace(/\.pdf$/, ".json");
  await fs.mkdir(path.dirname(finalAbs), { recursive: true });
  await fs.copyFile(staging, finalAbs, fs.constants.COPYFILE_EXCL);
  try {
    const written = await sha256File(finalAbs);
    if (written.sha256 !== doc.sha256) throw new Error("保存した PDF のハッシュ値が一致しません");
    await fs.chmod(finalAbs, 0o444);

    const now = nowIso();
    const changes = diffMetadata(doc, m);
    const sidecar = {
      documentId: documentCode(id),
      fileName,
      sha256: doc.sha256,
      sizeBytes: doc.size_bytes,
      version: 1,
      department: { code: dept.code, name: dept.name },
      metadata: m,
      registration: {
        registeredBy: doc.registered_by_name,
        registeredAt: doc.registered_at,
        confirmedBy: user.name,
        confirmedAt: now,
        originalFileName: doc.original_file_name,
        pageCount: doc.page_count,
        minPpi: doc.min_ppi,
        qualityVerdict: doc.quality_verdict,
        lateEntry: doc.late_entry === 1,
      },
    };
    await fs.writeFile(sidecarAbs, JSON.stringify(sidecar, null, 2), { flag: "wx", mode: 0o444 });

    try {
      transaction(() => {
        const c = metadataColumns(m);
        const r = db()
          .prepare(
            `UPDATE documents SET status = 'registered', department_id = ?, doc_type = ?, title = ?, txn_date = ?,
               counterparty = ?, amount = ?, received_date = ?, contract_start = ?, contract_end = ?, auto_renewal = ?,
               voucher_no = ?, confidentiality = ?, retention_until = ?, paper_disposition = ?, paper_location = ?,
               notes = ?, stored_path = ?, staging_path = NULL, confirmed_by = ?, confirmed_at = ?, updated_at = ?
             WHERE id = ? AND status = 'pending'`,
          )
          .run(
            c.department_id,
            c.doc_type,
            c.title,
            c.txn_date,
            c.counterparty,
            c.amount,
            c.received_date,
            c.contract_start,
            c.contract_end,
            c.auto_renewal,
            c.voucher_no,
            c.confidentiality,
            c.retention_until,
            c.paper_disposition,
            c.paper_location,
            c.notes,
            rel,
            user.id,
            now,
            now,
            id,
          );
        if (r.changes !== 1) throw new UserError("ほかの人が先に処理しました。画面を更新してください", 409);
        db()
          .prepare(
            "INSERT INTO document_versions (document_id, version, stored_path, sha256, size_bytes, created_by, created_at, reason) VALUES (?, 1, ?, ?, ?, ?, ?, ?)",
          )
          .run(id, rel, doc.sha256, doc.size_bytes, user.id, now, "初回登録");
        audit("document_confirmed", user.id, id, { storedPath: rel, sha256: doc.sha256, changes });
      });
    } catch (e) {
      await fs.rm(sidecarAbs, { force: true });
      throw e;
    }
  } catch (e) {
    await fs.chmod(finalAbs, 0o644).catch(() => {});
    await fs.rm(finalAbs, { force: true });
    throw e;
  }
  await fs.rm(staging, { force: true });
}

export async function rejectDocument(user: CurrentUser, id: number, reason: string): Promise<void> {
  const doc = getDocument(id);
  if (!doc) throw new UserError("文書が見つかりません", 404);
  const blocker = confirmBlocker(user, doc);
  if (blocker) throw new UserError(blocker, 403);
  const staging = documentFilePath(doc);
  const now = nowIso();
  transaction(() => {
    const r = db()
      .prepare(
        "UPDATE documents SET status = 'rejected', staging_path = NULL, rejected_by = ?, rejected_at = ?, rejected_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
      )
      .run(user.id, now, reason, now, id);
    if (r.changes !== 1) throw new UserError("ほかの人が先に処理しました。画面を更新してください", 409);
    audit("document_rejected", user.id, id, { reason });
  });
  // 差し戻した PDF は保存しない（登録者が再スキャンして申請し直す）
  if (staging) await fs.rm(staging, { force: true });
}

/** 保存されている PDF が登録時から変わっていないかを確かめる */
export async function checkIntegrity(doc: DocumentRow): Promise<"ok" | "missing" | "mismatch" | "none"> {
  const file = documentFilePath(doc);
  if (!file) return "none";
  try {
    const { sha256 } = await sha256File(file);
    return sha256 === doc.sha256 ? "ok" : "mismatch";
  } catch {
    return "missing";
  }
}

// ---- 検索 ----

export type SearchFilters = {
  txnFrom?: string;
  txnTo?: string;
  amountMin?: number;
  amountMax?: number;
  counterparty?: string;
  departmentId?: number;
  docType?: string;
  status?: DocumentStatus | "all";
  q?: string;
};

function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function searchDocuments(user: CurrentUser, f: SearchFilters, limit = 500): DocumentRow[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (!ALL_DEPARTMENT_ROLES.includes(user.role)) {
    where.push("doc.department_id = ?");
    params.push(user.departmentId ?? -1);
  } else if (f.departmentId) {
    where.push("doc.department_id = ?");
    params.push(f.departmentId);
  }
  if (f.status && f.status !== "all") {
    where.push("doc.status = ?");
    params.push(f.status);
  }
  if (f.txnFrom) {
    where.push("doc.txn_date >= ?");
    params.push(f.txnFrom);
  }
  if (f.txnTo) {
    where.push("doc.txn_date <= ?");
    params.push(f.txnTo);
  }
  if (f.amountMin !== undefined) {
    where.push("doc.amount >= ?");
    params.push(f.amountMin);
  }
  if (f.amountMax !== undefined) {
    where.push("doc.amount <= ?");
    params.push(f.amountMax);
  }
  if (f.counterparty) {
    where.push("doc.counterparty LIKE ? ESCAPE '\\'");
    params.push(`%${likeEscape(f.counterparty)}%`);
  }
  if (f.docType) {
    where.push("doc.doc_type = ?");
    params.push(f.docType);
  }
  if (f.q) {
    where.push("(doc.title LIKE ? ESCAPE '\\' OR doc.notes LIKE ? ESCAPE '\\' OR doc.voucher_no LIKE ? ESCAPE '\\')");
    const like = `%${likeEscape(f.q)}%`;
    params.push(like, like, like);
  }
  const sql = `${SELECT_DOCUMENT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY doc.txn_date DESC, doc.id DESC LIMIT ${Math.max(1, Math.min(limit, 10000))}`;
  return db()
    .prepare(sql)
    .all(...params) as DocumentRow[];
}

export function countPendingForUser(user: CurrentUser): number {
  if (!CONFIRM_ROLES.includes(user.role)) return 0;
  const row = (
    user.role === "admin"
      ? db().prepare("SELECT COUNT(*) AS n FROM documents WHERE status = 'pending' AND registered_by != ?").get(user.id)
      : db()
          .prepare("SELECT COUNT(*) AS n FROM documents WHERE status = 'pending' AND department_id = ? AND registered_by != ?")
          .get(user.departmentId ?? -1, user.id)
  ) as { n: number };
  return row.n;
}

export type HistoryRow = { id: number; at: string; action: string; user_name: string | null; detail: string };

export function documentHistory(id: number): HistoryRow[] {
  return db()
    .prepare(
      `SELECT a.id, a.at, a.action, u.name AS user_name, a.detail
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
        WHERE a.document_id = ? ORDER BY a.id`,
    )
    .all(id) as HistoryRow[];
}

/** 画面に出してよい失敗（入力の誤り・権限など） */
export class UserError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
