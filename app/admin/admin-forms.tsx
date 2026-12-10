"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ROLE_LABEL, ROLES, type Role } from "@/lib/auth/roles";
import { buttonClass, Field, inputClass, subButtonClass } from "../form-ui";

type Department = { id: number; code: string; name: string };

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
            {departments.map((d) => (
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
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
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
          {departments.map((d) => (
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
