import { requireApiUser } from "@/lib/auth/session";
import { getJob, isSettled, isValidJobId, subscribe } from "@/lib/scan/jobs";
import type { Job } from "@/lib/scan/types";

// チェックの進捗を Server-Sent Events で配信する。更新のたびにジョブ全体を送る。
export async function GET(request: Request, ctx: RouteContext<"/api/jobs/[id]/events">) {
  const auth = await requireApiUser(request, { mutating: false });
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  // 他の利用者のジョブは存在しないものとして扱う
  if (!isValidJobId(id) || getJob(id)?.ownerId !== auth.user.id) {
    return Response.json({ error: "ジョブが見つかりません" }, { status: 404 });
  }

  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        controller.close();
      };
      const send = (job: Job) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`event: job\ndata: ${JSON.stringify(job)}\n\n`));
        if (isSettled(job)) close();
      };
      unsubscribe = subscribe(id, send);
      request.signal.addEventListener("abort", close);
      const current = getJob(id);
      if (current) send(current);
    },
    cancel() {
      unsubscribe();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
    },
  });
}
