import { approveDisposal, cancelDisposal, requestDisposal } from "@/lib/docs/lifecycle";
import { UserError } from "@/lib/docs/repository";
import { documentAction, str } from "@/lib/server/api";

// 保存期限を過ぎた文書の廃棄：申請（request）・取り下げ（cancel）・承認（approve）
export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/disposal">) {
  return documentAction(request, (await ctx.params).id, (user, id, body) => {
    switch (body.action) {
      case "request":
        return requestDisposal(user, id, str(body.reason));
      case "cancel":
        return cancelDisposal(user, id, str(body.reason));
      case "approve":
        return approveDisposal(user, id);
      default:
        throw new UserError("操作を指定してください", 400);
    }
  });
}
