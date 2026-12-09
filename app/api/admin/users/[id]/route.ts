import { requireApiUser } from "@/lib/auth/session";
import { updateUser } from "@/lib/auth/admin";

export async function PATCH(request: Request, ctx: RouteContext<"/api/admin/users/[id]">) {
  const auth = await requireApiUser(request, { mutating: true, roles: ["admin"] });
  if (auth.error) return auth.error;
  const id = Number((await ctx.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: "利用者が見つかりません" }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const error = updateUser(auth.user.id, id, body);
  return error ? Response.json({ error }, { status: 400 }) : Response.json({ ok: true });
}
