import "server-only";
import { audit, db, nowIso } from "@/lib/db";
import { randomBytes } from "node:crypto";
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
  pending_approval: number;
};

export function listUsers(): UserListRow[] {
  return db()
    .prepare(
      `SELECT u.id, u.login_id, u.name, u.role, u.department_id, d.name AS department_name, u.active,
              u.must_change_password, u.created_at,
              u.email, u.oidc_sub IS NOT NULL AS oidc_linked, u.pending_approval
         FROM users u LEFT JOIN departments d ON d.id = u.department_id
        WHERE u.deleted_at IS NULL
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

/** 部署コード。確定した PDF の保存先のフォルダ名になる */
export const DEPT_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;

export type UserInput = { role: Role; departmentId: number | null };

/**
 * 役割と部署の組み合わせを確かめる（システム管理者と閲覧者以外は部署が必須）。
 * BoX3 にない部署は新しく選べない（currentDepartmentId と同じ＝いまの部署のままなら可）
 */
export function validateRoleDepartment(
  input: { role?: unknown; departmentId?: unknown },
  currentDepartmentId: number | null = null,
): UserInput | string {
  const role = input.role as Role;
  if (!ROLES.includes(role)) return "役割を選んでください";
  const raw = input.departmentId;
  const departmentId = raw === null || raw === undefined || raw === "" ? null : Number(raw);
  if (departmentId !== null) {
    const dept = Number.isInteger(departmentId)
      ? (db().prepare("SELECT name, box3_missing FROM departments WHERE id = ?").get(departmentId) as { name: string; box3_missing: number } | undefined)
      : undefined;
    if (!dept) return "部署が見つかりません";
    if (dept.box3_missing === 1 && departmentId !== currentDepartmentId) return `部署「${dept.name}」は BoX3 にないため、新しく選べません`;
  } else if (role !== "admin" && role !== "viewer") {
    return "この役割には部署が必要です";
  }
  return { role, departmentId };
}

export function createDepartment(actorId: number, codeRaw: unknown, nameRaw: unknown): string | null {
  const code = typeof codeRaw === "string" ? codeRaw.trim().toUpperCase() : "";
  const name = typeof nameRaw === "string" ? nameRaw.trim().slice(0, 50) : "";
  if (!DEPT_CODE_RE.test(code)) return "部署コードは英大文字・数字・「-」「_」の 20 文字以内にしてください（保存先のフォルダ名になります）";
  if (!name) return "部署名を入力してください";
  if (db().prepare("SELECT 1 FROM departments WHERE code = ?").get(code)) return "その部署コードはすでに使われています";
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
  const before = db().prepare("SELECT role, department_id, active, email, oidc_sub, pending_approval FROM users WHERE id = ? AND deleted_at IS NULL").get(userId) as
    | { role: Role; department_id: number | null; active: number; email: string | null; oidc_sub: string | null; pending_approval: number }
    | undefined;
  if (!before) return "利用者が見つかりません";
  // email を送らなければ変えない
  const em = input.email === undefined ? { email: before.email } : parseEmail(input.email);
  if ("error" in em) return em.error;
  if (emailTaken(em.email, userId)) return "そのメールアドレスはほかの利用者に登録されています";
  // メールアドレスを変えたら BoX3 との結び付けを外す（次の BoX3 ログインで新しいアドレスで照合し直す）
  const emailChanged = em.email !== before.email;
  const rd = validateRoleDepartment(input, before.department_id);
  if (typeof rd === "string") return rd;
  const active = input.active === false ? 0 : 1;
  if (userId === actorId && (active === 0 || rd.role !== "admin")) return "自分自身の管理者権限は外せません";
  db()
    .prepare(
      // 有効にしたら承認待ちは終わり（承認）
      `UPDATE users SET role = ?, department_id = ?, active = ?, email = ?, oidc_sub = CASE WHEN ? THEN NULL ELSE oidc_sub END,
              pending_approval = CASE WHEN ? = 1 THEN 0 ELSE pending_approval END, updated_at = ? WHERE id = ?`,
    )
    .run(rd.role, rd.departmentId, active, em.email, emailChanged ? 1 : 0, active, nowIso(), userId);
  if (before.pending_approval === 1 && active === 1) {
    audit("user_approved", actorId, null, { userId, role: rd.role, departmentId: rd.departmentId });
  }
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
  if (!db().prepare("SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL").get(userId)) return { error: "利用者が見つかりません" };
  const password = generatePassword();
  db()
    .prepare("UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?")
    .run(await hashPassword(password), nowIso(), userId);
  destroyUserSessions(userId);
  audit("password_reset", actorId, null, { userId });
  return { password };
}

/** 承認待ちの利用者を却下する。無効のまま残し、BoX3 との結び付けも残す（次の BoX3 ログインで作り直さないため） */
export function rejectPendingUser(actorId: number, userId: number): string | null {
  const r = db()
    .prepare("UPDATE users SET pending_approval = 0, active = 0, updated_at = ? WHERE id = ? AND pending_approval = 1")
    .run(nowIso(), userId);
  if (Number(r.changes) !== 1) return "承認待ちの利用者が見つかりません";
  destroyUserSessions(userId);
  audit("user_rejected", actorId, null, { userId });
  return null;
}

/** メールアドレスなどから、使われていないログイン ID を作る */
function uniqueLoginId(email: string | null, sub: string): string {
  let base = (email?.split("@")[0] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 40);
  if (base.length < 2) base = `box3-${Buffer.from(sub).toString("hex").slice(0, 8)}`;
  const taken = db().prepare("SELECT 1 FROM users WHERE login_id = ?");
  if (!taken.get(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const id = `${base}-${i}`;
    if (!taken.get(id)) return id;
  }
  return `${base}-${randomBytes(4).toString("hex")}`;
}

/**
 * BoX3 で本人確認できたが、このアプリに登録されていない人を「承認待ち」（無効）で作る。
 * 役割と部署はシステム管理者が承認するときに決める。パスワードは誰も知らない値にする（BoX3 でだけログインする）。
 * 作成した（またはすでにあった）利用者の id を返す
 */
export async function createPendingOidcUser(identity: {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}): Promise<number> {
  // 確認済みで、ほかの利用者が使っていないメールアドレスだけを登録する
  const email = identity.email && identity.emailVerified && !emailTaken(identity.email, null) ? identity.email : null;
  const loginId = uniqueLoginId(identity.email, identity.sub);
  const name = (identity.name?.trim() || identity.email || loginId).slice(0, 50);
  const passwordHash = await hashPassword(randomBytes(32).toString("base64url"));
  const now = nowIso();
  try {
    const r = db()
      .prepare(
        `INSERT INTO users (login_id, name, email, oidc_sub, password_hash, role, department_id, active, must_change_password, pending_approval, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'registrant', NULL, 0, 0, 1, ?, ?)`,
      )
      .run(loginId, name, email, identity.sub, passwordHash, now, now);
    const id = Number(r.lastInsertRowid);
    audit("user_auto_created", null, null, { userId: id, loginId, email: identity.email, emailVerified: identity.emailVerified });
    return id;
  } catch (e) {
    // 同じ人が同時にログインして先に作られた場合は、そちらを使う
    const existing = db().prepare("SELECT id FROM users WHERE oidc_sub = ?").get(identity.sub) as { id: number } | undefined;
    if (existing) return existing.id;
    throw e;
  }
}

/**
 * 利用者を削除する。監査ログ・文書などが参照しているため行は残し、削除済みの印を付ける。
 * ログイン ID・メールアドレス・BoX3 との結び付けは外して再利用できるようにし、ログインできない状態にする。
 * 氏名は残す（監査ログや文書の「誰が」を読めるように）
 */
export async function deleteUser(actorId: number, userId: number): Promise<string | null> {
  if (userId === actorId) return "自分自身は削除できません";
  const before = db().prepare("SELECT login_id, email, oidc_sub FROM users WHERE id = ? AND deleted_at IS NULL").get(userId) as
    | { login_id: string; email: string | null; oidc_sub: string | null }
    | undefined;
  if (!before) return "利用者が見つかりません";
  const passwordHash = await hashPassword(randomBytes(32).toString("base64url"));
  const now = nowIso();
  db()
    .prepare(
      // ログイン ID には「#」を付ける（通常のログイン ID には使えない文字なので、ほかの ID と重ならない）
      `UPDATE users SET deleted_at = ?, active = 0, pending_approval = 0, email = NULL, oidc_sub = NULL,
              login_id = login_id || '#deleted-' || id, password_hash = ?, must_change_password = 0, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL`,
    )
    .run(now, passwordHash, now, userId);
  destroyUserSessions(userId);
  audit("user_deleted", actorId, null, { userId, loginId: before.login_id, email: before.email, oidcLinked: before.oidc_sub !== null });
  return null;
}
