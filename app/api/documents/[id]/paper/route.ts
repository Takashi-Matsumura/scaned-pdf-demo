import { markPaperDisposed } from "@/lib/docs/lifecycle";
import { documentAction } from "@/lib/server/api";

// 紙の原本を廃棄したことを記録する（スキャンした部署が行う）
export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/paper">) {
  return documentAction(request, (await ctx.params).id, (user, id) => markPaperDisposed(user, id));
}
