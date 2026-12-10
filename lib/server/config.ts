import path from "node:path";

// サーバの設定。すべて環境変数で変えられる。

const root = process.cwd();

/** アプリのデータ（データベース・一時ファイル）の置き場所 */
export const DATA_ROOT = path.resolve(process.env.DATA_ROOT ?? path.join(root, "data"));

/** 登録が確定した PDF の保存先（社内サーバの所定のディレクトリ） */
export const DOCUMENT_ROOT = path.resolve(process.env.DOCUMENT_ROOT ?? path.join(DATA_ROOT, "documents"));

/** 確認待ちの PDF の置き場所 */
export const STAGING_DIR = path.join(DATA_ROOT, "staging");

export const DB_PATH = path.join(DATA_ROOT, "app.db");

/** 自社名。AI が「取引先」に自社名を拾わないようにするために使う（カンマ区切りで複数可） */
export const OWN_COMPANY_NAMES = (process.env.OWN_COMPANY_NAME ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

/** ログインの有効時間 */
export const SESSION_HOURS = Number(process.env.SESSION_HOURS ?? 12);

/**
 * ローカル以外に、アクセスを受け付けるホスト名（カンマ区切り、ポート付きも可）。
 * 例: docs.example.local,docs.example.local:3000
 */
export const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS ?? "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

/** HTTPS で公開するときは true にする（Cookie に Secure を付ける） */
export const COOKIE_SECURE = process.env.COOKIE_SECURE === "true";

/** 保存期限の初期値（取引年月日からの年数） */
export const DEFAULT_RETENTION_YEARS = Number(process.env.DEFAULT_RETENTION_YEARS ?? 10);

/** 受領から入力までの期限（営業日）。超えたら警告する */
export const ENTRY_DEADLINE_BUSINESS_DAYS = Number(process.env.ENTRY_DEADLINE_BUSINESS_DAYS ?? 7);

// ---- 本文の読み取り（OCR）と AI 検索。送り先はすべてローカルの llama-server ----

/** 文字の読み取り（例: GLM-OCR） */
export const OCR_BASE_URL = process.env.OCR_BASE_URL ?? "http://127.0.0.1:8087";
/** OCR に送る指示。GLM-OCR は "Text Recognition:" */
export const OCR_PROMPT = process.env.OCR_PROMPT ?? "Text Recognition:";
/** 意味検索のためのベクトル化（例: bge-m3） */
export const EMBEDDING_BASE_URL = process.env.EMBEDDING_BASE_URL ?? "http://127.0.0.1:8086";
/** 質問への回答を書く言語モデル。未指定なら画像チェック用の VLM を使う */
export const LLM_BASE_URL = process.env.LLM_BASE_URL ?? process.env.VLM_BASE_URL ?? "http://127.0.0.1:8084";

// ---- BoX3（OpenID Connect）でのログイン。OIDC_ISSUER / OIDC_CLIENT_ID / OIDC_CLIENT_SECRET / APP_BASE_URL の 4 つとも設定したときだけ有効になる ----

/** BoX3 の発行者 URL（BoX3 の OIDC_ISSUER と同じ値。例: https://box3.example.local/api/oidc） */
export const OIDC_ISSUER = (process.env.OIDC_ISSUER ?? "").replace(/\/+$/, "");
/**
 * discovery 文書の URL。未指定なら {OIDC_ISSUER}/.well-known/openid-configuration。
 * BoX3 は issuer が https://box.example と URL のルートでも、discovery は /api/oidc/.well-known/openid-configuration に置いているため指定できるようにする
 */
export const OIDC_DISCOVERY_URL = process.env.OIDC_DISCOVERY_URL || `${OIDC_ISSUER}/.well-known/openid-configuration`;
export const OIDC_CLIENT_ID = process.env.OIDC_CLIENT_ID ?? "";
export const OIDC_CLIENT_SECRET = process.env.OIDC_CLIENT_SECRET ?? "";
/**
 * このアプリの公開 URL（例: https://docs.example.local）。BoX3 からの戻り先
 * {APP_BASE_URL}/api/auth/oidc/callback を組み立てる。Host ヘッダは信用しない。
 * 既定値は置かない（設定し忘れたまま本番で有効になり、戻り先が誤った URL になるのを防ぐ）
 */
export const APP_BASE_URL = (process.env.APP_BASE_URL ?? "").replace(/\/+$/, "");
/** 画面に出すボタンの名前 */
export const OIDC_PROVIDER_NAME = process.env.OIDC_PROVIDER_NAME ?? "BoX3";

export const OIDC_ENABLED = Boolean(OIDC_ISSUER && OIDC_CLIENT_ID && OIDC_CLIENT_SECRET && APP_BASE_URL);

function originOf(url: string): string {
  try {
    return url ? new URL(url).origin : "";
  } catch {
    return "";
  }
}

// ---- BoX3 の組織階層（部署マスタの同期）。BOX3_API_TOKEN を設定したときだけ使える ----

/**
 * BoX3 の外部連携 API トークン（lfat_ で始まる。権限は organization:departments:read だけでよい）。
 * サーバの中だけで使い、画面・クライアントのコード・ログには出さない
 */
export const BOX3_API_TOKEN = process.env.BOX3_API_TOKEN ?? "";
/** BoX3 の URL。未指定なら OIDC_ISSUER の origin を使う */
export const BOX3_BASE_URL = (process.env.BOX3_BASE_URL || originOf(OIDC_ISSUER)).replace(/\/+$/, "");
export const BOX3_SYNC_ENABLED = Boolean(BOX3_API_TOKEN && BOX3_BASE_URL);
