import Link from "next/link";
import { Suspense } from "react";
import { requirePageUser } from "@/lib/auth/session";
import { ALL_DEPARTMENT_ROLES } from "@/lib/auth/roles";
import { DOC_TYPES, documentCode } from "@/lib/docs/metadata";
import { parseFilters, type RawParams } from "@/lib/docs/filters";
import { listDepartments, searchDocuments } from "@/lib/docs/repository";
import StatusBadge from "./status-badge";
import AppHeader from "../app-header";
import { buttonClass, Field, inputClass, Loading, subButtonClass } from "../form-ui";

const LIMIT = 500;

export default function DocumentsPage({ searchParams }: PageProps<"/documents">) {
  return (
    <main className="flex w-full flex-1 flex-col px-4 py-4">
      <Suspense fallback={<Loading />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const yen = new Intl.NumberFormat("ja-JP");

async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const user = await requirePageUser();
  const raw = await searchParams;
  const filters = parseFilters(raw);
  const rows = searchDocuments(user, filters, LIMIT);
  const allDepts = ALL_DEPARTMENT_ROLES.includes(user.role);
  const departments = listDepartments();
  const query = new URLSearchParams(
    Object.entries(raw).flatMap(([k, v]) => (typeof v === "string" && v ? [[k, v]] : [])),
  ).toString();

  return (
    <>
      <AppHeader user={user} current="documents" />
      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* 検索条件（GET で送るので、URL を共有・ブックマークできる） */}
        <form method="get" className="h-fit space-y-3 rounded-lg border border-neutral-300 bg-white p-4">
          <h2 className="font-bold">検索条件</h2>
          <p className="text-xs text-neutral-500">
            {allDepts
              ? "全部門の文書を検索できます。"
              : "登録済みの文書は全部門のものを検索できます。確認待ち・差し戻しは自部門のものだけです。"}
          </p>
          <Field label="状態">
            <select name="status" defaultValue={filters.status} className={inputClass}>
              <option value="registered">登録済み</option>
              <option value="pending">確認待ち</option>
              <option value="rejected">差し戻し</option>
              <option value="deleted">削除済み</option>
              <option value="disposal_requested">廃棄の承認待ち</option>
              <option value="disposed">廃棄済み</option>
              <option value="all">すべて</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="取引年月日（から）">
              <input type="date" name="from" defaultValue={filters.txnFrom} className={inputClass} />
            </Field>
            <Field label="（まで）">
              <input type="date" name="to" defaultValue={filters.txnTo} className={inputClass} />
            </Field>
            <Field label="金額（円以上）">
              <input name="min" inputMode="numeric" defaultValue={filters.amountMin} className={inputClass} />
            </Field>
            <Field label="（円以下）">
              <input name="max" inputMode="numeric" defaultValue={filters.amountMax} className={inputClass} />
            </Field>
          </div>
          <Field label="取引先（部分一致）">
            <input name="counterparty" defaultValue={filters.counterparty} className={inputClass} />
          </Field>
          <Field label="書類種別">
            <select name="type" defaultValue={filters.docType ?? ""} className={inputClass}>
              <option value="">すべて</option>
              {DOC_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="部門">
            <select name="department" defaultValue={filters.departmentId ?? ""} className={inputClass}>
              <option value="">すべて</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="保存期限">
              <select name="retention" defaultValue={filters.retention ?? ""} className={inputClass}>
                <option value="">指定なし</option>
                <option value="soon">90 日以内に期限</option>
                <option value="expired">期限切れ</option>
              </select>
            </Field>
            <Field label="紙の原本">
              <select name="paper" defaultValue={filters.paper ?? ""} className={inputClass}>
                <option value="">指定なし</option>
                <option value="pending">廃棄がまだ</option>
              </select>
            </Field>
          </div>
          <Field label="件名・伝票番号・備考">
            <input name="q" defaultValue={filters.q} className={inputClass} />
          </Field>
          <div className="flex gap-2 pt-1">
            <button type="submit" className={buttonClass}>
              検索
            </button>
            <Link href="/documents" className={subButtonClass}>
              条件をクリア
            </Link>
          </div>
        </form>

        <section className="min-w-0 rounded-lg border border-neutral-300 bg-white">
          <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 p-3">
            <h2 className="font-bold">
              {rows.length >= LIMIT ? `${LIMIT} 件以上` : `${rows.length} 件`}
            </h2>
            {rows.length >= LIMIT && <span className="text-xs text-amber-800">条件を絞り込んでください（先頭 {LIMIT} 件を表示）</span>}
            <a href={`/api/documents/export${query ? `?${query}` : ""}`} className={`${subButtonClass} ml-auto py-1.5`}>
              索引簿を CSV で出力
            </a>
          </div>
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-neutral-500">該当する文書はありません。</p>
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
                    <th className="px-3 py-2">部門</th>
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
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                        {d.amount === null ? "—" : `${yen.format(d.amount)} 円`}
                      </td>
                      <td className="px-3 py-2">
                        {d.doc_type}
                        {d.title && <span className="block text-xs text-neutral-500">{d.title}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs">{d.department_name}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs">
                        <StatusBadge status={d.status} />
                        {d.late_entry === 1 && <span className="ml-1 text-amber-800" title="受領から入力までの期限を過ぎて登録">期限超過</span>}
                        {d.disposal_requested_at && (d.status === "registered" || d.status === "deleted") && (
                          <span className="ml-1 text-red-700">廃棄申請中</span>
                        )}
                        {d.current_version > 1 && <span className="ml-1 text-neutral-500">第{d.current_version}版</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
