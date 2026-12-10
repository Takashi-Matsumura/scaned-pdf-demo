import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { audit, db, nowIso, transaction } from "@/lib/db";
import { ALL_DEPARTMENT_ROLES, CONFIRM_ROLES, type CurrentUser } from "@/lib/auth/roles";
import { DOCUMENT_ROOT, STAGING_DIR } from "@/lib/server/config";
import { getSettings } from "@/lib/settings";
import { buildFileName, businessDaysBetween, documentCode, todayJst, type DocumentMetadata } from "./metadata";

import type { Department } from "./departments";
export type { Department } from "./departments";

// node:sqlite の行はプロトタイプのないオブジェクトなので、クライアントに渡せる普通のオブジェクトにする
export function plain<T>(row: unknown): T {
  return { ...(row as object) } as T;
}

const DEPARTMENT_COLUMNS = "id, code, name, box3_parent_name, box3_key IS NOT NULL AS box3_linked, box3_missing";

type DepartmentRow = { id: number; code: string; name: string; box3_parent_name: string | null; box3_linked: number; box3_missing: number };

function toDepartment(r: DepartmentRow): Department {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    box3ParentName: r.box3_parent_name,
    box3Linked: r.box3_linked === 1,
    box3Missing: r.box3_missing === 1,
  };
}

export function listDepartments(): Department[] {
  return (db().prepare(`SELECT ${DEPARTMENT_COLUMNS} FROM departments ORDER BY code`).all() as DepartmentRow[]).map(toDepartment);
}

export function getDepartment(id: number): Department | undefined {
  const row = db().prepare(`SELECT ${DEPARTMENT_COLUMNS} FROM departments WHERE id = ?`).get(id) as DepartmentRow | undefined;
  return row ? toDepartment(row) : undefined;
}

/** BoX3 にない部門を新しく選んだときのエラー文。選べるなら null（いまの部門のままなら BoX3 になくても可） */
export function departmentChoiceProblem(dept: Department, currentId: number | null): string | null {
  if (dept.box3Missing && dept.id !== currentId) return `部門「${dept.name}」は BoX3 にないため、新しく選べません`;
  return null;
}

export type DocumentStatus = "pending" | "registered" | "rejected" | "deleted" | "disposed";

export const STATUS_LABEL: Record<DocumentStatus, string> = {
  pending: "確認待ち",
  registered: "登録済み",
  rejected: "差し戻し",
  deleted: "削除済み",
  disposed: "廃棄済み",
};

/** 確定して管理下に入った文書（全部門から閲覧できる） */
export const MANAGED_STATUSES: DocumentStatus[] = ["registered", "deleted", "disposed"];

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
  storage_root: string | null;
  stored_path: string | null;
  current_version: number;
  registered_by: number;
  registered_by_name: string;
  registered_at: string;
  confirmed_by: number | null;
  confirmed_by_name: string | null;
  confirmed_at: string | null;
  rejected_by_name: string | null;
  rejected_at: string | null;
  rejected_reason: string | null;
  paper_disposed_by_name: string | null;
  paper_disposed_at: string | null;
  deleted_by_name: string | null;
  deleted_at: string | null;
  deleted_reason: string | null;
  disposal_requested_by: number | null;
  disposal_requested_by_name: string | null;
  disposal_requested_at: string | null;
  disposal_reason: string | null;
  disposed_by_name: string | null;
  disposed_at: string | null;
  text_status: "none" | "queued" | "running" | "done" | "error";
  text_pages_done: number;
  text_error: string | null;
};

const SELECT_DOCUMENT = `
  SELECT doc.*, dep.code AS department_code, dep.name AS department_name,
         ru.name AS registered_by_name, cu.name AS confirmed_by_name, xu.name AS rejected_by_name,
         pu.name AS paper_disposed_by_name, du.name AS deleted_by_name,
         qu.name AS disposal_requested_by_name, wu.name AS disposed_by_name
    FROM documents doc
    JOIN departments dep ON dep.id = doc.department_id
    JOIN users ru ON ru.id = doc.registered_by
    LEFT JOIN users cu ON cu.id = doc.confirmed_by
    LEFT JOIN users xu ON xu.id = doc.rejected_by
    LEFT JOIN users pu ON pu.id = doc.paper_disposed_by
    LEFT JOIN users du ON du.id = doc.deleted_by
    LEFT JOIN users qu ON qu.id = doc.disposal_requested_by
    LEFT JOIN users wu ON wu.id = doc.disposed_by`;

export function getDocument(id: number): DocumentRow | undefined {
  const row = db().prepare(`${SELECT_DOCUMENT} WHERE doc.id = ?`).get(id);
  return row ? plain<DocumentRow>(row) : undefined;
}

/**
 * 閲覧できるか。確定して管理下に入った文書は全部門から見られる。
 * 確認待ち・差し戻しは自部門（と全部門を見られる役割）だけ。
 */
export function canViewDocument(user: CurrentUser, doc: Pick<DocumentRow, "department_id" | "status">): boolean {
  return (
    MANAGED_STATUSES.includes(doc.status) ||
    ALL_DEPARTMENT_ROLES.includes(user.role) ||
    doc.department_id === user.departmentId
  );
}

/** 文書の訂正・削除・廃棄の申請ができるか（自部門の部門管理者とシステム管理者） */
export function canManageDocument(user: CurrentUser, doc: Pick<DocumentRow, "department_id">): boolean {
  return user.role === "admin" || (user.role === "dept_admin" && doc.department_id === user.departmentId);
}

/** 自部門の文書に対する作業（原本の廃棄の記録・関連文書のひも付け）ができるか */
export function canWorkOnDocument(user: CurrentUser, doc: Pick<DocumentRow, "department_id">): boolean {
  return user.role === "admin" || (user.role !== "viewer" && doc.department_id === user.departmentId);
}

/** 確定・差し戻しできるか。登録を申請した本人は確定できない（二人の目で確かめる） */
export function confirmBlocker(user: CurrentUser, doc: DocumentRow): string | null {
  if (doc.status !== "pending") return "確認待ちの文書ではありません";
  if (!CONFIRM_ROLES.includes(user.role)) return "確定・差し戻しは確認者・部門管理者・システム管理者が行います";
  if (user.role !== "admin" && doc.department_id !== user.departmentId) return "他部門の文書は確定できません";
  if (doc.registered_by === user.id) return "登録を申請した本人は確定できません。別の確認者に依頼してください";
  return null;
}

export async function sha256File(file: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer);
    size += (chunk as Buffer).length;
  }
  return { sha256: hash.digest("hex"), size };
}

/** 保存先のフォルダの外を指していないことを確かめて絶対パスにする */
export function resolveInside(root: string, rel: string): string {
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error("保存先のパスが不正です");
  return abs;
}

/** 文書の保存先のルート。設定で保存先を変える前に確定した文書は、確定時のルートに残る */
export function storageRootOf(doc: Pick<DocumentRow, "storage_root">): string {
  return doc.storage_root ?? DOCUMENT_ROOT;
}

export function documentFilePath(doc: Pick<DocumentRow, "status" | "staging_path" | "stored_path" | "storage_root">): string | null {
  if ((doc.status === "registered" || doc.status === "deleted") && doc.stored_path) {
    return resolveInside(storageRootOf(doc), doc.stored_path);
  }
  if (doc.status === "pending" && doc.staging_path) return resolveInside(STAGING_DIR, doc.staging_path);
  return null;
}

export function metadataColumns(m: DocumentMetadata) {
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

/** 文書の行からメタデータを組み立てる */
export function metadataOf(doc: DocumentRow): DocumentMetadata {
  return {
    departmentId: doc.department_id,
    docType: doc.doc_type as DocumentMetadata["docType"],
    title: doc.title,
    txnDate: doc.txn_date,
    counterparty: doc.counterparty,
    amount: doc.amount,
    receivedDate: doc.received_date,
    contractStart: doc.contract_start,
    contractEnd: doc.contract_end,
    autoRenewal: doc.auto_renewal as DocumentMetadata["autoRenewal"],
    voucherNo: doc.voucher_no,
    confidentiality: doc.confidentiality as DocumentMetadata["confidentiality"],
    retentionUntil: doc.retention_until,
    paperDisposition: doc.paper_disposition as DocumentMetadata["paperDisposition"],
    paperLocation: doc.paper_location,
    notes: doc.notes,
  };
}

/** 確定時に書き出すメタデータの写し（.json） */
export function sidecarJson(
  id: number,
  fileName: string,
  version: number,
  dept: Department,
  m: DocumentMetadata,
  doc: DocumentRow,
  extra: Record<string, unknown>,
): string {
  return JSON.stringify(
    {
      documentId: documentCode(id),
      fileName,
      sha256: doc.sha256,
      sizeBytes: doc.size_bytes,
      version,
      department: { code: dept.code, name: dept.name },
      metadata: m,
      registration: {
        registeredBy: doc.registered_by_name,
        registeredAt: doc.registered_at,
        originalFileName: doc.original_file_name,
        pageCount: doc.page_count,
        minPpi: doc.min_ppi,
        qualityVerdict: doc.quality_verdict,
        lateEntry: doc.late_entry === 1,
      },
      ...extra,
    },
    null,
    2,
  );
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
    const late = businessDaysBetween(m.receivedDate, todayJst()) > getSettings().entryDeadlineDays;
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
export function diffMetadata(doc: DocumentRow, m: DocumentMetadata) {
  const after = metadataColumns(m);
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const [k, v] of Object.entries(after)) {
    const before = doc[k as keyof DocumentRow];
    if (before !== v) changes[k] = { before, after: v };
  }
  return changes;
}

/** 文書の保存先（ルートからの相対パス）。部門コード/取引年/ファイル名 */
export function relativePathFor(dept: Department, id: number, m: DocumentMetadata): { rel: string; fileName: string } {
  const fileName = buildFileName(id, m);
  return { rel: path.join(dept.code, m.txnDate.slice(0, 4), fileName), fileName };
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
  const deptProblem = departmentChoiceProblem(dept, doc.department_id);
  if (deptProblem) throw new UserError(deptProblem, 400);

  const staging = documentFilePath(doc);
  if (!staging) throw new UserError("確認待ちの PDF が見つかりません", 500);
  const staged = await sha256File(staging);
  if (staged.sha256 !== doc.sha256) {
    throw new UserError("確認待ちの PDF が申請時から変わっています。確定を中止しました", 409);
  }

  const root = getSettings().documentRoot;
  const { rel, fileName } = relativePathFor(dept, id, m);
  const finalAbs = resolveInside(root, rel);
  const sidecarAbs = finalAbs.replace(/\.pdf$/, ".json");
  await fs.mkdir(path.dirname(finalAbs), { recursive: true });
  await fs.copyFile(staging, finalAbs, fs.constants.COPYFILE_EXCL);
  try {
    const written = await sha256File(finalAbs);
    if (written.sha256 !== doc.sha256) throw new Error("保存した PDF のハッシュ値が一致しません");
    await fs.chmod(finalAbs, 0o444);

    const now = nowIso();
    const changes = diffMetadata(doc, m);
    await fs.writeFile(
      sidecarAbs,
      sidecarJson(id, fileName, 1, dept, m, doc, { confirmedBy: user.name, confirmedAt: now }),
      { flag: "wx", mode: 0o444 },
    );

    try {
      transaction(() => {
        const c = metadataColumns(m);
        const r = db()
          .prepare(
            `UPDATE documents SET status = 'registered', department_id = ?, doc_type = ?, title = ?, txn_date = ?,
               counterparty = ?, amount = ?, received_date = ?, contract_start = ?, contract_end = ?, auto_renewal = ?,
               voucher_no = ?, confidentiality = ?, retention_until = ?, paper_disposition = ?, paper_location = ?,
               notes = ?, storage_root = ?, stored_path = ?, staging_path = NULL, current_version = 1,
               confirmed_by = ?, confirmed_at = ?, text_status = 'queued', text_pages_done = 0, updated_at = ?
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
            root,
            rel,
            user.id,
            now,
            now,
            id,
          );
        if (r.changes !== 1) throw new UserError("ほかの人が先に処理しました。画面を更新してください", 409);
        db()
          .prepare(
            "INSERT INTO document_versions (document_id, version, stored_path, sha256, size_bytes, created_by, created_at, reason, metadata, storage_root) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run(id, rel, doc.sha256, doc.size_bytes, user.id, now, "初回登録", JSON.stringify(m), root);
        audit("document_confirmed", user.id, id, { storedPath: rel, storageRoot: root, sha256: doc.sha256, changes });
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
  status?: DocumentStatus | "all" | "disposal_requested";
  q?: string;
  /** expired: 保存期限を過ぎた / soon: 90 日以内に期限が来る */
  retention?: "expired" | "soon";
  /** pending: 原本の廃棄がまだ */
  paper?: "pending";
};

function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function searchDocuments(user: CurrentUser, f: SearchFilters, limit = 500): DocumentRow[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (!ALL_DEPARTMENT_ROLES.includes(user.role)) {
    // 確認待ち・差し戻しは自部門のものだけ
    where.push(`(doc.status IN (${MANAGED_STATUSES.map(() => "?").join(", ")}) OR doc.department_id = ?)`);
    params.push(...MANAGED_STATUSES, user.departmentId ?? -1);
  }
  if (f.departmentId) {
    where.push("doc.department_id = ?");
    params.push(f.departmentId);
  }
  if (f.status === "disposal_requested") {
    where.push("doc.disposal_requested_at IS NOT NULL AND doc.status IN ('registered', 'deleted')");
  } else if (f.status && f.status !== "all") {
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
  const today = todayJst();
  if (f.retention === "expired") {
    where.push("doc.retention_until < ?");
    params.push(today);
  } else if (f.retention === "soon") {
    const d = new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 86400_000).toISOString().slice(0, 10);
    where.push("doc.retention_until >= ? AND doc.retention_until <= ?");
    params.push(today, d);
  }
  if (f.paper === "pending") {
    where.push("doc.paper_disposition = '廃棄予定' AND doc.paper_disposed_at IS NULL AND doc.status = 'registered'");
  }
  const sql = `${SELECT_DOCUMENT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY doc.txn_date DESC, doc.id DESC LIMIT ${Math.max(1, Math.min(limit, 10000))}`;
  return db()
    .prepare(sql)
    .all(...params)
    .map((r) => plain<DocumentRow>(r));
}

/** 画面上部の件数バッジ用：本人が対応すべき件数 */
export function countTodosForUser(user: CurrentUser): { confirm: number; disposal: number; paper: number } {
  const one = (sql: string, ...p: Array<string | number>) => (db().prepare(sql).get(...p) as { n: number }).n;
  const deptCond = user.role === "admin" ? "1 = 1" : "department_id = ?";
  const deptParam = user.role === "admin" ? [] : [user.departmentId ?? -1];
  const confirm = CONFIRM_ROLES.includes(user.role)
    ? one(`SELECT COUNT(*) AS n FROM documents WHERE status = 'pending' AND registered_by != ? AND ${deptCond}`, user.id, ...deptParam)
    : 0;
  const disposal =
    user.role === "admin"
      ? one("SELECT COUNT(*) AS n FROM documents WHERE disposal_requested_at IS NOT NULL AND status IN ('registered', 'deleted')")
      : 0;
  const paper =
    user.role === "viewer"
      ? 0
      : one(
          `SELECT COUNT(*) AS n FROM documents WHERE status = 'registered' AND paper_disposition = '廃棄予定' AND paper_disposed_at IS NULL AND ${deptCond}`,
          ...deptParam,
        );
  return { confirm, disposal, paper };
}

export type HistoryRow = { id: number; at: string; action: string; user_name: string | null; detail: string };

export function documentHistory(id: number): HistoryRow[] {
  return db()
    .prepare(
      `SELECT a.id, a.at, a.action, u.name AS user_name, a.detail
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
        WHERE a.document_id = ? ORDER BY a.id`,
    )
    .all(id)
    .map((r) => plain<HistoryRow>(r));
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
