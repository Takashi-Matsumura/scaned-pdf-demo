import { requireApiUser } from "@/lib/auth/session";
import { CONFIRM_ROLES } from "@/lib/auth/roles";
import { rejectDocument, UserError } from "@/lib/docs/repository";

export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/reject">) {
  const auth = await requireApiUser(request, { mutating: true, roles: CONFIRM_ROLES });
  if (auth.error) return auth.error;
  const id = Number((await ctx.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: "文書が見つかりません" }, { status: 404 });

  let body: { reason?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "入力を読み取れませんでした" }, { status: 400 });
  }
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (!reason) return Response.json({ error: "差し戻しの理由を入力してください" }, { status: 400 });
  try {
    await rejectDocument(auth.user, id, reason);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: e.status });
    console.error(e);
    return Response.json({ error: "差し戻しに失敗しました" }, { status: 500 });
  }
}
