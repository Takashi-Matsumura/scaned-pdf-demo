// 権限の定義。クライアントからも読み込むため、サーバ専用のモジュールを import しないこと。

export type Role = "admin" | "dept_admin" | "confirmer" | "registrant" | "viewer";

export const ROLES: Role[] = ["registrant", "confirmer", "dept_admin", "viewer", "admin"];

export const ROLE_LABEL: Record<Role, string> = {
  registrant: "登録者",
  confirmer: "確認者",
  dept_admin: "部署管理者",
  viewer: "閲覧者（全部署）",
  admin: "システム管理者",
};

export const ROLE_DESCRIPTION: Record<Role, string> = {
  registrant: "自部署の書類をチェックして登録を申請する。登録済みの文書は全部署のものを検索・閲覧できる",
  confirmer: "登録者の権限に加え、自部署の登録申請を確認して確定・差し戻しする",
  dept_admin: "確認者の権限に加え、自部署の文書の訂正・削除と、保存期限を過ぎた文書の廃棄の申請",
  viewer: "全部署の文書を検索・閲覧・索引簿出力する（税務調査への対応・監査など）。登録はできない",
  admin: "全部署のすべての操作、廃棄の承認、部署・利用者・設定の管理",
};

export type CurrentUser = {
  id: number;
  loginId: string;
  name: string;
  role: Role;
  departmentId: number | null;
  departmentName: string | null;
  departmentCode: string | null;
  mustChangePassword: boolean;
  /** このセッションのログイン方法。BoX3 でログインした人にはこのアプリのパスワード変更を見せない */
  authMethod: "password" | "oidc";
};

/** PDF をチェックして登録を申請できる */
export const UPLOAD_ROLES: Role[] = ["registrant", "confirmer", "dept_admin", "admin"];
/** 登録申請を確定・差し戻しできる */
export const CONFIRM_ROLES: Role[] = ["confirmer", "dept_admin", "admin"];
/** 全部署の文書を見られる */
export const ALL_DEPARTMENT_ROLES: Role[] = ["admin", "viewer"];

export function canUpload(user: CurrentUser): boolean {
  return UPLOAD_ROLES.includes(user.role) && (user.role === "admin" || user.departmentId !== null);
}
