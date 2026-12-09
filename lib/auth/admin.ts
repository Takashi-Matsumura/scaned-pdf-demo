import "server-only";
import { audit, db, nowIso } from "@/lib/db";
import { generatePassword, hashPassword } from "./password";
import { destroyUserSessions } from "./session";
import { ROLES, type Role } from "./roles";

export type UserListRow = {
  id: number;
  login_id: string;
  name: string;
  role: Role;
  department_id: number | null;
  department_name: string | null;
  active: number;
  must_change_password: number;
  created_at: string;
  email: string | null;
  oidc_linked: number;
};

export function listUsers(): UserListRow[] {
  return db()
    .prepare(
      `SELECT u.id, u.login_id, u.name, u.role, u.department_id, d.name AS department_name, u.active,
              u.must_change_password, u.created_at,
              u.email, u.oidc_sub IS NOT NULL AS oidc_linked
         FROM users u LEFT JOIN departments d ON d.id = u.department_id
        ORDER BY u.active DESC, d.code, u.login_id`,
    )
    .all() as UserListRow[];
}

const LOGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,49}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** BoX3 でのログインの照合に使うメールアドレス。空なら null、形式が違えばエラー文 */
function parseEmail(raw: unknown): { email: string | null } | { error: string } {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!email) return { email: null };
  if (email.length > 254 || !EMAIL_RE.test(email)) return { error: "メールアドレスの形式が違います" };
  return { email };
}

function emailTaken(email: string | null, exceptUserId: number | null): boolean {
  if (email === null) return false;
  return Boolean(db().prepare("SELECT 1 FROM users WHERE email = ? AND id IS NOT ?").get(email, exceptUserId));
}

const DEPT_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;

export type UserInput = { role: Role; departmentId: number | null };

/** 役割と部門の組み合わせを確かめる（システム管理者と閲覧者以外は部門が必須） */
export function validateRoleDepartment(input: { role?: unknown; departmentId?: unknown }): UserInput | string {
  const role = input.role as Role;
  if (!ROLES.includes(role)) return "役割を選んでください";
  const raw = input.departmentId;
  const departmentId = raw === null || raw === undefined || raw === "" ? null : Number(raw);
  if (departmentId !== null) {
    if (!Number.isInteger(departmentId) || !db().prepare("SELECT 1 FROM departments WHERE id = ?").get(departmentId)) {
      return "部門が見つかりません";
    }
  } else if (role !== "admin" && role !== "viewer") {
    return "この役割には部門が必要です";
  }
  return { role, departmentId };
}

export function createDepartment(actorId: number, codeRaw: unknown, nameRaw: unknown): string | null {
  const code = typeof codeRaw === "string" ? codeRaw.trim().toUpperCase() : "";
  const name = typeof nameRaw === "string" ? nameRaw.trim().slice(0, 50) : "";
  if (!DEPT_CODE_RE.test(code)) return "部門コードは英大文字・数字・「-」「_」の 20 文字以内にしてください（保存先のフォルダ名になります）";
  if (!name) return "部門名を入力してください";
  if (db().prepare("SELECT 1 FROM departments WHERE code = ?").get(code)) return "その部門コードはすでに使われています";
  const r = db().prepare("INSERT INTO departments (code, name, created_at) VALUES (?, ?, ?)").run(code, name, nowIso());
  audit("department_created", actorId, null, { departmentId: Number(r.lastInsertRowid), code, name });
  return null;
}

export async function createUser(
  actorId: number,
  input: { loginId?: unknown; name?: unknown; email?: unknown; role?: unknown; departmentId?: unknown },
): Promise<{ password: string } | { error: string }> {
  const loginId = typeof input.loginId === "string" ? input.loginId.trim().toLowerCase() : "";
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 50) : "";
  if (!LOGIN_ID_RE.test(loginId)) return { error: "ログイン ID は英小文字・数字・「.」「_」「-」の 2〜50 文字にしてください" };
  if (!name) return { error: "氏名を入力してください" };
  const em = parseEmail(input.email);
  if ("error" in em) return em;
  if (emailTaken(em.email, null)) return { error: "そのメールアドレスはほかの利用者に登録されています" };
  const rd = validateRoleDepartment(input);
  if (typeof rd === "string") return { error: rd };
  if (db().prepare("SELECT 1 FROM users WHERE login_id = ?").get(loginId)) return { error: "そのログイン ID はすでに使われています" };
  const password = generatePassword();
  const now = nowIso();
  const r = db()
    .prepare(
      "INSERT INTO users (login_id, name, email, password_hash, role, department_id, active, must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)",
    )
    .run(loginId, name, em.email, await hashPassword(password), rd.role, rd.departmentId, now, now);
  audit("user_created", actorId, null, { userId: Number(r.lastInsertRowid), loginId, email: em.email, role: rd.role, departmentId: rd.departmentId });
  return { password };
}

export function updateUser(
  actorId: number,
  userId: number,
  input: { role?: unknown; departmentId?: unknown; active?: unknown; email?: unknown },
): string | null {
  const before = db().prepare("SELECT role, department_id, active, email, oidc_sub FROM users WHERE id = ?").get(userId) as
    | { role: Role; department_id: number | null; active: number; email: string | null; oidc_sub: string | null }
    | undefined;
  if (!before) return "利用者が見つかりません";
  // email を送らなければ変えない
  const em = input.email === undefined ? { email: before.email } : parseEmail(input.email);
  if ("error" in em) return em.error;
  if (emailTaken(em.email, userId)) return "そのメールアドレスはほかの利用者に登録されています";
  // メールアドレスを変えたら BoX3 との結び付けを外す（次の BoX3 ログインで新しいアドレスで照合し直す）
  const emailChanged = em.email !== before.email;
  const rd = validateRoleDepartment(input);
  if (typeof rd === "string") return rd;
  const active = input.active === false ? 0 : 1;
  if (userId === actorId && (active === 0 || rd.role !== "admin")) return "自分自身の管理者権限は外せません";
  db()
    .prepare(
      "UPDATE users SET role = ?, department_id = ?, active = ?, email = ?, oidc_sub = CASE WHEN ? THEN NULL ELSE oidc_sub END, updated_at = ? WHERE id = ?",
    )
    .run(rd.role, rd.departmentId, active, em.email, emailChanged ? 1 : 0, nowIso(), userId);
  if (active === 0 || rd.role !== before.role || rd.departmentId !== before.department_id || (emailChanged && before.oidc_sub)) {
    destroyUserSessions(userId);
  }
  audit("user_updated", actorId, null, {
    userId,
    before: { role: before.role, departmentId: before.department_id, active: before.active === 1, email: before.email, oidcLinked: before.oidc_sub !== null },
    after: { role: rd.role, departmentId: rd.departmentId, active: active === 1, email: em.email, oidcLinked: before.oidc_sub !== null && !emailChanged },
  });
  return null;
}

export async function resetPassword(actorId: number, userId: number): Promise<{ password: string } | { error: string }> {
  if (!db().prepare("SELECT 1 FROM users WHERE id = ?").get(userId)) return { error: "利用者が見つかりません" };
  const password = generatePassword();
  db()
    .prepare("UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?")
    .run(await hashPassword(password), nowIso(), userId);
  destroyUserSessions(userId);
  audit("password_reset", actorId, null, { userId });
  return { password };
}
