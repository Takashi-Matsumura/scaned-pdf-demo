import { requireApiUser } from "@/lib/auth/session";
import { resetPassword } from "@/lib/auth/admin";

export async function POST(request: Request, ctx: RouteContext<"/api/admin/users/[id]/reset-password">) {
  const auth = await requireApiUser(request, { mutating: true, roles: ["admin"] });
  if (auth.error) return auth.error;
  const id = Number((await ctx.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: "利用者が見つかりません" }, { status: 404 });
  const r = await resetPassword(auth.user.id, id);
  if ("error" in r) return Response.json({ error: r.error }, { status: 400 });
  return Response.json({ password: r.password }, { headers: { "cache-control": "no-store" } });
}
