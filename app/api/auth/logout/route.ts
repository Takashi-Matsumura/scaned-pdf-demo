import { audit } from "@/lib/db";
import { destroySession, getCurrentUser } from "@/lib/auth/session";
import { guardRequest } from "@/lib/server/request-guard";

export async function POST(request: Request) {
  const rejected = guardRequest(request, { mutating: true });
  if (rejected) return rejected;
  const user = await getCurrentUser();
  await destroySession();
  if (user) audit("logout", user.id, null);
  return Response.json({ ok: true });
}
