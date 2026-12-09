import fs from "node:fs/promises";
import { getJob, isValidJobId, pageImagePath } from "@/lib/scan/jobs";

export async function GET(_request: Request, ctx: RouteContext<"/api/jobs/[id]/pages/[page]">) {
  const { id, page } = await ctx.params;
  const job = isValidJobId(id) ? getJob(id) : undefined;
  const n = Number(page);
  if (!job || !/^\d+$/.test(page) || n < 1 || n > job.pageCount) {
    return new Response("Not found", { status: 404 });
  }
  try {
    const data = await fs.readFile(pageImagePath(id, n));
    return new Response(new Uint8Array(data), {
      headers: { "content-type": "image/jpeg", "cache-control": "private, no-store" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
