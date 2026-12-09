import Link from "next/link";
import { ROLE_LABEL, type CurrentUser } from "@/lib/auth/roles";
import { countPendingForUser } from "@/lib/docs/repository";
import LogoutButton from "./logout-button";

export type NavKey = "scan" | "documents" | "admin" | "account";

/** 各画面の上部。ログイン中の利用者と、画面の切り替え */
export default function AppHeader({ user, current }: { user: CurrentUser; current: NavKey }) {
  const pending = countPendingForUser(user);
  const item = (key: NavKey, href: string, label: React.ReactNode) => (
    <Link
      href={href}
      className={`rounded-md px-3 py-1.5 text-sm ${current === key ? "bg-neutral-900 font-semibold text-white" : "hover:bg-neutral-200"}`}
    >
      {label}
    </Link>
  );
  return (
    <header className="mb-3 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
      <h1 className="text-lg font-bold tracking-tight">そのスキャンは正しい？</h1>
      <nav className="flex flex-wrap items-center gap-1">
        {user.role !== "viewer" && item("scan", "/", "チェック・登録")}
        {item(
          "documents",
          "/documents",
          <>
            文書検索
            {pending > 0 && (
              <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 text-xs font-bold text-white" title="確認待ちの文書">
                {pending}
              </span>
            )}
          </>,
        )}
        {user.role === "admin" && item("admin", "/admin", "管理")}
      </nav>
      <div className="ml-auto flex items-center gap-2 text-sm">
        <span className="text-neutral-600">
          {user.name}
          <span className="ml-1 text-xs text-neutral-500">
            （{user.departmentName ? `${user.departmentName}・` : ""}
            {ROLE_LABEL[user.role]}）
          </span>
        </span>
        {item("account", "/account/password", "パスワード変更")}
        <LogoutButton />
      </div>
    </header>
  );
}
