import "server-only";
import type { CurrentUser } from "@/lib/auth/roles";
import { searchDocuments, STATUS_LABEL, type DocumentStatus } from "./repository";
import { documentCode, normalizeCounterparty } from "./metadata";

// 同じ紙をスキャンし直して二重に申請するのを防ぐため、申請しようとしている書類と
// 取引年月日・書類種別・取引先（・金額）が同じ文書を探す。
// スキャンし直すと PDF のファイルとしては別物になるので、ファイルのハッシュではなく登録項目で比べる。

export type SimilarDocument = {
  id: number;
  code: string;
  status: DocumentStatus;
  statusLabel: string;
  title: string;
  departmentName: string;
  registeredByName: string;
};

/** 取引先の表記ゆれをそろえて比べる（申請時と同じ「(株)」→「株式会社」などに加え、空白・全角半角・大小文字） */
function normalizeName(s: string): string {
  return normalizeCounterparty(s).normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

export function findSimilarDocuments(
  user: CurrentUser,
  q: { txnDate: string; docType: string; counterparty: string; amount: number | null },
): SimilarDocument[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.txnDate) || !q.docType || !q.counterparty.trim()) return [];
  const name = normalizeName(q.counterparty);
  // 本人が見られる範囲だけを探す（登録済みは全部署、確認待ち・差し戻しは自部署）
  return searchDocuments(user, { status: "all", txnFrom: q.txnDate, txnTo: q.txnDate, docType: q.docType }, 200)
    .filter((d) => d.status === "pending" || d.status === "rejected" || d.status === "registered")
    .filter((d) => normalizeName(d.counterparty) === name)
    // 金額は両方に記載があるときだけ比べる（片方が空なら同じ書類の可能性を残す）
    .filter((d) => q.amount === null || d.amount === null || d.amount === q.amount)
    .slice(0, 10)
    .map((d) => ({
      id: d.id,
      code: documentCode(d.id),
      status: d.status,
      statusLabel: STATUS_LABEL[d.status],
      title: d.title,
      departmentName: d.department_name,
      registeredByName: d.registered_by_name,
    }));
}
