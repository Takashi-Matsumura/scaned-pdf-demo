import { restoreDocument } from "@/lib/docs/lifecycle";
import { documentAction, str } from "@/lib/server/api";

export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/restore">) {
  return documentAction(request, (await ctx.params).id, (user, id, body) => restoreDocument(user, id, str(body.reason)));
}
