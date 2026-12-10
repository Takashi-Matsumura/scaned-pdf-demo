import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { audit, db, nowIso, transaction } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth/roles";
import { invalidateVectorCache } from "@/lib/ai/search";
import { documentCode, todayJst, type DocumentMetadata } from "./metadata";
import {
  canManageDocument,
  canViewDocument,
  canWorkOnDocument,
  diffMetadata,
  documentFilePath,
  departmentChoiceProblem,
  getDepartment,
  getDocument,
  plain,
  relativePathFor,
  resolveInside,
  sha256File,
  sidecarJson,
  storageRootOf,
  UserError,
  type DocumentRow,
} from "./repository";

// 確定後の文書の訂正・削除・廃棄と、原本の廃棄の記録、関連文書。
// どの操作も上書きはせず、版の追加や状態の変更として履歴を残す。

function load(id: number): DocumentRow {
  const doc = getDocument(id);
  if (!doc) throw new UserError("文書が見つかりません", 404);
  return doc;
}

function requireManage(user: CurrentUser, doc: DocumentRow) {
  if (!canManageDocument(user, doc)) {
    throw new UserError("この操作は文書の部門の部門管理者か、システム管理者が行います", 403);
  }
}

function requireReason(reason: string): string {
  const r = reason.trim().slice(0, 500);
  if (!r) throw new UserError("理由を入力してください", 400);
  return r;
}

// ---- 訂正（版の追加） ----

export type VersionRow = {
  version: number;
  stored_path: string;
  sha256: string;
  created_by_name: string;
  created_at: string;
  reason: string;
  metadata: string;
};

export function listVersions(id: number): VersionRow[] {
  return db()
    .prepare(
      `SELECT v.version, v.stored_path, v.sha256, u.name AS created_by_name, v.created_at, v.reason, v.metadata
         FROM document_versions v JOIN users u ON u.id = v.created_by
        WHERE v.document_id = ? ORDER BY v.version`,
    )
    .all(id)
    .map((r) => plain<VersionRow>(r));
}

/** 旧版のメタデータの写しを置く場所（同じフォルダの _history/） */
function historySidecarPath(currentPdfAbs: string, id: number, version: number): string {
  return path.join(path.dirname(currentPdfAbs), "_history", `${documentCode(id)}_v${version}.json`);
}

/**
 * メタデータを訂正し、新しい版として記録する。
 * PDF の中身は変えない（ハッシュ値で確かめる）。ファイル名が変わる場合は PDF の名前を付け替え、
 * 旧版のメタデータの写しは _history/ に移して残す。
 */
export async function correctDocument(user: CurrentUser, id: number, m: DocumentMetadata, reasonRaw: string) {
  const reason = requireReason(reasonRaw);
  const doc = load(id);
  requireManage(user, doc);
  if (doc.status !== "registered") throw new UserError("登録済みの文書だけを訂正できます", 409);
  if (m.departmentId !== doc.department_id && user.role !== "admin") {
    throw new UserError("部門の変更はシステム管理者だけが行えます", 403);
  }
  const changes = diffMetadata(doc, m);
  if (Object.keys(changes).length === 0) throw new UserError("変更された項目がありません", 400);
  const dept = getDepartment(m.departmentId);
  if (!dept) throw new UserError("部門が見つかりません", 400);
  const deptProblem = departmentChoiceProblem(dept, doc.department_id);
  if (deptProblem) throw new UserError(deptProblem, 400);

  const root = storageRootOf(doc);
  const oldPdf = documentFilePath(doc);
  if (!oldPdf) throw new UserError("保存されている PDF が見つかりません", 500);
  const current = await sha256File(oldPdf).catch(() => null);
  if (!current || current.sha256 !== doc.sha256) {
    throw new UserError("保存されている PDF が登録時のハッシュ値と一致しません。訂正を中止しました。管理者に連絡してください", 409);
  }
  const oldSidecar = oldPdf.replace(/\.pdf$/, ".json");
  const version = doc.current_version + 1;
  const { rel, fileName } = relativePathFor(dept, id, m);
  const newPdf = resolveInside(root, rel);
  const newSidecar = newPdf.replace(/\.pdf$/, ".json");
  const historyPath = historySidecarPath(oldPdf, id, doc.current_version);

  // ファイルの付け替え（失敗したら元に戻す）
  const undo: Array<() => Promise<void>> = [];
  try {
    await fs.mkdir(path.dirname(historyPath), { recursive: true });
    await fs.link(oldSidecar, historyPath); // 既にあれば失敗する（上書きしない）
    await fs.unlink(oldSidecar);
    undo.push(async () => {
      await fs.link(historyPath, oldSidecar);
      await fs.unlink(historyPath);
    });
    if (newPdf !== oldPdf) {
      await fs.mkdir(path.dirname(newPdf), { recursive: true });
      await fs.link(oldPdf, newPdf);
      await fs.unlink(oldPdf);
      undo.push(async () => {
        await fs.link(newPdf, oldPdf);
        await fs.unlink(newPdf);
      });
    }
    const now = nowIso();
    await fs.writeFile(
      newSidecar,
      sidecarJson(id, fileName, version, dept, m, doc, {
        confirmedBy: doc.confirmed_by_name,
        confirmedAt: doc.confirmed_at,
        correction: { version, by: user.name, at: now, reason, previous: path.relative(root, historyPath) },
      }),
      { flag: "wx", mode: 0o444 },
    );
    undo.push(async () => {
      await fs.chmod(newSidecar, 0o644);
      await fs.unlink(newSidecar);
    });

    transaction(() => {
      const r = db()
        .prepare(
          `UPDATE documents SET department_id = ?, doc_type = ?, title = ?, txn_date = ?, counterparty = ?, amount = ?,
             received_date = ?, contract_start = ?, contract_end = ?, auto_renewal = ?, voucher_no = ?,
             confidentiality = ?, retention_until = ?, paper_disposition = ?, paper_location = ?, notes = ?,
             stored_path = ?, current_version = ?, updated_at = ?
           WHERE id = ? AND status = 'registered' AND current_version = ?`,
        )
        .run(
          m.departmentId,
          m.docType,
          m.title,
          m.txnDate,
          m.counterparty,
          m.amount,
          m.receivedDate,
          m.contractStart,
          m.contractEnd,
          m.autoRenewal,
          m.voucherNo,
          m.confidentiality,
          m.retentionUntil,
          m.paperDisposition,
          m.paperLocation,
          m.notes,
          rel,
          version,
          now,
          id,
          doc.current_version,
        );
      if (r.changes !== 1) throw new UserError("ほかの人が先に訂正しました。画面を更新してください", 409);
      db()
        .prepare(
          "INSERT INTO document_versions (document_id, version, stored_path, sha256, size_bytes, created_by, created_at, reason, metadata, storage_root) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(id, version, rel, doc.sha256, doc.size_bytes, user.id, now, reason, JSON.stringify(m), root);
      audit("document_corrected", user.id, id, { version, reason, changes, storedPath: rel });
    });
  } catch (e) {
    for (const f of undo.reverse()) await f().catch(() => {});
    throw e;
  }
}

// ---- 削除（論理削除。ファイルと記録は残す） ----

export function deleteDocument(user: CurrentUser, id: number, reasonRaw: string) {
  const reason = requireReason(reasonRaw);
  const doc = load(id);
  requireManage(user, doc);
  if (doc.status !== "registered") throw new UserError("登録済みの文書だけを削除できます", 409);
  const now = nowIso();
  transaction(() => {
    const r = db()
      .prepare(
        "UPDATE documents SET status = 'deleted', deleted_by = ?, deleted_at = ?, deleted_reason = ?, updated_at = ? WHERE id = ? AND status = 'registered'",
      )
      .run(user.id, now, reason, now, id);
    if (r.changes !== 1) throw new UserError("ほかの人が先に処理しました。画面を更新してください", 409);
    audit("document_deleted", user.id, id, { reason });
  });
}

export function restoreDocument(user: CurrentUser, id: number, reasonRaw: string) {
  const reason = requireReason(reasonRaw);
  const doc = load(id);
  requireManage(user, doc);
  if (doc.status !== "deleted") throw new UserError("削除済みの文書ではありません", 409);
  const now = nowIso();
  transaction(() => {
    const r = db()
      .prepare(
        "UPDATE documents SET status = 'registered', deleted_by = NULL, deleted_at = NULL, deleted_reason = NULL, updated_at = ? WHERE id = ? AND status = 'deleted'",
      )
      .run(now, id);
    if (r.changes !== 1) throw new UserError("ほかの人が先に処理しました。画面を更新してください", 409);
    audit("document_restored", user.id, id, { reason, deletedAt: doc.deleted_at, deletedReason: doc.deleted_reason });
  });
}

// ---- 保存期限を過ぎた文書の廃棄（申請 → システム管理者が承認） ----

export function requestDisposal(user: CurrentUser, id: number, reasonRaw: string) {
  const reason = requireReason(reasonRaw);
  const doc = load(id);
  requireManage(user, doc);
  if (doc.status !== "registered" && doc.status !== "deleted") throw new UserError("この文書は廃棄を申請できません", 409);
  if (doc.retention_until >= todayJst()) {
    throw new UserError(`保存期限（${doc.retention_until}）を過ぎるまで廃棄できません`, 409);
  }
  if (doc.disposal_requested_at) throw new UserError("すでに廃棄を申請しています", 409);
  const now = nowIso();
  db()
    .prepare("UPDATE documents SET disposal_requested_by = ?, disposal_requested_at = ?, disposal_reason = ?, updated_at = ? WHERE id = ?")
    .run(user.id, now, reason, now, id);
  audit("disposal_requested", user.id, id, { reason, retentionUntil: doc.retention_until });
}

export function cancelDisposal(user: CurrentUser, id: number, reasonRaw: string) {
  const reason = requireReason(reasonRaw);
  const doc = load(id);
  if (!doc.disposal_requested_at || (doc.status !== "registered" && doc.status !== "deleted")) {
    throw new UserError("廃棄の申請はありません", 409);
  }
  if (user.role !== "admin" && doc.disposal_requested_by !== user.id) {
    throw new UserError("申請者本人かシステム管理者だけが取り下げられます", 403);
  }
  const now = nowIso();
  db()
    .prepare(
      "UPDATE documents SET disposal_requested_by = NULL, disposal_requested_at = NULL, disposal_reason = NULL, updated_at = ? WHERE id = ?",
    )
    .run(now, id);
  audit("disposal_cancelled", user.id, id, { reason });
}

/**
 * 廃棄を承認する。PDF と、そこから読み取った本文・検索用のデータを消し、
 * メタデータと履歴（いつ・誰が・何を廃棄したか）は残す。
 */
export async function approveDisposal(user: CurrentUser, id: number) {
  const doc = load(id);
  if (user.role !== "admin") throw new UserError("廃棄の承認はシステム管理者が行います", 403);
  if (!doc.disposal_requested_at || (doc.status !== "registered" && doc.status !== "deleted")) {
    throw new UserError("廃棄の申請はありません", 409);
  }
  if (doc.disposal_requested_by === user.id) throw new UserError("申請した本人は承認できません。別の管理者に依頼してください", 403);
  if (doc.retention_until >= todayJst()) throw new UserError("保存期限を過ぎていません", 409);
  const pdf = documentFilePath(doc);
  const now = nowIso();
  transaction(() => {
    const r = db()
      .prepare(
        "UPDATE documents SET status = 'disposed', disposed_by = ?, disposed_at = ?, text_status = 'none', updated_at = ? WHERE id = ? AND status IN ('registered', 'deleted')",
      )
      .run(user.id, now, now, id);
    if (r.changes !== 1) throw new UserError("ほかの人が先に処理しました。画面を更新してください", 409);
    db().prepare("DELETE FROM document_pages WHERE document_id = ?").run(id);
    db().prepare("DELETE FROM page_fts WHERE document_id = ?").run(id);
    db().prepare("DELETE FROM chunks WHERE document_id = ?").run(id);
    audit("document_disposed", user.id, id, {
      requestedBy: doc.disposal_requested_by_name,
      reason: doc.disposal_reason,
      storedPath: doc.stored_path,
      sha256: doc.sha256,
    });
  });
  invalidateVectorCache();
  if (pdf) {
    await fs.chmod(pdf, 0o644).catch(() => {});
    await fs.rm(pdf, { force: true });
  }
}

// ---- 紙の原本の廃棄（スキャンした部門が行う） ----

export function markPaperDisposed(user: CurrentUser, id: number) {
  const doc = load(id);
  if (!canWorkOnDocument(user, doc)) throw new UserError("原本の廃棄は、スキャンした部門が記録します", 403);
  if (doc.status !== "registered") throw new UserError("登録が確定した文書だけ、原本を廃棄できます", 409);
  if (doc.paper_disposed_at) throw new UserError("すでに原本の廃棄を記録しています", 409);
  if (doc.paper_disposition === "保管") throw new UserError("原本を「保管」とした文書です。先にメタデータを訂正してください", 409);
  const now = nowIso();
  db().prepare("UPDATE documents SET paper_disposed_by = ?, paper_disposed_at = ?, updated_at = ? WHERE id = ?").run(user.id, now, now, id);
  audit("paper_disposed", user.id, id, { paperDisposition: doc.paper_disposition });
}

// ---- 関連文書 ----

export const LINK_RELATIONS = ["元の契約", "変更・覚書", "更新後の契約", "関連"] as const;
export type LinkRelation = (typeof LINK_RELATIONS)[number];

export type LinkRow = {
  id: number;
  direction: "out" | "in";
  relation: string;
  other_id: number;
  other_status: string;
  other_counterparty: string;
  other_doc_type: string;
  other_title: string;
  other_txn_date: string;
  other_department_id: number;
};

export function listLinks(user: CurrentUser, id: number): LinkRow[] {
  const rows = db()
    .prepare(
      `SELECT l.id, 'out' AS direction, l.relation, d.id AS other_id, d.status AS other_status, d.counterparty AS other_counterparty,
              d.doc_type AS other_doc_type, d.title AS other_title, d.txn_date AS other_txn_date, d.department_id AS other_department_id
         FROM document_links l JOIN documents d ON d.id = l.to_id
        WHERE l.from_id = ? AND l.removed_at IS NULL
       UNION ALL
       SELECT l.id, 'in', l.relation, d.id, d.status, d.counterparty, d.doc_type, d.title, d.txn_date, d.department_id
         FROM document_links l JOIN documents d ON d.id = l.from_id
        WHERE l.to_id = ? AND l.removed_at IS NULL
       ORDER BY 1`,
    )
    .all(id, id)
    .map((r) => plain<LinkRow>(r));
  // 見る権限のない文書（他部門の確認待ちなど）は出さない
  return rows.filter((r) =>
    canViewDocument(user, { department_id: r.other_department_id, status: r.other_status as DocumentRow["status"] }),
  );
}

export function addLink(user: CurrentUser, fromId: number, toCode: string, relationRaw: string) {
  const from = load(fromId);
  if (!canWorkOnDocument(user, from)) throw new UserError("関連文書のひも付けは、文書の部門の利用者が行います", 403);
  if (from.status !== "registered") throw new UserError("登録済みの文書だけにひも付けられます", 409);
  const m = /^D?0*(\d{1,9})$/i.exec(toCode.trim());
  if (!m) throw new UserError("文書ID（例: D000123）を入力してください", 400);
  const toId = Number(m[1]);
  if (toId === fromId) throw new UserError("同じ文書はひも付けられません", 400);
  const to = getDocument(toId);
  if (!to || !canViewDocument(user, to) || to.status === "pending" || to.status === "rejected") {
    throw new UserError("ひも付ける文書が見つかりません（登録済みの文書を指定してください）", 404);
  }
  const relation = relationRaw as LinkRelation;
  if (!LINK_RELATIONS.includes(relation)) throw new UserError("関係を選んでください", 400);
  const dup = db()
    .prepare(
      "SELECT 1 FROM document_links WHERE removed_at IS NULL AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))",
    )
    .get(fromId, toId, toId, fromId);
  if (dup) throw new UserError("すでにひも付いています", 409);
  const now = nowIso();
  transaction(() => {
    const r = db()
      .prepare("INSERT INTO document_links (from_id, to_id, relation, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(fromId, toId, relation, user.id, now);
    audit("link_added", user.id, fromId, { linkId: Number(r.lastInsertRowid), to: documentCode(toId), relation });
  });
}

export function removeLink(user: CurrentUser, docId: number, linkId: number) {
  const link = db()
    .prepare("SELECT id, from_id, to_id, relation FROM document_links WHERE id = ? AND removed_at IS NULL")
    .get(linkId) as { id: number; from_id: number; to_id: number; relation: string } | undefined;
  if (!link || (link.from_id !== docId && link.to_id !== docId)) throw new UserError("ひも付けが見つかりません", 404);
  const doc = load(docId);
  if (!canWorkOnDocument(user, doc)) throw new UserError("関連文書のひも付けは、文書の部門の利用者が行います", 403);
  const now = nowIso();
  transaction(() => {
    db().prepare("UPDATE document_links SET removed_by = ?, removed_at = ? WHERE id = ?").run(user.id, now, linkId);
    audit("link_removed", user.id, docId, {
      linkId,
      from: documentCode(link.from_id),
      to: documentCode(link.to_id),
      relation: link.relation,
    });
  });
}
