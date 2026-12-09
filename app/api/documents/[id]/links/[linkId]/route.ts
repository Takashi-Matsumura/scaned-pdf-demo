import { removeLink } from "@/lib/docs/lifecycle";
import { UserError } from "@/lib/docs/repository";
import { documentAction } from "@/lib/server/api";

export async function DELETE(request: Request, ctx: RouteContext<"/api/documents/[id]/links/[linkId]">) {
  const { id, linkId } = await ctx.params;
  return documentAction(request, id, (user, docId) => {
    const n = Number(linkId);
    if (!Number.isSafeInteger(n) || n <= 0) throw new UserError("ひも付けが見つかりません", 404);
    removeLink(user, docId, n);
  });
}
