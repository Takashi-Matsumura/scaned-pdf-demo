import { requireApiUser } from "@/lib/auth/session";
import { audit } from "@/lib/db";
import { AUTO_RENEWAL, documentCode, type AutoRenewal } from "@/lib/docs/metadata";
import { parseFilters, searchParamsToRecord } from "@/lib/docs/filters";
import { searchDocuments, STATUS_LABEL } from "@/lib/docs/repository";

// 索引簿（検索条件で絞った文書の一覧）を CSV で出力する。Excel で開けるよう BOM 付き UTF-8・CRLF にする
const COLUMNS: Array<[string, (d: ReturnType<typeof searchDocuments>[number]) => string | number | null]> = [
  ["文書ID", (d) => documentCode(d.id)],
  ["状態", (d) => STATUS_LABEL[d.status]],
  ["部門", (d) => d.department_name],
  ["書類種別", (d) => d.doc_type],
  ["件名", (d) => d.title],
  ["取引年月日", (d) => d.txn_date],
  ["取引先", (d) => d.counterparty],
  ["金額（税込）", (d) => d.amount],
  ["受領日", (d) => d.received_date],
  ["契約期間（開始）", (d) => d.contract_start],
  ["契約期間（終了）", (d) => d.contract_end],
  ["自動更新", (d) => AUTO_RENEWAL[d.auto_renewal as AutoRenewal] ?? d.auto_renewal],
  ["関連する伝票番号", (d) => d.voucher_no],
  ["機密区分", (d) => d.confidentiality],
  ["保存期限", (d) => d.retention_until],
  ["紙の原本", (d) => d.paper_disposition],
  ["原本の保管場所", (d) => d.paper_location],
  ["ページ数", (d) => d.page_count],
  ["最低解像度（dpi）", (d) => d.min_ppi],
  ["期限超過の入力", (d) => (d.late_entry ? "あり" : "")],
  ["原本の廃棄", (d) => (d.paper_disposed_at ? `廃棄済み（${d.paper_disposed_by_name}）` : "")],
  ["版", (d) => d.current_version || null],
  ["登録申請者", (d) => d.registered_by_name],
  ["登録申請日時", (d) => d.registered_at],
  ["確認者", (d) => d.confirmed_by_name],
  ["確定日時", (d) => d.confirmed_at],
  ["保存先", (d) => d.stored_path],
  ["SHA-256", (d) => d.sha256],
  ["削除・廃棄の日時", (d) => d.disposed_at ?? d.deleted_at],
];

function cell(v: string | number | null): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // 表計算ソフトで数式として実行されないようにする
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(request: Request) {
  const auth = await requireApiUser(request, { mutating: false });
  if (auth.error) return auth.error;
  const filters = parseFilters(searchParamsToRecord(new URL(request.url).searchParams));
  const rows = searchDocuments(auth.user, filters, 10000);
  audit("index_exported", auth.user.id, null, { filters, count: rows.length });
  const lines = [COLUMNS.map(([h]) => cell(h)).join(","), ...rows.map((d) => COLUMNS.map(([, f]) => cell(f(d))).join(","))];
  const stamp = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10).replaceAll("-", "");
  return new Response("﻿" + lines.join("\r\n") + "\r\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="index-${stamp}.csv"; filename*=UTF-8''${encodeURIComponent(`索引簿_${stamp}.csv`)}`,
      "cache-control": "private, no-store",
    },
  });
}
