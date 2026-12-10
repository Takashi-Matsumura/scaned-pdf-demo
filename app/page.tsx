import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth/session";
import { canUpload } from "@/lib/auth/roles";
import { listDepartments } from "@/lib/docs/repository";
import { getSettings } from "@/lib/settings";
import AppHeader from "./app-header";
import { Loading } from "./form-ui";
import ScanChecker from "./scan-checker";

export default function Home() {
  return (
    <main className="flex w-full flex-1 flex-col px-4 py-4 md:h-dvh md:flex-none md:overflow-hidden">
      <Suspense fallback={<Loading />}>
        <Content />
      </Suspense>
    </main>
  );
}

async function Content() {
  const user = await requirePageUser();
  if (user.role === "viewer") redirect("/documents");
  const departments = listDepartments();
  const settings = getSettings();
  return (
    <>
      <AppHeader user={user} current="scan" />
      <p className="mb-3 shrink-0 text-xs text-neutral-600">
        スキャンした PDF を AI がページごとにチェックし、問題がなければ登録を申請できます。AI は社内のサーバだけで動き、書類を外部に送信しません。
      </p>
      {canUpload(user) ? (
        <ScanChecker
          registerContext={{
            departments,
            userDepartmentId: user.departmentId,
            canChooseDepartment: user.role === "admin",
            defaultRetentionYears: settings.defaultRetentionYears,
            entryDeadlineDays: settings.entryDeadlineDays,
          }}
        />
      ) : (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          部署が設定されていないため、書類を登録できません。システム管理者に部署の設定を依頼してください。
        </p>
      )}
    </>
  );
}
