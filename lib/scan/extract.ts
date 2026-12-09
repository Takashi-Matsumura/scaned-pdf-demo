import { DOC_TYPES, type DocType, isValidDate, normalizeCounterparty } from "@/lib/docs/metadata";
import { askVlm } from "./vlm";
import type { ExtractedMetadata } from "./types";

// 書類の1ページ目と最終ページから、登録に使うメタデータの候補を読み取る。
// 結果は入力欄の初期値（提案）にするだけで、確定は必ず人が行う。

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["doc_type", "title", "contract_date", "parties", "amount_yen_tax_included", "contract_start", "contract_end", "auto_renewal"],
  properties: {
    doc_type: { type: "string", enum: [...DOC_TYPES] },
    title: { type: ["string", "null"] },
    contract_date: { type: ["string", "null"] },
    parties: { type: "array", items: { type: "string" }, maxItems: 6 },
    amount_yen_tax_included: { type: ["integer", "null"] },
    contract_start: { type: ["string", "null"] },
    contract_end: { type: ["string", "null"] },
    auto_renewal: { type: ["boolean", "null"] },
  },
} as const;

const PROMPT = `これはスキャンした書類の画像です（1枚目が先頭ページ、2枚目があれば最終ページ）。書類に書かれている内容だけを読み取ってください。書かれていない項目は null にし、推測で埋めないでください。
- doc_type: 書類の種類
- title: 表題（例: 業務委託契約書）
- contract_date: 契約締結日・発行日・取引日。和暦（令和など）は西暦に直し YYYY-MM-DD で
- parties: 契約の当事者・取引の相手方の会社名や氏名（書かれている表記のまま）
- amount_yen_tax_included: 税込の合計金額（円、整数）。税抜しかない場合や金額がない場合は null
- contract_start / contract_end: 契約期間の開始日・終了日（YYYY-MM-DD）
- auto_renewal: 自動更新の条項があれば true、更新しない旨があれば false、記載がなければ null`;

function optDate(v: unknown): string | null {
  return typeof v === "string" && isValidDate(v) ? v : null;
}

function sameCompany(a: string, b: string): boolean {
  const key = (s: string) => normalizeCounterparty(s).replace(/株式会社|有限会社|合同会社|\s/g, "");
  return key(a) !== "" && key(a) === key(b);
}

function parse(content: string, ownCompanyNames: string[]): Omit<ExtractedMetadata, "elapsedMs"> {
  const raw: unknown = JSON.parse(content);
  if (typeof raw !== "object" || raw === null) throw new Error("JSON オブジェクトではありません");
  const o = raw as Record<string, unknown>;
  const parties = Array.isArray(o.parties)
    ? o.parties.filter((p): p is string => typeof p === "string").map((p) => normalizeCounterparty(p).slice(0, 100)).filter(Boolean)
    : [];
  // 自社名を除いた最初の当事者を取引先の候補にする
  const others = parties.filter((p) => !ownCompanyNames.some((own) => sameCompany(p, own)));
  const amount = o.amount_yen_tax_included;
  return {
    docType: DOC_TYPES.includes(o.doc_type as DocType) ? (o.doc_type as DocType) : null,
    title: typeof o.title === "string" ? o.title.trim().slice(0, 100) : null,
    txnDate: optDate(o.contract_date),
    counterparty: others[0] ?? null,
    parties,
    amount: typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0 ? amount : null,
    contractStart: optDate(o.contract_start),
    contractEnd: optDate(o.contract_end),
    autoRenewal: o.auto_renewal === true ? "yes" : o.auto_renewal === false ? "no" : "unknown",
  };
}

export async function extractMetadata(images: Buffer[], ownCompanyNames: string[]): Promise<ExtractedMetadata> {
  const started = Date.now();
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const content = await askVlm({ images, prompt: PROMPT, schemaName: "document_metadata", schema: SCHEMA, maxTokens: 600 });
      return { ...parse(content, ownCompanyNames), elapsedMs: Date.now() - started };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
