import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requirePageUser } from "@/lib/auth/session";
import { AUTO_RENEWAL, documentCode, FIELD_LABEL, type AutoRenewal } from "@/lib/docs/metadata";
import {
  canManageDocument,
  canViewDocument,
  canWorkOnDocument,
  checkIntegrity,
  confirmBlocker,
  documentHistory,
  getDocument,
  listDepartments,
  type DocumentRow,
} from "@/lib/docs/repository";
import { LINK_RELATIONS, listLinks, listVersions, type VersionRow } from "@/lib/docs/lifecycle";
import { todayJst } from "@/lib/docs/metadata";
import { getSettings } from "@/lib/settings";
import { db } from "@/lib/db";
import ReindexButton from "./reindex-button";
import DocumentActions from "./document-actions";
import LinksPanel from "./links-panel";
import AppHeader from "../../app-header";
import { Loading } from "../../form-ui";
import StatusBadge from "../status-badge";
import ConfirmPanel from "./confirm-panel";

export default function DocumentPage({ params }: PageProps<"/documents/[id]">) {
  return (
    <main className="flex w-full flex-1 flex-col px-4 py-4">
      <Suspense fallback={<Loading />}>
        <Content params={params} />
      </Suspense>
    </main>
  );
}

const yen = new Intl.NumberFormat("ja-JP");

function jst(iso: string | null): string {
  if (!iso) return "—";
  return new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

const ACTION_LABEL: Record<string, string> = {
  document_registered: "登録を申請",
  document_confirmed: "登録を確定",
  document_rejected: "差し戻し",
  document_viewed: "PDF を閲覧",
  document_corrected: "メタデータを訂正",
  document_deleted: "削除",
  document_restored: "削除を取り消し",
  disposal_requested: "廃棄を申請",
  disposal_cancelled: "廃棄の申請を取り下げ",
  document_disposed: "廃棄（PDF を消去）",
  paper_disposed: "紙の原本を廃棄",
  link_added: "関連文書をひも付け",
  link_removed: "関連文書のひも付けを解除",
  text_indexed: "本文を読み取り",
};

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const id = Number((await params).id);
  const doc = Number.isSafeInteger(id) && id > 0 ? getDocument(id) : undefined;
  // 見る権限のない文書は存在しないものとして扱う
  if (!doc || !canViewDocument(user, doc)) notFound();

  const integrity = await checkIntegrity(doc);
  const blocker = confirmBlocker(user, doc);
  const allHistory = documentHistory(doc.id);
  const history = allHistory.filter((h) => h.action !== "document_viewed");
  const viewCount = allHistory.length - history.length;
  const settings = getSettings();
  const versions = listVersions(doc.id);
  const links = listLinks(user, doc.id).map((l) => ({
    id: l.id,
    direction: l.direction,
    relation: l.relation,
    otherId: l.other_id,
    label: `${l.other_txn_date}・${l.other_counterparty}・${l.other_title || l.other_doc_type}`,
  }));
  const managed = doc.status === "registered" || doc.status === "deleted" || doc.status === "disposed";

  return (
    <>
      <AppHeader user={user} current="documents" />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Link href="/documents" className="text-sm text-sky-700 underline">
          ← 文書検索
        </Link>
        <h2 className="font-mono text-lg font-bold">{documentCode(doc.id)}</h2>
        <StatusBadge status={doc.status} />
        <span className="text-sm text-neutral-600">
          {doc.counterparty}・{doc.doc_type}
          {doc.title && `（${doc.title}）`}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(360px,2fr)]">
        <section className="h-[85vh] overflow-hidden rounded-lg border border-neutral-300 bg-white">
          {doc.status === "rejected" ? (
            <p className="p-6 text-sm text-neutral-500">差し戻した文書の PDF は保存していません。</p>
          ) : doc.status === "disposed" ? (
            <p className="p-6 text-sm text-neutral-500">
              保存期限を過ぎたため、{doc.disposed_by_name} が {jst(doc.disposed_at)} に廃棄しました（PDF は消去済み）。メタデータと履歴は残しています。
            </p>
          ) : (
            <iframe src={`/api/documents/${doc.id}/file`} title="PDF" className="h-full w-full" />
          )}
        </section>

        <aside className="space-y-4">
          {doc.status === "pending" && (
            <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">登録が確定するまで、紙の原本は廃棄しないでください。</p>
          )}
          {doc.status === "pending" &&
            (blocker ? (
              <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                確認待ちです。{blocker}。
              </p>
            ) : (
              <ConfirmPanel
                documentId={doc.id}
                doc={doc}
                departments={listDepartments()}
                canChangeDepartment={user.role === "admin"}
                defaultRetentionYears={settings.defaultRetentionYears}
                entryDeadlineDays={settings.entryDeadlineDays}
              />
            ))}
          {doc.status === "deleted" && (
            <p className="rounded-lg border border-neutral-400 bg-neutral-100 p-4 text-sm">
              {doc.deleted_by_name} が {jst(doc.deleted_at)} に削除しました。理由：{doc.deleted_reason}
              <span className="mt-1 block text-xs text-neutral-600">削除した文書も、PDF と記録は保存期限まで残します。</span>
            </p>
          )}
          {(doc.status === "registered" || doc.status === "deleted") && (
            <DocumentActions
              doc={doc}
              departments={listDepartments()}
              canManage={canManageDocument(user, doc)}
              canWork={canWorkOnDocument(user, doc)}
              isAdmin={user.role === "admin"}
              currentUserId={user.id}
              retentionExpired={doc.retention_until < todayJst()}
              defaultRetentionYears={settings.defaultRetentionYears}
              entryDeadlineDays={settings.entryDeadlineDays}
            />
          )}
          {doc.status === "rejected" && (
            <p className="rounded-lg border border-neutral-300 bg-neutral-50 p-4 text-sm">
              {doc.rejected_by_name} が {jst(doc.rejected_at)} に差し戻しました。理由：{doc.rejected_reason}
            </p>
          )}

          <MetadataTable doc={doc} />

          {managed && (
            <LinksPanel
              documentId={doc.id}
              links={links}
              relations={LINK_RELATIONS}
              canEdit={doc.status === "registered" && canWorkOnDocument(user, doc)}
            />
          )}

          {versions.length > 0 && <Versions versions={versions} />}

          {doc.status === "registered" && <BodyText doc={doc} isAdmin={user.role === "admin"} />}

          <section className="rounded-lg border border-neutral-300 bg-white p-4 text-sm">
            <h3 className="font-bold">保存と記録</h3>
            <dl className="mt-2 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1.5">
              <dt className="text-neutral-500">保存先</dt>
              <dd className="break-all font-mono text-xs">{doc.stored_path ?? "（確定後に保存）"}</dd>
              <dt className="text-neutral-500">SHA-256</dt>
              <dd className="break-all font-mono text-xs">{doc.sha256}</dd>
              <dt className="text-neutral-500">改ざんの確認</dt>
              <dd>
                {integrity === "ok" && <span className="text-emerald-700">登録時のハッシュ値と一致しています</span>}
                {integrity === "mismatch" && <span className="font-bold text-red-700">登録時のハッシュ値と一致しません。管理者に連絡してください</span>}
                {integrity === "missing" && <span className="font-bold text-red-700">保存先に PDF が見つかりません。管理者に連絡してください</span>}
                {integrity === "none" && <span className="text-neutral-500">—</span>}
              </dd>
              <dt className="text-neutral-500">品質チェック</dt>
              <dd>
                {doc.quality_verdict === "warn" ? "要確認（目視で確認済みとして申請）" : "OK"}・{doc.page_count} ページ
                {doc.min_ppi !== null && `・最低 ${doc.min_ppi} dpi`}
                {doc.quality_note && <span className="mt-0.5 block text-xs text-neutral-500">{doc.quality_note}</span>}
              </dd>
              <dt className="text-neutral-500">入力期限</dt>
              <dd>
                {doc.late_entry ? (
                  <span className="text-amber-800">期限（受領から {settings.entryDeadlineDays} 営業日）を過ぎて申請</span>
                ) : (
                  "期限内"
                )}
              </dd>
              <dt className="text-neutral-500">元のファイル名</dt>
              <dd className="break-all">{doc.original_file_name}</dd>
              <dt className="text-neutral-500">申請</dt>
              <dd>
                {doc.registered_by_name}（{jst(doc.registered_at)}）
              </dd>
              <dt className="text-neutral-500">確定</dt>
              <dd>{doc.confirmed_by_name ? `${doc.confirmed_by_name}（${jst(doc.confirmed_at)}）` : "—"}</dd>
              <dt className="text-neutral-500">紙の原本</dt>
              <dd>
                {doc.paper_disposed_at
                  ? `廃棄済み（${doc.paper_disposed_by_name}・${jst(doc.paper_disposed_at)}）`
                  : `${doc.paper_disposition}${doc.paper_location ? `（${doc.paper_location}）` : ""}`}
              </dd>
            </dl>
            {(doc.status === "registered" || doc.status === "deleted") && (
              <a href={`/api/documents/${doc.id}/file?download=1`} className="mt-3 inline-block text-sky-700 underline">
                PDF をダウンロード
              </a>
            )}
          </section>

          <section className="rounded-lg border border-neutral-300 bg-white p-4 text-sm">
            <h3 className="font-bold">履歴</h3>
            <ol className="mt-2 space-y-2">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="tabular-nums text-neutral-500">{jst(h.at)}</span> {h.user_name ?? "—"}：
                  {ACTION_LABEL[h.action] ?? h.action}
                  <HistoryDetail action={h.action} detail={h.detail} />
                </li>
              ))}
            </ol>
            {viewCount > 0 && <p className="mt-2 text-xs text-neutral-500">PDF の閲覧 {viewCount} 回（監査ログに記録）</p>}
          </section>
        </aside>
      </div>
    </>
  );
}

function MetadataTable({ doc }: { doc: DocumentRow }) {
  const rows: Array<[string, React.ReactNode]> = [
    [FIELD_LABEL.txnDate, doc.txn_date],
    [FIELD_LABEL.counterparty, doc.counterparty],
    [FIELD_LABEL.amount, doc.amount === null ? "記載なし" : `${yen.format(doc.amount)} 円`],
    [FIELD_LABEL.departmentId, doc.department_name],
    [FIELD_LABEL.docType, doc.doc_type],
    [FIELD_LABEL.title, doc.title || "—"],
    ["契約期間", doc.contract_start || doc.contract_end ? `${doc.contract_start ?? ""} 〜 ${doc.contract_end ?? ""}` : "—"],
    [FIELD_LABEL.autoRenewal, AUTO_RENEWAL[doc.auto_renewal as AutoRenewal] ?? doc.auto_renewal],
    [FIELD_LABEL.voucherNo, doc.voucher_no || "—"],
    [FIELD_LABEL.confidentiality, doc.confidentiality],
    [FIELD_LABEL.receivedDate, doc.received_date],
    [FIELD_LABEL.retentionUntil, doc.retention_until],
    [FIELD_LABEL.paperDisposition, `${doc.paper_disposition}${doc.paper_location ? `（${doc.paper_location}）` : ""}`],
    [FIELD_LABEL.notes, doc.notes || "—"],
  ];
  return (
    <section className="rounded-lg border border-neutral-300 bg-white p-4 text-sm">
      <h3 className="font-bold">メタデータ</h3>
      <dl className="mt-2 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1.5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-neutral-500">{k}</dt>
            <dd className="whitespace-pre-wrap break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const COLUMN_LABEL: Record<string, string> = {
  department_id: "部門",
  doc_type: FIELD_LABEL.docType,
  title: FIELD_LABEL.title,
  txn_date: FIELD_LABEL.txnDate,
  counterparty: FIELD_LABEL.counterparty,
  amount: FIELD_LABEL.amount,
  received_date: FIELD_LABEL.receivedDate,
  contract_start: FIELD_LABEL.contractStart,
  contract_end: FIELD_LABEL.contractEnd,
  auto_renewal: FIELD_LABEL.autoRenewal,
  voucher_no: FIELD_LABEL.voucherNo,
  confidentiality: FIELD_LABEL.confidentiality,
  retention_until: FIELD_LABEL.retentionUntil,
  paper_disposition: FIELD_LABEL.paperDisposition,
  paper_location: FIELD_LABEL.paperLocation,
  notes: FIELD_LABEL.notes,
};

const TEXT_STATUS: Record<DocumentRow["text_status"], string> = {
  none: "対象外",
  queued: "読み取り待ち",
  running: "読み取り中",
  done: "読み取り済み",
  error: "読み取りに失敗",
};

/** スキャン画像から読み取った本文（AI 検索の対象） */
function BodyText({ doc, isAdmin }: { doc: DocumentRow; isAdmin: boolean }) {
  const pages = db()
    .prepare("SELECT page, text FROM document_pages WHERE document_id = ? ORDER BY page")
    .all(doc.id) as Array<{ page: number; text: string }>;
  return (
    <section className="rounded-lg border border-neutral-300 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">本文（読み取った文字）</h3>
        <span className={`text-xs ${doc.text_status === "error" ? "text-red-700" : "text-neutral-500"}`}>
          {TEXT_STATUS[doc.text_status]}
          {doc.text_status === "running" && `（${doc.text_pages_done} / ${doc.page_count} ページ）`}
          {doc.text_status === "error" && doc.text_error && `：${doc.text_error}`}
        </span>
        {isAdmin && (doc.text_status === "error" || doc.text_status === "done") && <ReindexButton documentId={doc.id} />}
      </div>
      <p className="mt-1 text-xs text-neutral-500">AI 検索で使います。読み取りの誤りがあり得るため、正式な内容は PDF で確かめてください。</p>
      {pages.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-sky-700">本文を表示（{pages.length} ページ）</summary>
          <div className="mt-2 max-h-96 space-y-3 overflow-auto rounded bg-neutral-50 p-3 text-xs leading-relaxed">
            {pages.map((p) => (
              <div key={p.page}>
                <p className="font-semibold text-neutral-500">{p.page}ページ目</p>
                <p className="whitespace-pre-wrap">{p.text}</p>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

/** 版の一覧。各版で変わった項目を示す */
function Versions({ versions }: { versions: VersionRow[] }) {
  const parsed = versions.map((v) => {
    try {
      return JSON.parse(v.metadata) as Record<string, unknown>;
    } catch {
      return {};
    }
  });
  return (
    <section className="rounded-lg border border-neutral-300 bg-white p-4 text-sm">
      <h3 className="font-bold">版</h3>
      <p className="mt-1 text-xs text-neutral-500">訂正のたびに版を追加します。PDF の中身はすべての版で同じです（ハッシュ値で確認）。</p>
      <ol className="mt-2 space-y-2">
        {versions.map((v, i) => {
          const prev = i > 0 ? parsed[i - 1] : null;
          const cur = parsed[i];
          const changed =
            prev && Object.keys(prev).length > 0
              ? Object.keys(cur).filter((k) => JSON.stringify(cur[k]) !== JSON.stringify(prev[k]))
              : [];
          return (
            <li key={v.version}>
              <span className="font-semibold">第{v.version}版</span>{" "}
              <span className="tabular-nums text-neutral-500">{jst(v.created_at)}</span> {v.created_by_name}：{v.reason}
              <span className="block break-all font-mono text-[11px] text-neutral-500">{v.stored_path}</span>
              {changed.length > 0 && (
                <ul className="ml-4 list-disc text-xs text-neutral-600">
                  {changed.map((k) => (
                    <li key={k}>
                      {FIELD_LABEL[k as keyof typeof FIELD_LABEL] ?? k}：{String(prev?.[k] ?? "（空）")} → {String(cur[k] ?? "（空）")}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** 確定時に確認者が直した項目を示す */
function HistoryDetail({ action, detail }: { action: string; detail: string }) {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(detail) as Record<string, unknown>;
  } catch {
    return null;
  }
  if ((action === "document_confirmed" || action === "document_corrected") && d.changes && typeof d.changes === "object") {
    const changes = Object.entries(d.changes as Record<string, { before: unknown; after: unknown }>);
    if (changes.length === 0) return null;
    return (
      <ul className="ml-4 mt-1 list-disc text-xs text-neutral-600">
        {typeof d.reason === "string" && <li className="list-none -ml-4">理由：{d.reason}</li>}
        {changes.map(([k, c]) => (
          <li key={k}>
            {COLUMN_LABEL[k] ?? k}：{String(c.before ?? "（空）")} → {String(c.after ?? "（空）")}
          </li>
        ))}
      </ul>
    );
  }
  if (action === "link_added" || action === "link_removed") {
    return <span className="block text-xs text-neutral-600">{`${String(d.relation)}：${String(d.to ?? "")}`}</span>;
  }
  if (typeof d.reason === "string" && action !== "document_corrected") {
    return <span className="block text-xs text-neutral-600">理由：{d.reason}</span>;
  }
  return null;
}
