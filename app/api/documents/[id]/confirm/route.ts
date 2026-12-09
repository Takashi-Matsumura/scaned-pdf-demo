import { requireApiUser } from "@/lib/auth/session";
import { CONFIRM_ROLES } from "@/lib/auth/roles";
import { parseMetadata, todayJst } from "@/lib/docs/metadata";
import { confirmDocument, UserError } from "@/lib/docs/repository";
import { kickIndexer } from "@/lib/ai/indexer";

// 確認者が内容を確かめて登録を確定する（必要ならメタデータを直して確定する）
export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/confirm">) {
  const auth = await requireApiUser(request, { mutating: true, roles: CONFIRM_ROLES });
  if (auth.error) return auth.error;
  const id = Number((await ctx.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: "文書が見つかりません" }, { status: 404 });

  let body: { metadata?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "入力を読み取れませんでした" }, { status: 400 });
  }
  const parsed = parseMetadata(body.metadata, todayJst());
  if (!parsed.ok) return Response.json({ error: "入力内容を確認してください", fields: parsed.errors }, { status: 400 });
  try {
    await confirmDocument(auth.user, id, parsed.value);
    kickIndexer(); // 本文の読み取りを始める
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: e.status });
    console.error(e);
    return Response.json({ error: "登録の確定に失敗しました" }, { status: 500 });
  }
}
