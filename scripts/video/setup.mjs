// 撮影用のデモ環境を準備する（demo-env.sh up から呼ぶ）：管理者のパスワード変更、架空の部署、デモ用アカウントの作成と初期パスワードの変更
const B = process.env.DEMO_BASE_URL ?? "http://127.0.0.1:8021";
const H = { "content-type": "application/json", origin: B, "sec-fetch-site": "same-origin" };
async function login(id, pw) {
  const r = await fetch(`${B}/api/auth/login`, { method: "POST", headers: H, body: JSON.stringify({ loginId: id, password: pw }) });
  if (!r.ok) throw new Error(`login ${id}: ${r.status} ${await r.text()}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
async function call(cookie, method, path, body) {
  const r = await fetch(`${B}${path}`, { method, headers: { ...H, cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(j)}`);
  return { j, cookie: r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") || cookie };
}
const DEMO_PW = process.env.DEMO_PW;
let admin = await login("demo-admin", process.env.ADMIN_PW);
admin = (await call(admin, "POST", "/api/account/password", { current: process.env.ADMIN_PW, next: DEMO_PW })).cookie;
// 部署は DEMO_DEPT_CODE・DEMO_DEPT_NAME で変えられる（経理部向けの動画では ACCT・経理部）
const DEPT_CODE = process.env.DEMO_DEPT_CODE || "SOUMU";
const DEPT_NAME = process.env.DEMO_DEPT_NAME || "総務部";
await call(admin, "POST", "/api/admin/departments", { code: DEPT_CODE, name: DEPT_NAME });
const dept = 1;
// 閲覧者（全部署）は部署を持たない
for (const [loginId, name, role, departmentId] of [
  ["yamada", "山田 花子", "registrant", dept],
  ["suzuki", "鈴木 一郎", "confirmer", dept],
  ["sato", "佐藤 美咲", "dept_admin", dept],
  ["takahashi", "高橋 健", "viewer", null],
]) {
  const { j } = await call(admin, "POST", "/api/admin/users", { loginId, name, email: "", role, departmentId });
  const c = await login(loginId, j.password);
  await call(c, "POST", "/api/account/password", { current: j.password, next: DEMO_PW });
}
console.log(`demo users ready: yamada (登録者), suzuki (確認者), sato (部署管理者), takahashi (閲覧者), department ${DEPT_NAME}`);
