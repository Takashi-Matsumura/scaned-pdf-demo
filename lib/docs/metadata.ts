// 文書のメタデータの定義・検証・ファイル名の組み立て。
// 入力画面（クライアント）とサーバの両方で使うため、サーバ専用のモジュールを import しないこと。

export const DOC_TYPES = [
  "契約書",
  "覚書",
  "合意書",
  "注文書",
  "注文請書",
  "発注書",
  "見積書",
  "請求書",
  "納品書",
  "領収書",
  "その他",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const CONFIDENTIALITY = ["一般", "社外秘", "極秘"] as const;
export type Confidentiality = (typeof CONFIDENTIALITY)[number];

export const AUTO_RENEWAL = { unknown: "不明", yes: "あり", no: "なし" } as const;
export type AutoRenewal = keyof typeof AUTO_RENEWAL;

/** 紙の原本は、スキャンした部署が確定後に廃棄する（「廃棄予定」が既定） */
export const PAPER_DISPOSITION = ["廃棄予定", "保管", "未定"] as const;
export type PaperDisposition = (typeof PAPER_DISPOSITION)[number];

export type DocumentMetadata = {
  departmentId: number;
  docType: DocType;
  title: string;
  /** 取引年月日（契約書は契約締結日）YYYY-MM-DD */
  txnDate: string;
  counterparty: string;
  /** 税込の金額（円）。記載がなければ null */
  amount: number | null;
  receivedDate: string;
  contractStart: string | null;
  contractEnd: string | null;
  autoRenewal: AutoRenewal;
  voucherNo: string;
  confidentiality: Confidentiality;
  retentionUntil: string;
  paperDisposition: PaperDisposition;
  paperLocation: string;
  notes: string;
};

export type FieldErrors = Partial<Record<keyof DocumentMetadata, string>>;

export const FIELD_LABEL: Record<keyof DocumentMetadata, string> = {
  departmentId: "部署",
  docType: "書類種別",
  title: "件名",
  txnDate: "取引年月日",
  counterparty: "取引先",
  amount: "金額（税込）",
  receivedDate: "受領日",
  contractStart: "契約期間（開始）",
  contractEnd: "契約期間（終了）",
  autoRenewal: "自動更新",
  voucherNo: "関連する伝票番号",
  confidentiality: "機密区分",
  retentionUntil: "保存期限",
  paperDisposition: "紙の原本",
  paperLocation: "原本の保管場所",
  notes: "備考",
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3]) &&
    Number(m[1]) >= 1900 &&
    Number(m[1]) <= 2200
  );
}

/** 取引先の表記をそろえる（「㈱」「(株)」→「株式会社」など、空白の整理） */
export function normalizeCounterparty(s: string): string {
  return s
    .replace(/[㈱]|[(（]株[)）]/g, "株式会社")
    .replace(/[㈲]|[(（]有[)）]/g, "有限会社")
    .replace(/[(（]合[)）]/g, "合同会社")
    .replace(/[\s　]+/g, " ")
    .trim();
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** 入力値（JSON）を検証してメタデータにする */
export function parseMetadata(
  input: unknown,
  today: string,
): { ok: true; value: DocumentMetadata } | { ok: false; errors: FieldErrors } {
  const o = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const errors: FieldErrors = {};

  const departmentId = Number(o.departmentId);
  if (!Number.isInteger(departmentId) || departmentId <= 0) errors.departmentId = "部署を選んでください";

  const docType = o.docType as DocType;
  if (!DOC_TYPES.includes(docType)) errors.docType = "書類種別を選んでください";

  const title = str(o.title, 100);

  const txnDate = str(o.txnDate, 10);
  if (!isValidDate(txnDate)) errors.txnDate = "取引年月日を YYYY-MM-DD で入力してください";

  const counterparty = normalizeCounterparty(str(o.counterparty, 100));
  if (!counterparty) errors.counterparty = "取引先を入力してください";

  let amount: number | null = null;
  if (o.amount !== null && o.amount !== undefined && o.amount !== "") {
    const n = typeof o.amount === "number" ? o.amount : Number(String(o.amount).replace(/[,，円\s]/g, ""));
    if (!Number.isSafeInteger(n) || n < 0) errors.amount = "金額は 0 以上の整数（円）で入力してください";
    else amount = n;
  }

  const receivedDate = str(o.receivedDate, 10);
  if (!isValidDate(receivedDate)) errors.receivedDate = "受領日を YYYY-MM-DD で入力してください";
  else if (receivedDate > today) errors.receivedDate = "受領日に未来の日付は入力できません";

  const optDate = (key: "contractStart" | "contractEnd"): string | null => {
    const v = str(o[key], 10);
    if (!v) return null;
    if (!isValidDate(v)) errors[key] = "YYYY-MM-DD で入力してください";
    return v;
  };
  const contractStart = optDate("contractStart");
  const contractEnd = optDate("contractEnd");
  if (contractStart && contractEnd && !errors.contractEnd && contractEnd < contractStart) {
    errors.contractEnd = "終了日が開始日より前です";
  }

  const autoRenewal = (o.autoRenewal ?? "unknown") as AutoRenewal;
  if (!(autoRenewal in AUTO_RENEWAL)) errors.autoRenewal = "自動更新の有無を選んでください";

  const voucherNo = str(o.voucherNo, 50);

  const confidentiality = o.confidentiality as Confidentiality;
  if (!CONFIDENTIALITY.includes(confidentiality)) errors.confidentiality = "機密区分を選んでください";

  const retentionUntil = str(o.retentionUntil, 10);
  if (!isValidDate(retentionUntil)) errors.retentionUntil = "保存期限を YYYY-MM-DD で入力してください";
  else if (!errors.txnDate && retentionUntil < txnDate) errors.retentionUntil = "保存期限が取引年月日より前です";

  const paperDisposition = o.paperDisposition as PaperDisposition;
  if (!PAPER_DISPOSITION.includes(paperDisposition)) errors.paperDisposition = "紙の原本の扱いを選んでください";

  const paperLocation = str(o.paperLocation, 100);
  const notes = str(o.notes, 1000);

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      departmentId,
      docType,
      title,
      txnDate,
      counterparty,
      amount,
      receivedDate,
      contractStart,
      contractEnd,
      autoRenewal,
      voucherNo,
      confidentiality,
      retentionUntil,
      paperDisposition,
      paperLocation,
      notes,
    },
  };
}

/** ファイル名に使えない文字や、フォルダをさかのぼる表記を取り除く */
export function sanitizeFilePart(s: string, max = 60): string {
  const cleaned = s
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .replace(/\s+/g, "")
    .replace(/\.{2,}/g, "_")
    .replace(/^[.\s_]+|[.\s]+$/g, "");
  return Array.from(cleaned).slice(0, max).join("") || "_";
}

export function documentCode(id: number): string {
  return `D${String(id).padStart(6, "0")}`;
}

/** 例: D000123_20261031_株式会社サンプル商事_550000_業務委託契約書.pdf */
export function buildFileName(id: number, m: Pick<DocumentMetadata, "txnDate" | "counterparty" | "amount" | "docType" | "title">): string {
  const kind = m.docType === "その他" && m.title ? m.title : m.docType;
  return [
    documentCode(id),
    m.txnDate.replaceAll("-", ""),
    sanitizeFilePart(m.counterparty),
    String(m.amount ?? 0),
    sanitizeFilePart(kind, 30),
  ].join("_") + ".pdf";
}

/** 受領日から登録日までの営業日数（土日を除く。祝日は考慮しない） */
export function businessDaysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  let days = 0;
  for (let t = start + 86400_000; t <= end; t += 86400_000) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) days++;
  }
  return days;
}

/** 日本時間の今日（YYYY-MM-DD） */
export function todayJst(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

export function addYears(date: string, years: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return `${y + years}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}
