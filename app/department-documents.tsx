import Link from "next/link";
import type { CurrentUser } from "@/lib/auth/roles";
import { documentCode } from "@/lib/docs/metadata";
import { searchDocuments, type DocumentRow } from "@/lib/docs/repository";
import StatusBadge from "./documents/status-badge";

const LIMIT = 100;
const yen = new Intl.NumberFormat("ja-JP");

/** トップ画面の「部署の文書」に出す文書。部署のない人（システム管理者）は全部署 */
export function departmentDocuments(user: CurrentUser): DocumentRow[] {
  // 削除済み・廃棄済みは出さない（文書検索で見られる）。対応が要る確認待ち・差し戻しを上にまとめる
  const order: Partial<Record<DocumentRow["status"], number>> = { pending: 0, rejected: 1, registered: 2 };
  return searchDocuments(user, { departmentId: user.departmentId ?? undefined, status: "all" }, LIMIT * 2)
    .filter((d) => order[d.status] !== undefined)
    .sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9))
    .slice(0, LIMIT);
}

/** 自部署の文書の一覧（確認待ち・差し戻しを上に、登録済みも）。申請者と「自分」の印を出す。詳しい絞り込みは文書検索へ */
export default function DepartmentDocuments({ user, rows }: { user: CurrentUser; rows: DocumentRow[] }) {
  const count = (s: DocumentRow["status"]) => rows.filter((d) => d.status === s).length;
  const searchHref = user.departmentId ? `/documents?department=${user.departmentId}&status=all` : "/documents?status=all";
  return (
    <section className="rounded-lg border border-neutral-300 bg-white">
      <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 p-3 text-sm">
        <h2 className="font-bold">{user.departmentName ? `${user.departmentName}の文書` : "全部署の文書"}</h2>
        <span className="text-xs text-neutral-600">
          {rows.length >= LIMIT ? `新しい順に ${LIMIT} 件` : `${rows.length} 件`}（確認待ち {count("pending")}・差し戻し {count("rejected")}・登録済み{" "}
          {count("registered")}）
        </span>
        <Link href={searchHref} className="ml-auto text-xs text-sky-700 underline">
          文書検索で絞り込む
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="p-6 text-sm text-neutral-500">まだ文書はありません。「スキャンして登録」から登録を申請できます。</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs text-neutral-600">
              <tr>
                <th className="px-3 py-2">文書ID</th>
                <th className="px-3 py-2">取引年月日</th>
                <th className="px-3 py-2">取引先</th>
                <th className="px-3 py-2 text-right">金額（税込）</th>
                <th className="px-3 py-2">書類種別・件名</th>
                {!user.departmentId && <th className="px-3 py-2">部署</th>}
                <th className="px-3 py-2">申請者</th>
                <th className="px-3 py-2">状態</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className="border-t border-neutral-100 hover:bg-sky-50">
                  <td className="px-3 py-2 font-mono text-xs">
                    <Link href={`/documents/${d.id}`} className="text-sky-700 underline">
                      {documentCode(d.id)}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{d.txn_date}</td>
                  <td className="px-3 py-2">{d.counterparty}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{d.amount === null ? "—" : `${yen.format(d.amount)} 円`}</td>
                  <td className="px-3 py-2">
                    {d.doc_type}
                    {d.title && <span className="block text-xs text-neutral-500">{d.title}</span>}
                  </td>
                  {!user.departmentId && <td className="whitespace-nowrap px-3 py-2 text-xs">{d.department_name}</td>}
                  <td className="whitespace-nowrap px-3 py-2 text-xs">
                    {d.registered_by_name}
                    {d.registered_by === user.id && <span className="ml-1 rounded bg-sky-100 px-1 font-bold text-sky-800">自分</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">
                    <StatusBadge status={d.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
