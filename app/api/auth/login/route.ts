import { audit, db } from "@/lib/db";
import { createSession } from "@/lib/auth/session";
import { verifyPassword } from "@/lib/auth/password";
import { guardRequest } from "@/lib/server/request-guard";

// 総当たり対策：同じログイン ID で続けて失敗したら、しばらく受け付けない
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;
const g = globalThis as typeof globalThis & { __loginFailures?: Map<string, { count: number; until: number }> };
const failures = (g.__loginFailures ??= new Map());

// 存在しない ID でも検証と同じ時間がかかるようにするためのダミー
const DUMMY_HASH =
  "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

export async function POST(request: Request) {
  const rejected = guardRequest(request, { mutating: true });
  if (rejected) return rejected;

  let body: { loginId?: unknown; password?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "入力を読み取れませんでした" }, { status: 400 });
  }
  const loginId = typeof body.loginId === "string" ? body.loginId.trim().toLowerCase().slice(0, 100) : "";
  const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
  if (!loginId || !password) {
    return Response.json({ error: "ログイン ID とパスワードを入力してください" }, { status: 400 });
  }

  const now = Date.now();
  const f = failures.get(loginId);
  if (f && f.until > now) {
    return Response.json({ error: "ログインに続けて失敗したため、しばらくしてからやり直してください" }, { status: 429 });
  }

  const user = db()
    .prepare("SELECT id, password_hash, active FROM users WHERE login_id = ?")
    .get(loginId) as { id: number; password_hash: string; active: number } | undefined;
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok || user.active !== 1) {
    const count = (f && f.until <= now && f.count >= MAX_FAILURES ? 0 : (f?.count ?? 0)) + 1;
    failures.set(loginId, { count, until: count >= MAX_FAILURES ? now + LOCK_MS : 0 });
    audit("login_failed", user?.id ?? null, null, { loginId, locked: count >= MAX_FAILURES });
    return Response.json({ error: "ログイン ID またはパスワードが違います" }, { status: 401 });
  }
  failures.delete(loginId);
  await createSession(user.id);
  audit("login", user.id, null);
  return Response.json({ ok: true });
}
