import { Suspense } from "react";
import { requirePageUser } from "@/lib/auth/session";
import AppHeader from "../../app-header";
import { Loading } from "../../form-ui";
import PasswordForm from "./password-form";

export default function PasswordPage() {
  return (
    <main className="flex w-full flex-1 flex-col px-4 py-4">
      <Suspense fallback={<Loading />}>
        <Content />
      </Suspense>
    </main>
  );
}

async function Content() {
  const user = await requirePageUser({ allowPasswordChange: true });
  return (
    <>
      <AppHeader user={user} current="account" />
      <section className="mx-auto mt-6 w-full max-w-md rounded-lg border border-neutral-300 bg-white p-6">
        <h2 className="text-base font-bold">パスワードの変更</h2>
        {user.authMethod === "oidc" ? (
          <p className="mt-2 rounded-md bg-neutral-50 p-3 text-sm text-neutral-700">
            BoX3 でログインしています。パスワードは BoX3 で管理しているため、ここでは変更できません。BoX3 のパスワードは BoX3 で変更してください。
          </p>
        ) : (
          <>
            {user.mustChangePassword && (
              <p className="mt-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                初期パスワードのままです。使い始める前に、ご自身で決めたパスワードに変更してください。
              </p>
            )}
            <PasswordForm />
          </>
        )}
      </section>
    </>
  );
}
