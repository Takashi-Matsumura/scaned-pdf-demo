"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ROLE_LABEL, ROLES, type Role } from "@/lib/auth/roles";
import { buttonClass, Field, inputClass, subButtonClass } from "../form-ui";
import { selectableDepartments, type Department } from "@/lib/docs/departments";
import type { SyncChange, SyncPlan } from "@/lib/box3/departments";


async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

export function DepartmentForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="mt-4 flex flex-wrap items-end gap-2 border-t border-neutral-200 pt-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        const r = await send("/api/admin/departments", "POST", { code: fd.get("code"), name: fd.get("name") });
        if (!r.ok) setError(String(r.data.error ?? "失敗しました"));
        else {
          setError(null);
          form.reset();
          router.refresh();
        }
      }}
    >
      <Field label="部門コード" className="w-32">
        <input name="code" required placeholder="SALES" className={`${inputClass} font-mono uppercase`} />
      </Field>
      <Field label="部門名" className="w-48">
        <input name="name" required placeholder="営業部" className={inputClass} />
      </Field>
      <button type="submit" className={buttonClass}>
        部門を追加
      </button>
      {error && <p className="w-full text-sm text-red-700">{error}</p>}
    </form>
  );
}

/** 一度だけ表示する初期パスワード */
function IssuedPassword({ loginId, password, onClose }: { loginId: string; password: string; onClose: () => void }) {
  return (
    <div className="mt-3 rounded-md border border-sky-300 bg-sky-50 p-3 text-sm">
      <p>
        「{loginId}」の初期パスワード：<code className="rounded bg-white px-2 py-0.5 font-mono text-base">{password}</code>
      </p>
      <p className="mt-1 text-xs text-neutral-600">
        この画面を閉じると二度と表示されません。本人に安全な方法で伝えてください。初回ログイン時に変更を求めます。
      </p>
      <button type="button" onClick={onClose} className={`${subButtonClass} mt-2 py-1 text-xs`}>
        伝えたので閉じる
      </button>
    </div>
  );
}

export function UserForm({ departments }: { departments: Department[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ loginId: string; password: string } | null>(null);
  return (
    <>
      <form
        className="mt-4 flex flex-wrap items-end gap-2 border-t border-neutral-200 pt-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const fd = new FormData(form);
          const loginId = String(fd.get("loginId") ?? "");
          const r = await send("/api/admin/users", "POST", {
            loginId,
            name: fd.get("name"),
            email: fd.get("email"),
            role: fd.get("role"),
            departmentId: fd.get("departmentId") || null,
          });
          if (!r.ok) setError(String(r.data.error ?? "失敗しました"));
          else {
            setError(null);
            setIssued({ loginId: loginId.trim().toLowerCase(), password: String(r.data.password) });
            form.reset();
            router.refresh();
          }
        }}
      >
        <Field label="ログイン ID" className="w-36">
          <input name="loginId" required placeholder="yamada" className={`${inputClass} font-mono`} />
        </Field>
        <Field label="氏名" className="w-36">
          <input name="name" required className={inputClass} />
        </Field>
        <Field label="メールアドレス（BoX3 でのログイン用・任意）" className="w-64">
          <input name="email" type="email" placeholder="yamada@example.co.jp" className={inputClass} />
        </Field>
        <Field label="役割" className="w-40">
          <select name="role" defaultValue="registrant" className={inputClass}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="部門" className="w-40">
          <select name="departmentId" defaultValue="" className={inputClass}>
            <option value="">（なし）</option>
            {selectableDepartments(departments).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass}>
          利用者を追加
        </button>
        {error && <p className="w-full text-sm text-red-700">{error}</p>}
      </form>
      {issued && <IssuedPassword {...issued} onClose={() => setIssued(null)} />}
    </>
  );
}

export function UserRowControls({
  user,
  departments,
  isSelf,
}: {
  user: { id: number; role: Role; departmentId: number | null; active: boolean; email: string | null; oidcLinked: boolean };
  departments: Department[];
  isSelf: boolean;
}) {
  const router = useRouter();
  const [role, setRole] = useState<Role>(user.role);
  const [departmentId, setDepartmentId] = useState(user.departmentId === null ? "" : String(user.departmentId));
  const [active, setActive] = useState(user.active);
  const [email, setEmail] = useState(user.email ?? "");
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<string | null>(null);
  const dirty = role !== user.role || departmentId !== (user.departmentId === null ? "" : String(user.departmentId)) || active !== user.active ||
    email.trim().toLowerCase() !== (user.email ?? "");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} className={`${inputClass} w-40`} disabled={isSelf}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={`${inputClass} w-36`}>
          <option value="">（なし）</option>
          {selectableDepartments(departments, user.departmentId).map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.box3Missing ? "（BoX3 にない）" : ""}
            </option>
          ))}
        </select>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="メールアドレス（BoX3 用）"
          aria-label="メールアドレス（BoX3 でのログイン用）"
          className={`${inputClass} w-56`}
        />
        <span className={`text-xs ${user.oidcLinked ? "text-emerald-700" : "text-neutral-400"}`}>
          {user.oidcLinked ? "BoX3 連携済み" : "BoX3 未連携"}
        </span>
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} disabled={isSelf} />
          有効
        </label>
        <button
          type="button"
          disabled={!dirty}
          className={`${subButtonClass} py-1 text-xs`}
          onClick={async () => {
            const r = await send(`/api/admin/users/${user.id}`, "PATCH", {
              role,
              departmentId: departmentId || null,
              active,
              email,
            });
            if (!r.ok) setError(String(r.data.error ?? "失敗しました"));
            else {
              setError(null);
              router.refresh();
            }
          }}
        >
          保存
        </button>
        {!isSelf && (
          <button
            type="button"
            className="text-xs text-sky-700 underline"
            onClick={async () => {
              const r = await send(`/api/admin/users/${user.id}/reset-password`, "POST");
              if (!r.ok) setError(String(r.data.error ?? "失敗しました"));
              else {
                setError(null);
                setIssued(String(r.data.password));
                router.refresh();
              }
            }}
          >
            パスワードを再発行
          </button>
        )}
        {!isSelf && (
          <button
            type="button"
            className="text-xs text-red-700 underline"
            onClick={async () => {
              if (!confirm("この利用者を削除しますか？ ログインできなくなり、一覧から消えます。監査ログや文書の記録には氏名が残ります。元に戻せません。")) return;
              const r = await send(`/api/admin/users/${user.id}`, "DELETE");
              if (!r.ok) setError(String(r.data.error ?? "失敗しました"));
              else {
                setError(null);
                router.refresh();
              }
            }}
          >
            削除
          </button>
        )}
      </div>
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
      {issued && <IssuedPassword loginId="" password={issued} onClose={() => setIssued(null)} />}
    </div>
  );
}

/** 承認待ちの利用者：役割と部門を選んで承認するか、却下する */
export function PendingUserControls({ userId, departments }: { userId: number; departments: Department[] }) {
  const router = useRouter();
  const [role, setRole] = useState<Role>("registrant");
  const [departmentId, setDepartmentId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (url: string, method: string, body?: unknown) => {
    setBusy(true);
    const r = await send(url, method, body);
    setBusy(false);
    if (!r.ok) setError(String(r.data.error ?? "失敗しました"));
    else {
      setError(null);
      router.refresh();
    }
  };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} className={`${inputClass} w-40`} aria-label="役割">
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={`${inputClass} w-36`} aria-label="部門">
          <option value="">（なし）</option>
          {selectableDepartments(departments).map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy}
          className={`${buttonClass} py-1 text-xs`}
          onClick={() => run(`/api/admin/users/${userId}`, "PATCH", { role, departmentId: departmentId || null, active: true })}
        >
          承認
        </button>
        <button
          type="button"
          disabled={busy}
          className={`${subButtonClass} py-1 text-xs`}
          onClick={() => {
            if (confirm("この利用者を却下しますか？ 無効のまま残り、BoX3 でログインしても使えません。")) {
              void run(`/api/admin/users/${userId}/reject`, "POST");
            }
          }}
        >
          却下
        </button>
      </div>
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}

export function SettingsForm({
  initial,
}: {
  initial: { documentRoot: string; defaultRetentionYears: number; entryDeadlineDays: number; ownCompanyNames: string[] };
}) {
  const router = useRouter();
  const [v, setV] = useState({
    documentRoot: initial.documentRoot,
    defaultRetentionYears: String(initial.defaultRetentionYears),
    entryDeadlineDays: String(initial.entryDeadlineDays),
    ownCompanyNames: initial.ownCompanyNames.join("\n"),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setMessage(null);
        const r = await send("/api/admin/settings", "PATCH", v);
        if (!r.ok) {
          setErrors((r.data.fields as Record<string, string>) ?? {});
          setMessage(String(r.data.error ?? "失敗しました"));
        } else {
          setErrors({});
          setMessage("保存しました");
          router.refresh();
        }
      }}
    >
      <Field
        label="PDF の保存先（絶対パス）"
        error={errors.documentRoot}
        hint="変更後に確定した文書から、新しい保存先に保存します。すでに保存した文書は元の場所に残ります（移動はしません）"
      >
        <input value={v.documentRoot} onChange={set("documentRoot")} className={`${inputClass} font-mono`} required />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="保存期限の初期値（取引年月日から何年）" error={errors.defaultRetentionYears}>
          <input type="number" min={1} max={100} value={v.defaultRetentionYears} onChange={set("defaultRetentionYears")} className={inputClass} required />
        </Field>
        <Field label="受領から申請までの期限（営業日）" error={errors.entryDeadlineDays}>
          <input type="number" min={1} max={365} value={v.entryDeadlineDays} onChange={set("entryDeadlineDays")} className={inputClass} required />
        </Field>
      </div>
      <Field label="自社名（1 行に 1 つ）" hint="AI が書類から「取引先」を読み取るとき、ここにある名前を除きます">
        <textarea value={v.ownCompanyNames} onChange={set("ownCompanyNames")} rows={2} className={inputClass} />
      </Field>
      <div className="flex items-center gap-3">
        <button type="submit" className={buttonClass}>
          設定を保存
        </button>
        {message && <span className={`text-sm ${Object.keys(errors).length ? "text-red-700" : "text-emerald-700"}`}>{message}</span>}
      </div>
    </form>
  );
}

const CHANGE_LABEL: Record<SyncChange["kinds"][number], string> = {
  rename: "名前の変更",
  parent: "本部の変更",
  restore: "BoX3 に戻った",
  link: "手動で作った部門を BoX3 と結び付け",
};

/** 「BoX3 から同期」：BoX3 の部の一覧を取得し、追加・変更・BoX3 にない を確認してから反映する */
export function Box3SyncPanel({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  /** 「取り込む」を外した追加（照合値） */
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [codeErrors, setCodeErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    setCodeErrors({});
    const r = await send("/api/admin/departments/box3-sync", "GET");
    setBusy(false);
    if (!r.ok) {
      setPlan(null);
      setError(String(r.data.error ?? "BoX3 から取得できませんでした"));
      return;
    }
    const p = r.data as unknown as SyncPlan;
    setPlan(p);
    setCodes(Object.fromEntries(p.additions.map((a) => [a.key, a.proposedCode])));
    setSkip(new Set());
  };

  const apply = async () => {
    if (!plan) return;
    setBusy(true);
    setError(null);
    const r = await send("/api/admin/departments/box3-sync", "POST", { fingerprint: plan.fingerprint, codes, skip: [...skip] });
    setBusy(false);
    if (!r.ok) {
      setError(String(r.data.error ?? "反映できませんでした"));
      setCodeErrors((r.data.codeErrors as Record<string, string>) ?? {});
      if (r.data.stale) setPlan(null);
      return;
    }
    setPlan(null);
    setCodeErrors({});
    setMessage(`追加 ${String(r.data.added)} 件・変更 ${String(r.data.changed)} 件・BoX3 にない ${String(r.data.missing)} 件を反映しました`);
    router.refresh();
  };

  const nothingToDo = plan && plan.additions.length === 0 && plan.changes.length === 0 && plan.missing.length === 0;

  return (
    <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={load} disabled={!enabled || busy} className={`${subButtonClass} py-1 text-xs`}>
          {busy && !plan ? "BoX3 から取得しています…" : "BoX3 から同期"}
        </button>
        <span className="text-xs text-neutral-500">
          {enabled
            ? "BoX3 の「部」を部門として取り込みます。反映する前に内容を確認できます"
            : "BoX3 との同期は設定されていません（環境変数 BOX3_API_TOKEN が必要です）"}
        </span>
      </div>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      {message && <p className="mt-2 text-sm text-emerald-700">{message}</p>}

      {plan && (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-neutral-600">
            BoX3 の組織「{plan.organizationName}」：追加 {plan.additions.length} 件・変更 {plan.changes.length} 件・BoX3 にない{" "}
            {plan.missing.length} 件・変わらない {plan.unchanged} 件
            {plan.skipped.length > 0 && `・取り込めない ${plan.skipped.length} 件`}
          </p>

          {plan.additions.length > 0 && (
            <div>
              <h3 className="text-xs font-bold">追加する部門</h3>
              <p className="text-xs text-neutral-500">
                部門コードは保存先のフォルダ名になり、あとから変えられません。黄色の欄は自動で作った候補です。不要な部門は「取り込む」を外してください（次の同期でまた候補に出ます）。
              </p>
              <table className="mt-1 w-full text-sm">
                <thead className="text-left text-xs text-neutral-500">
                  <tr>
                    <th className="py-1 pr-2">取り込む</th>
                    <th className="py-1 pr-3">本部</th>
                    <th className="py-1 pr-3">部（部門名）</th>
                    <th className="py-1 pr-3">BoX3 の code</th>
                    <th className="py-1">部門コード</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.additions.map((a) => (
                    <tr key={a.key} className={`border-t border-neutral-200 align-top ${skip.has(a.key) ? "text-neutral-400" : ""}`}>
                      <td className="py-1.5 pr-2">
                        <input
                          type="checkbox"
                          checked={!skip.has(a.key)}
                          aria-label={`${a.name} を取り込む`}
                          onChange={(e) => {
                            const next = new Set(skip);
                            if (e.target.checked) next.delete(a.key);
                            else next.add(a.key);
                            setSkip(next);
                          }}
                        />
                      </td>
                      <td className="py-1.5 pr-3">{a.parentName}</td>
                      <td className="py-1.5 pr-3">
                        {a.name}
                        {a.isDivision && <span className="ml-1 text-xs text-neutral-500">（部のない本部）</span>}
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-xs">{a.box3Code ?? <span className="text-neutral-400">（なし）</span>}</td>
                      <td className="py-1.5">
                        <input
                          value={codes[a.key] ?? ""}
                          onChange={(e) => setCodes({ ...codes, [a.key]: e.target.value })}
                          aria-label={`${a.name} の部門コード`}
                          disabled={skip.has(a.key)}
                          className={`${inputClass} w-32 font-mono uppercase ${a.codeGenerated ? "bg-amber-50" : ""}`}
                        />
                        {a.note && <p className="text-xs text-amber-800">{a.note}</p>}
                        {codeErrors[a.key] && <p className="text-xs text-red-700">{codeErrors[a.key]}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {plan.changes.length > 0 && (
            <div>
              <h3 className="text-xs font-bold">変更する部門（部門コードは変えません）</h3>
              <table className="mt-1 w-full text-sm">
                <tbody>
                  {plan.changes.map((c) => (
                    <tr key={c.departmentId} className="border-t border-neutral-200">
                      <td className="py-1.5 pr-3 font-mono">{c.code}</td>
                      <td className="py-1.5 pr-3">
                        {c.before.parentName ?? "—"} / {c.before.name} → {c.after.parentName} / {c.after.name}
                      </td>
                      <td className="py-1.5 text-xs text-neutral-600">{c.kinds.map((k) => CHANGE_LABEL[k]).join("・")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {plan.missing.length > 0 && (
            <div>
              <h3 className="text-xs font-bold">BoX3 にない部門</h3>
              <p className="text-xs text-neutral-500">
                削除はしません。文書と利用者はそのまま残りますが、利用者の追加・承認や書類の登録では選べなくなります。
              </p>
              <ul className="mt-1 space-y-0.5">
                {plan.missing.map((m) => (
                  <li key={m.departmentId}>
                    <span className="font-mono">{m.code}</span> {m.parentName ? `${m.parentName} / ` : ""}
                    {m.name}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {plan.skipped.length > 0 && (
            <div>
              <h3 className="text-xs font-bold text-red-700">取り込めない部</h3>
              <ul className="mt-1 space-y-0.5 text-xs">
                {plan.skipped.map((k, i) => (
                  <li key={i}>
                    {k.parentName} / {k.name}：{k.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center gap-2">
            {nothingToDo ? (
              <p className="text-sm text-emerald-700">BoX3 と同じです。反映するものはありません。</p>
            ) : (
              <button type="button" onClick={apply} disabled={busy} className={`${buttonClass} py-1 text-xs`}>
                {busy ? "反映しています…" : "この内容で反映する"}
              </button>
            )}
            <button type="button" onClick={() => setPlan(null)} disabled={busy} className={`${subButtonClass} py-1 text-xs`}>
              閉じる
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
