import type { AutoRenewal, DocType } from "@/lib/docs/metadata";

export type Severity = "warn" | "ng";
export type Verdict = "pending" | "ok" | "warn" | "ng";

export type IssueSource = "image" | "vlm" | "document";

/** ページ画像上の位置（左上原点、幅・高さに対する 0〜1 の割合） */
export type Region = { x: number; y: number; w: number; h: number };

export type Issue = {
  code: string;
  severity: Severity;
  message: string;
  source: IssueSource;
  /** 問題の位置。位置を特定できない指摘では省略 */
  regions?: Region[];
};

export type ImageMetrics = {
  /** 埋め込み画像の実効解像度（スキャン画像がない場合は null） */
  ppi: number | null;
  /** 文字などのインク画素の割合 */
  inkRatio: number;
  /** 紙の地の明るさ（0-255） */
  paperLevel: number;
  /** 最も濃い部分の明るさ（0-255、1パーセンタイル） */
  inkLevel: number;
  /** 文字の輪郭のシャープさ（大きいほど鮮明） */
  sharpness: number;
  /** 推定した傾き（度） */
  skewDeg: number;
  /** 左揃え度 - 右揃え度（負なら天地逆の疑い） */
  alignmentScore: number;
  /** 文字の重心の上寄り度（0.5 - 重心の高さ / ページの高さ。負なら下寄りで天地逆の疑い） */
  inkBalance: number;
  /** 縦方向の行構造の強さ / 横方向（1 を大きく超えると 90 度回転の疑い） */
  verticalRatio: number;
};

export type VlmResult = {
  foreignObject: boolean;
  foreignObjectWhere: string;
  pageNumberText: string | null;
  elapsedMs: number;
};

export type PageResult = {
  page: number;
  stage: "pending" | "image_checked" | "done";
  metrics: ImageMetrics | null;
  vlm: VlmResult | null;
  issues: Issue[];
  verdict: Verdict;
  /** 表示用ページ画像のピクセルサイズ（位置の枠を正しく重ねるため） */
  imageWidth: number | null;
  imageHeight: number | null;
};

export type JobStatus = "processing" | "done" | "error";

/** AI が書類から読み取ったメタデータの候補（入力欄の初期値にする） */
export type ExtractedMetadata = {
  docType: DocType | null;
  title: string | null;
  txnDate: string | null;
  counterparty: string | null;
  parties: string[];
  amount: number | null;
  contractStart: string | null;
  contractEnd: string | null;
  autoRenewal: AutoRenewal;
  elapsedMs: number;
};

export type Extraction = {
  /** waiting: チェック完了待ち / skipped: 再スキャンが必要なため読み取らない */
  status: "waiting" | "running" | "done" | "error" | "skipped";
  result: ExtractedMetadata | null;
  error: string | null;
};

export type Job = {
  id: string;
  fileName: string;
  createdAt: string;
  status: JobStatus;
  pageCount: number;
  pages: PageResult[];
  documentIssues: Issue[];
  verdict: Verdict;
  error: string | null;
  /** 全体の処理時間（完了時） */
  elapsedMs: number | null;
  /** アップロードした利用者（本人だけが結果を見られる） */
  ownerId: number;
  extraction: Extraction;
  /** 登録を申請した場合の文書 ID */
  registeredDocumentId: number | null;
};
