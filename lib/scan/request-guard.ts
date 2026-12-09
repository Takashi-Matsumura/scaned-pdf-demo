// ローカル専用アプリへのリクエストを検査する。
// - Host がローカル以外 → DNS リバインディング対策として拒否
// - 他のサイトからの送信（Origin / Sec-Fetch-Site）→ CSRF 対策として拒否

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostnameOf(host: string): string {
  // "[::1]:3000" / "127.0.0.1:3000" / "localhost" からホスト名部分を取り出す
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  return host.split(":")[0];
}

/** 問題がなければ null、拒否する場合はエラーレスポンスを返す */
export function rejectNonLocal(request: Request, { mutating }: { mutating: boolean }): Response | null {
  const host = request.headers.get("host") ?? "";
  if (!LOCAL_HOSTNAMES.has(hostnameOf(host).toLowerCase())) {
    return Response.json({ error: "このアプリはローカルからのアクセスのみ受け付けます" }, { status: 403 });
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
      const u = new URL(origin);
      ok = u.host.toLowerCase() === host.toLowerCase() && LOCAL_HOSTNAMES.has(hostnameOf(u.host).toLowerCase());
    } catch {
      ok = false;
    }
    if (!ok) return Response.json({ error: "他のサイトからの送信は受け付けません" }, { status: 403 });
  }
  return null;
}
