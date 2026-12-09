import { deleteDocument } from "@/lib/docs/lifecycle";
import { documentAction, str } from "@/lib/server/api";

// 論理削除（PDF と記録は残し、通常の検索に出さない）
export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/delete">) {
  return documentAction(request, (await ctx.params).id, (user, id, body) => deleteDocument(user, id, str(body.reason)));
}
