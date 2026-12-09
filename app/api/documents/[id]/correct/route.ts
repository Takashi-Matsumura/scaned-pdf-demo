import { correctDocument } from "@/lib/docs/lifecycle";
import { parseMetadata, todayJst } from "@/lib/docs/metadata";
import { documentAction, FieldError, str } from "@/lib/server/api";

// 登録済み文書のメタデータを訂正する（新しい版として記録する）
export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/correct">) {
  return documentAction(request, (await ctx.params).id, async (user, id, body) => {
    const parsed = parseMetadata(body.metadata, todayJst());
    if (!parsed.ok) throw new FieldError(parsed.errors);
    await correctDocument(user, id, parsed.value, str(body.reason));
  });
}
