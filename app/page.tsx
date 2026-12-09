import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth/session";
import { canUpload } from "@/lib/auth/roles";
import { listDepartments } from "@/lib/docs/repository";
import { DEFAULT_RETENTION_YEARS, ENTRY_DEADLINE_BUSINESS_DAYS } from "@/lib/server/config";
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
            defaultRetentionYears: DEFAULT_RETENTION_YEARS,
            entryDeadlineDays: ENTRY_DEADLINE_BUSINESS_DAYS,
          }}
        />
      ) : (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          部門が設定されていないため、書類を登録できません。システム管理者に部門の設定を依頼してください。
        </p>
      )}
    </>
  );
}
