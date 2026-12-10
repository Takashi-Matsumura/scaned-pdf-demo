"use client";

import { useState } from "react";
import { buttonClass, Field, inputClass } from "../../form-ui";

export default function PasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        if (form.get("next") !== form.get("confirm")) {
          setError("新しいパスワードが確認用と一致しません");
          return;
        }
        setBusy(true);
        setError(null);
        try {
          const res = await fetch("/api/account/password", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ current: form.get("current"), next: form.get("next") }),
          });
          const data = (await res.json()) as { error?: string };
          if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
          // ログインし直した（Cookie が変わった）ので、ページごと読み込み直す。
          // router.replace("/") だと、初回ログイン時に覚えた「/ → /account/password への転送」が使われ、この画面に留まってしまう
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- 認証状態が変わったので、ルーターが覚えている内容を捨てて読み込み直す
          window.location.assign("/");
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
          setBusy(false);
        }
      }}
    >
      <Field label="現在のパスワード">
        <input name="current" type="password" autoComplete="current-password" required className={inputClass} />
      </Field>
      <Field label="新しいパスワード" hint="10 文字以上">
        <input name="next" type="password" autoComplete="new-password" minLength={10} required className={inputClass} />
      </Field>
      <Field label="新しいパスワード（確認）">
        <input name="confirm" type="password" autoComplete="new-password" minLength={10} required className={inputClass} />
      </Field>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy} className={buttonClass}>
        {busy ? "変更しています…" : "変更する"}
      </button>
    </form>
  );
}
