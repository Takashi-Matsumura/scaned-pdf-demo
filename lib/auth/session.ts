import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { db, nowIso } from "@/lib/db";
import { COOKIE_SECURE, SESSION_HOURS } from "@/lib/server/config";
import { guardRequest } from "@/lib/server/request-guard";
import type { CurrentUser, Role } from "./roles";

const COOKIE_NAME = COOKIE_SECURE ? "__Host-sid" : "sid";

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: number, authMethod: "password" | "oidc" = "password") {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_HOURS * 3600_000);
  const d = db();
  d.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now.toISOString());
  d.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, auth_method) VALUES (?, ?, ?, ?, ?)",
  ).run(tokenHash(token), userId, now.toISOString(), expires.toISOString(), authMethod);
  (await cookies()).set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE_NAME)?.value;
  if (token) db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash(token));
  jar.delete(COOKIE_NAME);
}

/** ユーザのすべてのログインを無効にする（パスワード変更・無効化のとき） */
export function destroyUserSessions(userId: number) {
  db().prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

type UserRow = {
  id: number;
  login_id: string;
  name: string;
  role: Role;
  department_id: number | null;
  department_name: string | null;
  department_code: string | null;
  must_change_password: number;
  auth_method: string;
};

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token) return null;
  // 以降は同期のデータベース読み取りと現在時刻を使うため、事前レンダリングの対象から外す
  await io();
  const row = db()
    .prepare(
      `SELECT u.id, u.login_id, u.name, u.role, u.department_id, d.name AS department_name, d.code AS department_code,
              u.must_change_password, s.auth_method
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN departments d ON d.id = u.department_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    )
    .get(tokenHash(token), nowIso()) as UserRow | undefined;
  if (!row) return null;
  return {
    id: row.id,
    loginId: row.login_id,
    name: row.name,
    role: row.role,
    departmentId: row.department_id,
    departmentName: row.department_name,
    departmentCode: row.department_code,
    // BoX3 でログインした人はこのアプリのパスワードを使っていないので、初期パスワードの変更を求めない
    mustChangePassword: row.must_change_password === 1 && row.auth_method !== "oidc",
    authMethod: row.auth_method === "oidc" ? "oidc" : "password",
  };
}

/** ページ用。未ログインならログイン画面へ、初期パスワードのままなら変更画面へ移す */
export async function requirePageUser({ allowPasswordChange = false } = {}): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !allowPasswordChange) redirect("/account/password");
  return user;
}

/**
 * API 用。送信元の検査とログインの確認をまとめて行う。
 * 問題があればエラーレスポンスを返す。
 */
export async function requireApiUser(
  request: Request,
  { mutating, roles, allowPasswordChange = false }: { mutating: boolean; roles?: Role[]; allowPasswordChange?: boolean },
): Promise<{ user: CurrentUser; error?: undefined } | { user?: undefined; error: Response }> {
  const rejected = guardRequest(request, { mutating });
  if (rejected) return { error: rejected };
  const user = await getCurrentUser();
  if (!user) return { error: Response.json({ error: "ログインしてください" }, { status: 401 }) };
  if (user.mustChangePassword && !allowPasswordChange) {
    return { error: Response.json({ error: "初期パスワードを変更してください" }, { status: 403 }) };
  }
  if (roles && !roles.includes(user.role)) {
    return { error: Response.json({ error: "この操作の権限がありません" }, { status: 403 }) };
  }
  return { user };
}
