import { Suspense } from "react";
import { requirePageUser } from "@/lib/auth/session";
import { ROLE_DESCRIPTION, ROLE_LABEL, ROLES } from "@/lib/auth/roles";
import { listUsers } from "@/lib/auth/admin";
import { db, verifyAuditChain } from "@/lib/db";
import { listDepartments } from "@/lib/docs/repository";
import { groupDepartments } from "@/lib/docs/departments";
import { getSettings } from "@/lib/settings";
import { indexerSummary, kickIndexer } from "@/lib/ai/indexer";
import { BOX3_SYNC_ENABLED, EMBEDDING_BASE_URL, LLM_BASE_URL, OCR_BASE_URL } from "@/lib/server/config";
import ReindexButton from "../documents/[id]/reindex-button";
import AppHeader from "../app-header";
import { Loading } from "../form-ui";
import { Box3SyncPanel, DepartmentForm, PendingUserControls, SettingsForm, UserForm, UserRowControls } from "./admin-forms";

export default function AdminPage() {
  return (
    <main className="flex w-full flex-1 flex-col px-4 py-4">
      <Suspense fallback={<Loading />}>
        <Content />
      </Suspense>
    </main>
  );
}

const ACTION_LABEL: Record<string, string> = {
  login: "ログイン",
  login_failed: "ログイン失敗",
  login_oidc_failed: "BoX3 でのログイン失敗",
  oidc_linked: "BoX3 と結び付け",
  user_auto_created: "BoX3 から利用を申請（承認待ちで作成）",
  user_approved: "利用者を承認",
  user_rejected: "利用者を却下",
  user_deleted: "利用者を削除",
  logout: "ログアウト",
  password_changed: "パスワード変更",
  user_created: "利用者を作成",
  user_updated: "利用者を変更",
  password_reset: "パスワードを再発行",
  department_created: "部門を作成",
  departments_synced: "BoX3 から部門を同期",
  document_registered: "登録を申請",
  document_confirmed: "登録を確定",
  document_rejected: "差し戻し",
  document_viewed: "PDF を閲覧",
  index_exported: "索引簿を出力",
  settings_updated: "設定を変更",
  document_corrected: "メタデータを訂正",
  document_deleted: "削除",
  document_restored: "削除を取り消し",
  disposal_requested: "廃棄を申請",
  disposal_cancelled: "廃棄の申請を取り下げ",
  document_disposed: "廃棄",
  paper_disposed: "紙の原本を廃棄",
  link_added: "関連文書をひも付け",
  link_removed: "関連文書のひも付けを解除",
  text_indexed: "本文を読み取り",
  ai_search: "AI 検索",
};

function jst(iso: string): string {
  return new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
}

async function Content() {
  const user = await requirePageUser();
  if (user.role !== "admin") {
    return <p className="p-6 text-sm">この画面はシステム管理者だけが使えます。</p>;
  }
  const departments = listDepartments();
  const missingCount = departments.filter((d) => d.box3Missing).length;
  const allUsers = listUsers();
  const pending = allUsers.filter((u) => u.pending_approval === 1);
  const users = allUsers.filter((u) => u.pending_approval !== 1);
  const chain = verifyAuditChain();
  const settings = getSettings();
  kickIndexer();
  const idx = indexerSummary();
  const recent = db()
    .prepare(
      `SELECT a.id, a.at, a.action, a.document_id, u.name AS user_name, u.deleted_at IS NOT NULL AS user_deleted
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 50`,
    )
    .all() as Array<{ id: number; at: string; action: string; document_id: number | null; user_name: string | null; user_deleted: number }>;

  return (
    <>
      <AppHeader user={user} current="admin" />
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-lg border border-neutral-300 bg-white p-4 xl:col-span-2">
          <h2 className="font-bold">設定</h2>
          <SettingsForm initial={settings} />
        </section>
        <section className="rounded-lg border border-neutral-300 bg-white p-4 text-sm xl:col-span-2">
          <h2 className="font-bold">本文の読み取り（AI 検索）</h2>
          <p className="mt-1">
            読み取り済み {idx.done ?? 0} 件・待ち {idx.queued ?? 0} 件・{idx.running ? "読み取り中" : "停止中"}・失敗{" "}
            <span className={(idx.error ?? 0) > 0 ? "font-semibold text-red-700" : ""}>{idx.error ?? 0}</span> 件{" "}
            {(idx.error ?? 0) > 0 && <ReindexButton />}
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            OCR：{OCR_BASE_URL}・ベクトル化：{EMBEDDING_BASE_URL}・回答：{LLM_BASE_URL}（いずれもこのサーバの中。環境変数で変更）
          </p>
        </section>

        <section className="rounded-lg border border-neutral-300 bg-white p-4">
          <h2 className="font-bold">部門</h2>
          <p className="mt-1 text-xs text-neutral-500">
            部門コードは保存先のフォルダ名になります（{settings.documentRoot}/部門コード/年/）。作成後は変更できません。
          </p>
          <Box3SyncPanel enabled={BOX3_SYNC_ENABLED} />
          {/* 部門が多いので、BoX3 の本部ごとに折りたたむ。BoX3 にない部門がある本部は開いておく */}
          <p className="mt-3 text-xs text-neutral-500">
            全 {departments.length} 部門
            {missingCount > 0 && <span className="ml-1 text-amber-700">（うち BoX3 にない {missingCount} 部門）</span>}
          </p>
          <div className="mt-1 divide-y divide-neutral-100 border-y border-neutral-100">
            {groupDepartments(departments).map((g) => {
              const missing = g.departments.filter((d) => d.box3Missing).length;
              return (
                <details key={g.label} open={missing > 0} className="py-1">
                  <summary className="cursor-pointer py-1 text-sm">
                    <span className="font-semibold">{g.label}</span>
                    <span className="ml-2 text-xs text-neutral-500">{g.departments.length} 部門</span>
                    {missing > 0 && <span className="ml-2 text-xs text-amber-700">BoX3 にない {missing}</span>}
                  </summary>
                  <table className="mb-1 ml-4 w-[calc(100%-1rem)] text-sm">
                    <tbody>
                      {g.departments.map((d) => (
                        <tr key={d.id} className={d.box3Missing ? "text-neutral-400" : ""}>
                          <td className="w-24 py-1 font-mono">{d.code}</td>
                          <td className="py-1">{d.name}</td>
                          <td className="py-1 text-right text-xs">
                            {d.box3Missing ? (
                              <span className="text-amber-700">BoX3 にない（新しく選べません）</span>
                            ) : d.box3Linked ? (
                              <span className="text-emerald-700">連携</span>
                            ) : (
                              <span className="text-neutral-400">手動で作成</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              );
            })}
          </div>
          <DepartmentForm />
        </section>

        <section className="rounded-lg border border-neutral-300 bg-white p-4">
          <h2 className="font-bold">役割</h2>
          <dl className="mt-2 space-y-1.5 text-sm">
            {ROLES.map((r) => (
              <div key={r}>
                <dt className="inline font-semibold">{ROLE_LABEL[r]}</dt>
                <dd className="inline text-neutral-600">：{ROLE_DESCRIPTION[r]}</dd>
              </div>
            ))}
          </dl>
        </section>

        {pending.length > 0 && (
          <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 xl:col-span-2">
            <h2 className="font-bold">承認待ちの利用者（{pending.length} 人）</h2>
            <p className="mt-1 text-xs text-neutral-600">
              BoX3 でログインしたが、このアプリに登録されていなかった人です。役割と部門を決めて承認すると使えるようになります。
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-neutral-500">
                  <tr>
                    <th className="py-1 pr-3">申請日時</th>
                    <th className="py-1 pr-3">氏名</th>
                    <th className="py-1 pr-3">メールアドレス</th>
                    <th className="py-1 pr-3">ログイン ID</th>
                    <th className="py-1">役割・部門</th>
                  </tr>
                </thead>
                <tbody>
                  {pending.map((u) => (
                    <tr key={u.id} className="border-t border-amber-200">
                      <td className="py-1.5 pr-3 tabular-nums text-neutral-600">{jst(u.created_at)}</td>
                      <td className="py-1.5 pr-3">{u.name}</td>
                      <td className="py-1.5 pr-3">{u.email ?? <span className="text-neutral-400">（未確認のため未登録）</span>}</td>
                      <td className="py-1.5 pr-3 font-mono">{u.login_id}</td>
                      <td className="py-1.5">
                        <PendingUserControls userId={u.id} departments={departments} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="rounded-lg border border-neutral-300 bg-white p-4 xl:col-span-2">
          <h2 className="font-bold">利用者</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-neutral-500">
                <tr>
                  <th className="py-1 pr-3">ログイン ID</th>
                  <th className="py-1 pr-3">氏名</th>
                  <th className="py-1">役割・部門・BoX3 用メールアドレス・状態</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className={`border-t border-neutral-100 ${u.active ? "" : "text-neutral-400"}`}>
                    <td className="py-1.5 pr-3 font-mono">{u.login_id}</td>
                    <td className="py-1.5 pr-3">
                      {u.name}
                      {u.must_change_password === 1 && <span className="ml-1 text-xs text-amber-700">初期パスワード</span>}
                    </td>
                    <td className="py-1.5">
                      <UserRowControls
                        user={{
                          id: u.id,
                          role: u.role,
                          departmentId: u.department_id,
                          active: u.active === 1,
                          email: u.email,
                          oidcLinked: u.oidc_linked === 1,
                        }}
                        departments={departments}
                        isSelf={u.id === user.id}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <UserForm departments={departments} />
        </section>

        <section className="rounded-lg border border-neutral-300 bg-white p-4 xl:col-span-2">
          <h2 className="font-bold">監査ログ</h2>
          <p className={`mt-1 text-sm ${chain.ok ? "text-emerald-700" : "font-bold text-red-700"}`}>
            {chain.ok
              ? `全 ${chain.count} 件の記録を検証しました。書き換え・削除は見つかりません。`
              : `記録 #${chain.brokenAt} 以降でハッシュ値の連鎖が一致しません。書き換えや削除の可能性があります。`}
          </p>
          <table className="mt-3 w-full text-sm">
            <tbody>
              {recent.map((a) => (
                <tr key={a.id} className="border-t border-neutral-100">
                  <td className="py-1 pr-3 tabular-nums text-neutral-500">{jst(a.at)}</td>
                  <td className="py-1 pr-3">
                    {a.user_name ?? "—"}
                    {a.user_deleted === 1 && <span className="ml-1 text-xs text-neutral-400">（削除済み）</span>}
                  </td>
                  <td className="py-1">
                    {ACTION_LABEL[a.action] ?? a.action}
                    {a.document_id !== null && <span className="ml-1 font-mono text-xs">D{String(a.document_id).padStart(6, "0")}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
