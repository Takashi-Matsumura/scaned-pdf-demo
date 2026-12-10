import { createJob } from "@/lib/scan/jobs";
import { requireApiUser } from "@/lib/auth/session";
import { canUpload, UPLOAD_ROLES } from "@/lib/auth/roles";

const MAX_BYTES = 100 * 1024 * 1024;
/** multipart の境界やヘッダの分の余裕 */
const MULTIPART_OVERHEAD = 64 * 1024;

export async function POST(request: Request) {
  const auth = await requireApiUser(request, { mutating: true, roles: UPLOAD_ROLES });
  if (auth.error) return auth.error;
  if (!canUpload(auth.user)) {
    return Response.json({ error: "部署が設定されていないため登録できません。管理者に連絡してください" }, { status: 403 });
  }

  // 本文を読み込む前にサイズを確かめる（巨大な本文でメモリを使い切らないため）
  const length = Number(request.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0) {
    return Response.json({ error: "Content-Length が必要です" }, { status: 411 });
  }
  if (length > MAX_BYTES + MULTIPART_OVERHEAD) {
    return Response.json({ error: "ファイルサイズは 100MB までです" }, { status: 413 });
  }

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
  const job = await createJob(file.name || "document.pdf", buf, auth.user.id);
  return Response.json({ id: job.id }, { status: 202 });
}
