import "server-only";
import { requireApiUser } from "@/lib/auth/session";
import type { CurrentUser, Role } from "@/lib/auth/roles";
import { UserError } from "@/lib/docs/repository";

/**
 * 文書に対する変更操作の共通処理。
 * 送信元とログインの確認、ID と本文（JSON）の読み取り、エラーの変換をまとめて行う。
 */
export async function documentAction(
  request: Request,
  idParam: string,
  run: (user: CurrentUser, id: number, body: Record<string, unknown>) => unknown | Promise<unknown>,
  { roles }: { roles?: Role[] } = {},
): Promise<Response> {
  const auth = await requireApiUser(request, { mutating: true, roles });
  if (auth.error) return auth.error;
  const id = Number(idParam);
  if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
  let body: Record<string, unknown> = {};
  if (request.headers.get("content-type")?.includes("application/json")) {
    try {
      body = ((await request.json()) ?? {}) as Record<string, unknown>;
    } catch {
      return Response.json({ error: "入力を読み取れませんでした" }, { status: 400 });
    }
  }
  try {
    await run(auth.user, id, body);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: e.status });
    if (e instanceof FieldError) return Response.json({ error: e.message, fields: e.fields }, { status: 400 });
    console.error(e);
    return Response.json({ error: "処理に失敗しました" }, { status: 500 });
  }
}

export class FieldError extends Error {
  constructor(readonly fields: Record<string, string | undefined>) {
    super("入力内容を確認してください");
  }
}

export function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
