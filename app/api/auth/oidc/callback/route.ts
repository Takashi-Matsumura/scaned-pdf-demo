import { cookies } from "next/headers";
import { audit, db, nowIso } from "@/lib/db";
import { finishLogin, OIDC_CALLBACK_PATH, OIDC_FLOW_COOKIE, OidcError } from "@/lib/auth/oidc";
import { createSession } from "@/lib/auth/session";
import { createPendingOidcUser } from "@/lib/auth/admin";
import { APP_BASE_URL, OIDC_ENABLED } from "@/lib/server/config";
import { guardRequest } from "@/lib/server/request-guard";

// Response.redirect はヘッダを変更できず、cookies() で設定した Cookie を載せられないため自前で組み立てる
const seeOther = (location: string) => new Response(null, { status: 303, headers: { location } });

type LinkedUser = { id: number; active: number; oidc_sub: string | null; pending_approval: number };

const toLogin = (reason: string) => seeOther(`${APP_BASE_URL}/login?oidc=${reason}`);

// BoX3 からの戻り先。本人を確かめ、このアプリの利用者に結び付けてログインさせる。
// 登録されていない人は「承認待ち」（無効）で自動作成し、システム管理者が役割と部署を決めて承認するまではログインさせない。
export async function GET(request: Request) {
  const rejected = guardRequest(request, { mutating: false });
  if (rejected) return rejected;
  if (!OIDC_ENABLED) return toLogin("disabled");

  const jar = await cookies();
  const flow = jar.get(OIDC_FLOW_COOKIE)?.value;
  jar.delete({ name: OIDC_FLOW_COOKIE, path: OIDC_CALLBACK_PATH });

  const params = new URL(request.url).searchParams;
  // BoX3 側で同意を拒否した・ログインを中止したとき
  if (params.get("error")) return toLogin("cancelled");

  let identity;
  try {
    identity = await finishLogin(params, flow);
  } catch (e) {
    const code = e instanceof OidcError ? e.code : "provider_error";
    console.error("[oidc] callback failed:", e instanceof Error ? e.message : e);
    audit("login_oidc_failed", null, null, { reason: code });
    return toLogin(code === "state_mismatch" ? "expired" : "provider_error");
  }

  const d = db();
  // 結び付け済みならそれを使う。まだなら、確認済みのメールアドレスが一致する未連携の利用者に結び付ける
  let user = d.prepare("SELECT id, active, oidc_sub, pending_approval FROM users WHERE oidc_sub = ?").get(identity.sub) as LinkedUser | undefined;
  if (!user && identity.email && identity.emailVerified) {
    const candidate = d.prepare("SELECT id, active, oidc_sub, pending_approval FROM users WHERE email = ?").get(identity.email) as LinkedUser | undefined;
    if (candidate && candidate.oidc_sub === null) {
      // 無効な利用者は結び付けない（下で拒否する）
      if (candidate.active !== 1) {
        user = candidate;
      } else {
        const r = d
          .prepare("UPDATE users SET oidc_sub = ?, updated_at = ? WHERE id = ? AND oidc_sub IS NULL AND active = 1")
          .run(identity.sub, nowIso(), candidate.id);
        // 同時に別の BoX3 アカウントが結び付けた・無効にされたときは結び付けられていないので、ログインさせない
        if (Number(r.changes) === 1) {
          audit("oidc_linked", candidate.id, null, { email: identity.email });
          user = { ...candidate, oidc_sub: identity.sub };
        }
      }
    }
  }
  if (!user) {
    // 未登録：承認待ちで作る（作った時点ではログインさせない）
    await createPendingOidcUser(identity);
    return toLogin("pending");
  }
  if (user.active !== 1) {
    if (user.pending_approval === 1) return toLogin("pending");
    audit("login_oidc_failed", user.id, null, { reason: "inactive" });
    return toLogin("not_registered");
  }
  await createSession(user.id, "oidc");
  audit("login", user.id, null, { method: "oidc" });
  return seeOther(`${APP_BASE_URL}/`);
}
