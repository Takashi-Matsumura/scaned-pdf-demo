// 最初のシステム管理者を作る。初期パスワードは画面に一度だけ表示する（初回ログイン時に変更を求める）。
// 使い方: npm run admin:create -- <ログインID> <氏名>

import path from "node:path";
import { nowIso, openDatabase } from "../lib/db/core.ts";
import { generatePassword, hashPassword } from "../lib/auth/password.ts";

const [loginIdRaw, name] = process.argv.slice(2);
const loginId = (loginIdRaw ?? "").trim().toLowerCase();
if (!/^[a-z0-9][a-z0-9._-]{1,49}$/.test(loginId) || !name) {
  console.error("使い方: npm run admin:create -- <ログインID（英小文字・数字）> <氏名>");
  process.exit(1);
}

const dataRoot = path.resolve(process.env.DATA_ROOT ?? path.join(process.cwd(), "data"));
const db = openDatabase(path.join(dataRoot, "app.db"));
if (db.prepare("SELECT 1 FROM users WHERE login_id = ?").get(loginId)) {
  console.error(`ログイン ID「${loginId}」はすでにあります`);
  process.exit(1);
}
const password = generatePassword();
const now = nowIso();
db.prepare(
  "INSERT INTO users (login_id, name, password_hash, role, department_id, active, must_change_password, created_at, updated_at) VALUES (?, ?, ?, 'admin', NULL, 1, 1, ?, ?)",
).run(loginId, name, await hashPassword(password), now, now);
console.log(`システム管理者「${loginId}」を作成しました。`);
console.log(`初期パスワード: ${password}`);
console.log("初回ログイン時にパスワードの変更を求められます。");
