import { requireApiUser } from "@/lib/auth/session";
import { createDepartment } from "@/lib/auth/admin";

export async function POST(request: Request) {
  const auth = await requireApiUser(request, { mutating: true, roles: ["admin"] });
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => ({}))) as { code?: unknown; name?: unknown };
  const error = createDepartment(auth.user.id, body.code, body.name);
  return error ? Response.json({ error }, { status: 400 }) : Response.json({ ok: true }, { status: 201 });
}
