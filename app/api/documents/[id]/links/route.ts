import { addLink } from "@/lib/docs/lifecycle";
import { documentAction, str } from "@/lib/server/api";

export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/links">) {
  return documentAction(request, (await ctx.params).id, (user, id, body) => addLink(user, id, str(body.to), str(body.relation)));
}
