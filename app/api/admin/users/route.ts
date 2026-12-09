import { requireApiUser } from "@/lib/auth/session";
import { createUser } from "@/lib/auth/admin";

// 利用者を作成し、初期パスワードを一度だけ返す（初回ログイン時に変更させる）
export async function POST(request: Request) {
  const auth = await requireApiUser(request, { mutating: true, roles: ["admin"] });
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const r = await createUser(auth.user.id, body);
  if ("error" in r) return Response.json({ error: r.error }, { status: 400 });
  return Response.json({ password: r.password }, { status: 201, headers: { "cache-control": "no-store" } });
}
