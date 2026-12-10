import "server-only";
import { createHash, createPublicKey, randomBytes, verify, type JsonWebKey } from "node:crypto";
import { APP_BASE_URL, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_DISCOVERY_URL, OIDC_ISSUER } from "@/lib/server/config";

// BoX3 を OpenID Connect Provider とするログイン（Authorization Code + PKCE）。
// 外部のライブラリを使わず、node:crypto で ID トークンの署名（RS256）を検証する。

export const OIDC_CALLBACK_PATH = "/api/auth/oidc/callback";
export const OIDC_FLOW_COOKIE = "oidc_flow";
/** BoX3 でのログインにかけてよい時間 */
export const OIDC_FLOW_SECONDS = 600;

export function redirectUri(): string {
  return `${APP_BASE_URL}${OIDC_CALLBACK_PATH}`;
}

type Discovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
};

type Jwk = JsonWebKey & { kid?: string; kty?: string; use?: string; alg?: string };

const g = globalThis as typeof globalThis & {
  __oidcDiscovery?: { value: Discovery; at: number };
  __oidcJwks?: { keys: Jwk[]; at: number };
};
const CACHE_MS = 10 * 60_000;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  // 転送には従わない（ログイン画面などへ転送されて HTML を JSON として読むのを防ぐ）
  const res = await fetch(url, { ...init, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new OidcError("provider_error", `${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export class OidcError extends Error {
  constructor(
    public code: "provider_error" | "invalid_token" | "state_mismatch",
    message: string,
  ) {
    super(message);
  }
}

async function discovery(): Promise<Discovery> {
  const c = g.__oidcDiscovery;
  if (c && Date.now() - c.at < CACHE_MS) return c.value;
  const d = await fetchJson<Discovery>(OIDC_DISCOVERY_URL);
  if (d.issuer.replace(/\/+$/, "") !== OIDC_ISSUER) {
    throw new OidcError("provider_error", "discovery の issuer が OIDC_ISSUER と一致しません");
  }
  g.__oidcDiscovery = { value: d, at: Date.now() };
  return d;
}

async function jwks(force = false): Promise<Jwk[]> {
  const c = g.__oidcJwks;
  if (!force && c && Date.now() - c.at < CACHE_MS) return c.keys;
  const { keys } = await fetchJson<{ keys: Jwk[] }>((await discovery()).jwks_uri);
  g.__oidcJwks = { keys, at: Date.now() };
  return keys;
}

const b64url = (buf: Buffer) => buf.toString("base64url");
const sha256 = (s: string) => createHash("sha256").update(s).digest();

/** ログイン開始。BoX3 への転送先と、戻ってきたときに照合する値（Cookie に保存する）を返す */
export async function beginLogin(): Promise<{ url: string; flow: string }> {
  const d = await discovery();
  const state = b64url(randomBytes(32));
  const nonce = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(32));
  const url = new URL(d.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: OIDC_CLIENT_ID,
    redirect_uri: redirectUri(),
    scope: "openid profile email",
    state,
    nonce,
    code_challenge: b64url(sha256(verifier)),
    code_challenge_method: "S256",
  }).toString();
  return { url: url.toString(), flow: JSON.stringify({ state, nonce, verifier }) };
}

export type OidcIdentity = { sub: string; email: string | null; emailVerified: boolean; name: string | null };

/** BoX3 から戻ってきたときの処理。認可コードを ID トークンに換え、検証して本人の情報を返す */
export async function finishLogin(params: URLSearchParams, flowCookie: string | undefined): Promise<OidcIdentity> {
  let flow: { state?: unknown; nonce?: unknown; verifier?: unknown };
  try {
    flow = JSON.parse(flowCookie ?? "") as typeof flow;
  } catch {
    throw new OidcError("state_mismatch", "ログインの開始情報がありません");
  }
  const state = params.get("state");
  const code = params.get("code");
  if (typeof flow.state !== "string" || typeof flow.nonce !== "string" || typeof flow.verifier !== "string" || !state || state !== flow.state) {
    throw new OidcError("state_mismatch", "state が一致しません");
  }
  if (!code) throw new OidcError("provider_error", "認可コードがありません");

  const d = await discovery();
  const token = await fetchJson<{ id_token?: string }>(d.token_endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${encodeURIComponent(OIDC_CLIENT_ID)}:${encodeURIComponent(OIDC_CLIENT_SECRET)}`).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      code_verifier: flow.verifier,
    }),
  });
  if (!token.id_token) throw new OidcError("invalid_token", "ID トークンがありません");
  const claims = await verifyIdToken(token.id_token, flow.nonce);
  return {
    sub: claims.sub,
    email: typeof claims.email === "string" ? claims.email.trim().toLowerCase() : null,
    emailVerified: claims.email_verified === true,
    name: typeof claims.name === "string" ? claims.name : null,
  };
}

type IdTokenClaims = {
  iss?: unknown;
  sub: string;
  aud?: unknown;
  azp?: unknown;
  exp?: unknown;
  iat?: unknown;
  nonce?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
};

async function verifyIdToken(idToken: string, nonce: string): Promise<IdTokenClaims> {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new OidcError("invalid_token", "ID トークンの形式が違います");
  const [h, p, s] = parts;
  let header: { alg?: string; kid?: string };
  let claims: IdTokenClaims;
  try {
    header = JSON.parse(Buffer.from(h, "base64url").toString("utf8")) as typeof header;
    claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as IdTokenClaims;
  } catch {
    throw new OidcError("invalid_token", "ID トークンを読み取れません");
  }
  if (header.alg !== "RS256") throw new OidcError("invalid_token", `署名方式 ${header.alg} は受け付けません`);

  const pick = (keys: Jwk[]) => keys.find((k) => k.kty === "RSA" && (!header.kid || k.kid === header.kid) && (!k.use || k.use === "sig"));
  // 鍵の入れ替えに備え、見つからなければ取り直す
  const jwk = pick(await jwks()) ?? pick(await jwks(true));
  if (!jwk) throw new OidcError("invalid_token", "署名の鍵が見つかりません");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  if (!verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"))) {
    throw new OidcError("invalid_token", "署名が正しくありません");
  }

  const now = Math.floor(Date.now() / 1000);
  const skew = 60;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (typeof claims.iss !== "string" || claims.iss.replace(/\/+$/, "") !== OIDC_ISSUER) throw new OidcError("invalid_token", "発行者が違います");
  if (!aud.includes(OIDC_CLIENT_ID)) throw new OidcError("invalid_token", "宛先が違います");
  if (aud.length > 1 && claims.azp !== OIDC_CLIENT_ID) throw new OidcError("invalid_token", "azp が違います");
  if (typeof claims.exp !== "number" || claims.exp + skew < now) throw new OidcError("invalid_token", "有効期限が切れています");
  if (typeof claims.iat === "number" && claims.iat - skew > now) throw new OidcError("invalid_token", "発行時刻が未来です");
  if (claims.nonce !== nonce) throw new OidcError("invalid_token", "nonce が一致しません");
  if (typeof claims.sub !== "string" || !claims.sub) throw new OidcError("invalid_token", "sub がありません");
  return claims;
}
