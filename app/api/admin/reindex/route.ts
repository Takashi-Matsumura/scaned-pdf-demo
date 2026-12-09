import { requireApiUser } from "@/lib/auth/session";
import { requeue } from "@/lib/ai/indexer";

// 本文の読み直し。documentId を指定すればその文書、なければ失敗した文書をすべて
export async function POST(request: Request) {
  const auth = await requireApiUser(request, { mutating: true, roles: ["admin"] });
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => ({}))) as { documentId?: unknown };
  const id = body.documentId === undefined ? undefined : Number(body.documentId);
  if (id !== undefined && (!Number.isSafeInteger(id) || id <= 0)) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
  return Response.json({ ok: true, queued: requeue(id) });
}
