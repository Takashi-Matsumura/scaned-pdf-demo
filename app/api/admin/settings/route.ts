import { requireApiUser } from "@/lib/auth/session";
import { updateSettings } from "@/lib/settings";

export async function PATCH(request: Request) {
  const auth = await requireApiUser(request, { mutating: true, roles: ["admin"] });
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const errors = await updateSettings(auth.user.id, body);
  if (Object.keys(errors).length > 0) return Response.json({ error: "入力内容を確認してください", fields: errors }, { status: 400 });
  return Response.json({ ok: true });
}
