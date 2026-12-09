import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import LoginForm from "./login-form";

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm rounded-lg border border-neutral-300 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-bold">そのスキャンは正しい？</h1>
        <p className="mt-1 text-xs text-neutral-500">スキャン文書の品質チェックと登録・検索</p>
        <Suspense>
          <AlreadyLoggedIn />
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
