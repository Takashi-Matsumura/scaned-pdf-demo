import { rejectNonLocal } from "@/lib/scan/request-guard";
import { getJob, isValidJobId, subscribe } from "@/lib/scan/jobs";
import type { Job } from "@/lib/scan/types";

// チェックの進捗を Server-Sent Events で配信する。更新のたびにジョブ全体を送る。
export async function GET(request: Request, ctx: RouteContext<"/api/jobs/[id]/events">) {
  const rejected = rejectNonLocal(request, { mutating: false });
  if (rejected) return rejected;
  const { id } = await ctx.params;
  if (!isValidJobId(id) || !getJob(id)) {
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
        if (job.status !== "processing") close();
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
