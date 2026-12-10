import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { OIDC_ENABLED, OIDC_PROVIDER_NAME } from "@/lib/server/config";
import { buttonClass } from "../form-ui";
import LoginForm from "./login-form";

const OIDC_MESSAGES: Record<string, string> = {
  pending: "利用の申請を受け付けました。システム管理者が役割と部署を決めて承認すると、使えるようになります。承認されたら、もう一度ログインしてください。",
  not_registered: "このアカウントは無効になっています。必要な場合はシステム管理者に問い合わせてください。",
  expired: "ログインに時間がかかりすぎたか、別の画面から始めたため、やり直してください。",
  cancelled: "ログインが中止されました。",
  provider_error: "ログインサーバとの通信に失敗しました。しばらくしてからやり直すか、ID とパスワードでログインしてください。",
  disabled: "このサーバでは利用できません。",
};

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm rounded-lg border border-neutral-300 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-bold">そのスキャンは正しい？</h1>
        <p className="mt-1 text-xs text-neutral-500">スキャン文書の品質チェックと登録・検索</p>
        <Suspense>
          <AlreadyLoggedIn />
        </Suspense>
        <Suspense>
          <OidcLogin searchParams={searchParams} />
        </Suspense>
        <LoginForm />
        <p className="mt-4 text-xs text-neutral-500">アカウントやパスワードの再発行は、システム管理者に依頼してください。</p>
      </div>
    </main>
  );
}

/** ログイン済みならトップへ移す */
async function AlreadyLoggedIn() {
  const user = await getCurrentUser();
  if (user) redirect(user.role === "viewer" ? "/documents" : "/");
  return null;
}

/**
 * 「BoX3 でログイン」のボタン。環境変数をビルド時でなく実行時に読むため、動的に描画する
 * （searchParams を待つことで事前レンダリングの対象から外れる）
 */
async function OidcLogin({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const reason = (await searchParams).oidc;
  if (!OIDC_ENABLED) return null;
  const message = typeof reason === "string" && Object.hasOwn(OIDC_MESSAGES, reason) ? OIDC_MESSAGES[reason] : undefined;
  return (
    <div className="mt-5">
      {/* BoX3 のログイン画面へ移るため、通常のリンクで画面ごと遷移する */}
      <a href="/api/auth/oidc/start" className={`${buttonClass} block w-full text-center`}>
        {OIDC_PROVIDER_NAME} でログイン
      </a>
      {message && (
        <p className={`mt-2 text-sm ${reason === "pending" ? "rounded-md bg-amber-50 p-3 text-amber-900" : "text-red-700"}`}>{message}</p>
      )}
      <p className="mt-4 flex items-center gap-2 text-xs text-neutral-400">
        <span className="h-px flex-1 bg-neutral-200" />
        または ID とパスワードで
        <span className="h-px flex-1 bg-neutral-200" />
      </p>
    </div>
  );
}
