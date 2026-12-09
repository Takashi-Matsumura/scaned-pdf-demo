import { createJob } from "@/lib/scan/jobs";

const MAX_BYTES = 100 * 1024 * 1024;

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "フォームデータを読み取れませんでした" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "PDF ファイルを指定してください" }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_BYTES) {
    return Response.json({ error: "ファイルサイズは 100MB までです" }, { status: 400 });
  }
  const buf = Buffer.from(await file.arrayBuffer());
  // 拡張子や Content-Type ではなく中身で判定する
  if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return Response.json({ error: "PDF ファイルではありません" }, { status: 400 });
  }
  const job = await createJob(file.name || "document.pdf", buf);
  return Response.json({ id: job.id }, { status: 202 });
}
