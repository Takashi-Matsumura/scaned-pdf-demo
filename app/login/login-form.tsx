"use client";

import { useState } from "react";
import { buttonClass, Field, inputClass } from "../form-ui";

export default function LoginForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-5 space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        setBusy(true);
        setError(null);
        try {
          const res = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ loginId: form.get("loginId"), password: form.get("password") }),
          });
          const data = (await res.json()) as { error?: string };
          if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
          // サーバ側でログイン後の行き先を決める。認証状態が変わったので、ルーターが覚えている内容
          // （ログイン前の画面や、この画面の「確認しています…」の状態）を捨てて読み込み直す
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- 上のとおり
          window.location.assign("/");
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
          setBusy(false);
        }
      }}
    >
      <Field label="ログイン ID">
        <input name="loginId" autoComplete="username" required className={inputClass} />
      </Field>
      <Field label="パスワード">
        <input name="password" type="password" autoComplete="current-password" required className={inputClass} />
      </Field>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy} className={`${buttonClass} w-full`}>
        {busy ? "確認しています…" : "ログイン"}
      </button>
    </form>
  );
}
