import { cookies } from "next/headers";
import { beginLogin, OIDC_CALLBACK_PATH, OIDC_FLOW_COOKIE, OIDC_FLOW_SECONDS } from "@/lib/auth/oidc";
import { APP_BASE_URL, COOKIE_SECURE, OIDC_ENABLED } from "@/lib/server/config";
import { guardRequest } from "@/lib/server/request-guard";

// Response.redirect はヘッダを変更できず、cookies() で設定した Cookie を載せられないため自前で組み立てる
const seeOther = (location: string) => new Response(null, { status: 303, headers: { location } });

// 「BoX3 でログイン」：照合用の値を Cookie に入れて BoX3 のログイン画面へ転送する
export async function GET(request: Request) {
  const rejected = guardRequest(request, { mutating: false });
  if (rejected) return rejected;
  if (!OIDC_ENABLED) return seeOther(`${APP_BASE_URL}/login?oidc=disabled`);
  try {
    const { url, flow } = await beginLogin();
    (await cookies()).set(OIDC_FLOW_COOKIE, flow, {
      httpOnly: true,
      secure: COOKIE_SECURE,
      // BoX3 からの戻り（別サイトからのトップレベルの GET）でも送られるよう lax にする
      sameSite: "lax",
      path: OIDC_CALLBACK_PATH,
      maxAge: OIDC_FLOW_SECONDS,
    });
    return seeOther(url);
  } catch (e) {
    console.error("[oidc] start failed:", e instanceof Error ? e.message : e);
    return seeOther(`${APP_BASE_URL}/login?oidc=provider_error`);
  }
}
