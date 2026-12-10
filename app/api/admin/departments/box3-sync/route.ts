import { requireApiUser } from "@/lib/auth/session";
import { applySync, Box3Error, buildSyncPlan, fetchBox3Sections } from "@/lib/box3/departments";

const noStore = { "cache-control": "no-store" };

// BoX3 から部の一覧を取得し、反映する内容（追加・変更・BoX3 にない）を返す。まだ何も書き込まない
export async function GET(request: Request) {
  const auth = await requireApiUser(request, { mutating: false, roles: ["admin"] });
  if (auth.error) return auth.error;
  try {
    const { organizationName, sections } = await fetchBox3Sections();
    return Response.json(buildSyncPlan(organizationName, sections), { headers: noStore });
  } catch (e) {
    if (e instanceof Box3Error) return Response.json({ error: e.message }, { status: 502, headers: noStore });
    throw e;
  }
}

// 確認した内容を反映する
export async function POST(request: Request) {
  const auth = await requireApiUser(request, { mutating: true, roles: ["admin"] });
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => ({}))) as { fingerprint?: unknown; codes?: unknown; skip?: unknown };
  try {
    const r = await applySync(auth.user.id, body.fingerprint, body.codes, body.skip);
    if (!r.ok) return Response.json(r, { status: r.stale ? 409 : 400, headers: noStore });
    return Response.json(r, { headers: noStore });
  } catch (e) {
    if (e instanceof Box3Error) return Response.json({ error: e.message }, { status: 502, headers: noStore });
    throw e;
  }
}
