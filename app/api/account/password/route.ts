import { audit, db, nowIso } from "@/lib/db";
import { createSession, destroyUserSessions, requireApiUser } from "@/lib/auth/session";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/auth/password";

export async function POST(request: Request) {
  const auth = await requireApiUser(request, { mutating: true, allowPasswordChange: true });
  if (auth.error) return auth.error;
  const { user } = auth;
  // BoX3 でログインした人のパスワードは BoX3 で管理する（このアプリのパスワードは変えさせない）
  if (user.authMethod === "oidc") {
    return Response.json({ error: "BoX3 でログインしています。パスワードは BoX3 で変更してください" }, { status: 403 });
  }

  let body: { current?: unknown; next?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "入力を読み取れませんでした" }, { status: 400 });
  }
  const current = typeof body.current === "string" ? body.current : "";
  const next = typeof body.next === "string" ? body.next : "";

  const row = db().prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id) as { password_hash: string };
  if (!(await verifyPassword(current, row.password_hash))) {
    return Response.json({ error: "現在のパスワードが違います" }, { status: 400 });
  }
  const problem = passwordProblem(next);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  if (next === current) return Response.json({ error: "現在と同じパスワードは使えません" }, { status: 400 });

  db()
    .prepare("UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?")
    .run(await hashPassword(next), nowIso(), user.id);
  // ほかの端末のログインを無効にし、この端末だけ新しくログインし直す
  destroyUserSessions(user.id);
  await createSession(user.id);
  audit("password_changed", user.id, null);
  return Response.json({ ok: true });
}
