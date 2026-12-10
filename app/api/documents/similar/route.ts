import { requireApiUser } from "@/lib/auth/session";
import { findSimilarDocuments } from "@/lib/docs/similar";

// 申請しようとしている書類と、登録項目が同じ文書（二重申請の疑い）を返す
export async function GET(request: Request) {
  const auth = await requireApiUser(request, { mutating: false });
  if (auth.error) return auth.error;
  const p = new URL(request.url).searchParams;
  const amountRaw = (p.get("amount") ?? "").replace(/[,，\s円]/g, "");
  const amount = amountRaw === "" || !/^\d+$/.test(amountRaw) ? null : Number(amountRaw);
  const docs = findSimilarDocuments(auth.user, {
    txnDate: p.get("txnDate") ?? "",
    docType: p.get("docType") ?? "",
    counterparty: p.get("counterparty") ?? "",
    amount,
  });
  return Response.json({ documents: docs }, { headers: { "cache-control": "no-store" } });
}
