import { requireApiUser } from "@/lib/auth/session";
import { rejectPendingUser } from "@/lib/auth/admin";

// 承認待ちの利用者を却下する（無効のまま残す）
export async function POST(request: Request, ctx: RouteContext<"/api/admin/users/[id]/reject">) {
  const auth = await requireApiUser(request, { mutating: true, roles: ["admin"] });
  if (auth.error) return auth.error;
  const id = Number((await ctx.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: "利用者が見つかりません" }, { status: 404 });
  const error = rejectPendingUser(auth.user.id, id);
  return error ? Response.json({ error }, { status: 400 }) : Response.json({ ok: true });
}
