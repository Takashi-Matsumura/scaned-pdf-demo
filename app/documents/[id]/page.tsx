import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requirePageUser } from "@/lib/auth/session";
import { AUTO_RENEWAL, documentCode, FIELD_LABEL, type AutoRenewal } from "@/lib/docs/metadata";
import {
  canViewDocument,
  checkIntegrity,
  confirmBlocker,
  documentHistory,
  getDocument,
  listDepartments,
  type DocumentRow,
} from "@/lib/docs/repository";
import { DEFAULT_RETENTION_YEARS, ENTRY_DEADLINE_BUSINESS_DAYS } from "@/lib/server/config";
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
};

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const id = Number((await params).id);
  const doc = Number.isSafeInteger(id) && id > 0 ? getDocument(id) : undefined;
  // 見る権限のない文書は存在しないものとして扱う
  if (!doc || !canViewDocument(user, doc)) notFound();

  const integrity = await checkIntegrity(doc);
  const blocker = confirmBlocker(user, doc);
  const history = documentHistory(doc.id).filter((h) => h.action !== "document_viewed");
  const viewCount = documentHistory(doc.id).length - history.length;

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
          ) : (
            <iframe src={`/api/documents/${doc.id}/file`} title="PDF" className="h-full w-full" />
          )}
        </section>

        <aside className="space-y-4">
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
                defaultRetentionYears={DEFAULT_RETENTION_YEARS}
                entryDeadlineDays={ENTRY_DEADLINE_BUSINESS_DAYS}
              />
            ))}
          {doc.status === "rejected" && (
            <p className="rounded-lg border border-neutral-300 bg-neutral-50 p-4 text-sm">
              {doc.rejected_by_name} が {jst(doc.rejected_at)} に差し戻しました。理由：{doc.rejected_reason}
            </p>
          )}

          <MetadataTable doc={doc} />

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
                  <span className="text-amber-800">受領から {ENTRY_DEADLINE_BUSINESS_DAYS} 営業日を過ぎて申請</span>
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
            </dl>
            {doc.status === "registered" && (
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

/** 確定時に確認者が直した項目を示す */
function HistoryDetail({ action, detail }: { action: string; detail: string }) {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(detail) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (action === "document_confirmed" && d.changes && typeof d.changes === "object") {
    const changes = Object.entries(d.changes as Record<string, { before: unknown; after: unknown }>);
    if (changes.length === 0) return null;
    return (
      <ul className="ml-4 mt-1 list-disc text-xs text-neutral-600">
        {changes.map(([k, c]) => (
          <li key={k}>
            {COLUMN_LABEL[k] ?? k}：{String(c.before ?? "（空）")} → {String(c.after ?? "（空）")}
          </li>
        ))}
      </ul>
    );
  }
  if (action === "document_rejected" && typeof d.reason === "string") {
    return <span className="block text-xs text-neutral-600">理由：{d.reason}</span>;
  }
  return null;
}
