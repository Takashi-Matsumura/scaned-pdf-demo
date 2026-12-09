import { ALLOWED_HOSTS } from "./config";

// リクエストの送り先と送信元を検査する。
// - Host が想定外 → DNS リバインディング対策として拒否
// - 他のサイトからの送信（Origin / Sec-Fetch-Site）→ CSRF 対策として拒否

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostnameOf(host: string): string {
  // "[::1]:3000" / "127.0.0.1:3000" / "localhost" からホスト名部分を取り出す
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  return host.split(":")[0];
}

function isAllowedHost(host: string): boolean {
  const h = host.toLowerCase();
  if (LOCAL_HOSTNAMES.has(hostnameOf(h))) return true;
  // ALLOWED_HOSTS はポートまで含めて一致、またはホスト名だけで一致
  return ALLOWED_HOSTS.includes(h) || ALLOWED_HOSTS.includes(hostnameOf(h));
}

/** 問題がなければ null、拒否する場合はエラーレスポンスを返す */
export function guardRequest(request: Request, { mutating }: { mutating: boolean }): Response | null {
  const host = request.headers.get("host") ?? "";
  if (!isAllowedHost(host)) {
    return Response.json({ error: "このホスト名ではアクセスできません" }, { status: 403 });
  }
  if (!mutating) return null;

  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return Response.json({ error: "他のサイトからの送信は受け付けません" }, { status: 403 });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    let ok = false;
    try {
      ok = new URL(origin).host.toLowerCase() === host.toLowerCase();
    } catch {
      ok = false;
    }
    if (!ok) return Response.json({ error: "他のサイトからの送信は受け付けません" }, { status: 403 });
  } else if (!site) {
    // Origin も Sec-Fetch-Site もない変更リクエストは、ブラウザ以外からの送信とみなして拒否する
    return Response.json({ error: "送信元を確認できません" }, { status: 403 });
  }
  return null;
}
