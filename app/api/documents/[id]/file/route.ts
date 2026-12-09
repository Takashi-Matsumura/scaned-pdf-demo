import fs from "node:fs/promises";
import { requireApiUser } from "@/lib/auth/session";
import { audit } from "@/lib/db";
import { buildFileName } from "@/lib/docs/metadata";
import { canViewDocument, documentFilePath, getDocument } from "@/lib/docs/repository";

export async function GET(request: Request, ctx: RouteContext<"/api/documents/[id]/file">) {
  const auth = await requireApiUser(request, { mutating: false });
  if (auth.error) return auth.error;
  const id = Number((await ctx.params).id);
  const doc = Number.isSafeInteger(id) && id > 0 ? getDocument(id) : undefined;
  // 見る権限のない文書は存在しないものとして扱う
  if (!doc || !canViewDocument(auth.user, doc)) return new Response("Not found", { status: 404 });
  const file = documentFilePath(doc);
  if (!file) return new Response("Not found", { status: 404 });
  let data: Buffer;
  try {
    data = await fs.readFile(file);
  } catch {
    return new Response("Not found", { status: 404 });
  }
  audit("document_viewed", auth.user.id, doc.id);
  const name = buildFileName(doc.id, {
    txnDate: doc.txn_date,
    counterparty: doc.counterparty,
    amount: doc.amount,
    docType: doc.doc_type as Parameters<typeof buildFileName>[1]["docType"],
    title: doc.title,
  });
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${download ? "attachment" : "inline"}; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
