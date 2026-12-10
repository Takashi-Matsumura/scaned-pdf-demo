import { requireApiUser } from "@/lib/auth/session";
import { discardJob, getJob, isValidJobId } from "@/lib/scan/jobs";

// 申請しないスキャンを破棄する（本人のもので、チェックが終わり、未申請のものだけ）
export async function DELETE(request: Request, ctx: RouteContext<"/api/jobs/[id]">) {
  const auth = await requireApiUser(request, { mutating: true });
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  const job = isValidJobId(id) ? getJob(id) : undefined;
  if (!job || job.ownerId !== auth.user.id) return Response.json({ error: "スキャン結果が見つかりません" }, { status: 404 });
  const error = await discardJob(job);
  return error ? Response.json({ error }, { status: 409 }) : Response.json({ ok: true });
}
