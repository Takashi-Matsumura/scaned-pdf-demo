import Link from "next/link";
import { ROLE_LABEL, type CurrentUser } from "@/lib/auth/roles";
import { countTodosForUser } from "@/lib/docs/repository";
import LogoutButton from "./logout-button";

export type NavKey = "scan" | "documents" | "search" | "admin" | "account";

/** 各画面の上部。ログイン中の利用者と、画面の切り替え */
export default function AppHeader({ user, current }: { user: CurrentUser; current: NavKey }) {
  const todo = countTodosForUser(user);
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
        {item("documents", "/documents", "文書検索")}
        {item("search", "/search", "AI 検索")}
        {user.role === "admin" && item("admin", "/admin", "管理")}
      </nav>
      {/* 本人が対応すべきもの */}
      <div className="flex flex-wrap gap-1.5 text-xs">
        {todo.confirm > 0 && <Todo href="/documents?status=pending" label="確認待ち" n={todo.confirm} />}
        {todo.paper > 0 && <Todo href="/documents?paper=pending" label="原本の廃棄待ち" n={todo.paper} />}
        {todo.disposal > 0 && <Todo href="/documents?status=disposal_requested" label="廃棄の承認待ち" n={todo.disposal} />}
      </div>
      <div className="ml-auto flex items-center gap-2 text-sm">
        <span className="text-neutral-600">
          {user.name}
          <span className="ml-1 text-xs text-neutral-500">
            （{user.departmentName ? `${user.departmentName}・` : ""}
            {ROLE_LABEL[user.role]}）
          </span>
        </span>
        {/* BoX3 でログインした人のパスワードは BoX3 で管理する。BoX3 のパスワードが変わると誤解されないよう出さない */}
        {user.authMethod !== "oidc" && item("account", "/account/password", "パスワード変更")}
        <LogoutButton />
      </div>
    </header>
  );
}

function Todo({ href, label, n }: { href: string; label: string; n: number }) {
  return (
    <Link href={href} className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-200">
      {label} <span className="tabular-nums">{n}</span>
    </Link>
  );
}
