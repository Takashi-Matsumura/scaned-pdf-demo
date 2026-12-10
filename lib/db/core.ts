// データベース（SQLite）の接続とスキーマ。
// 管理者作成スクリプト（scripts/create-admin.mts）からも直接読み込むため、
// node: 以外のモジュールを import しないこと。

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

type Migration = string | { sql: string; foreignKeysOff: true };

const MIGRATIONS: Migration[] = [
  // 1: 初期スキーマ
  `
  CREATE TABLE departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'dept_admin', 'confirmer', 'registrant', 'viewer')),
    department_id INTEGER REFERENCES departments(id),
    active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'registered', 'rejected')),
    department_id INTEGER NOT NULL REFERENCES departments(id),
    doc_type TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    txn_date TEXT NOT NULL,
    counterparty TEXT NOT NULL,
    amount INTEGER,
    received_date TEXT NOT NULL,
    contract_start TEXT,
    contract_end TEXT,
    auto_renewal TEXT NOT NULL DEFAULT 'unknown',
    voucher_no TEXT NOT NULL DEFAULT '',
    confidentiality TEXT NOT NULL,
    retention_until TEXT NOT NULL,
    paper_disposition TEXT NOT NULL,
    paper_location TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    original_file_name TEXT NOT NULL,
    page_count INTEGER NOT NULL,
    min_ppi INTEGER,
    quality_verdict TEXT NOT NULL,
    quality_note TEXT NOT NULL DEFAULT '',
    late_entry INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    staging_path TEXT,
    stored_path TEXT,
    registered_by INTEGER NOT NULL REFERENCES users(id),
    registered_at TEXT NOT NULL,
    confirmed_by INTEGER REFERENCES users(id),
    confirmed_at TEXT,
    rejected_by INTEGER REFERENCES users(id),
    rejected_at TEXT,
    rejected_reason TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX documents_search ON documents(department_id, status, txn_date);
  CREATE INDEX documents_counterparty ON documents(counterparty);
  CREATE INDEX documents_amount ON documents(amount);

  CREATE TABLE document_versions (
    document_id INTEGER NOT NULL REFERENCES documents(id),
    version INTEGER NOT NULL,
    stored_path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    reason TEXT NOT NULL,
    PRIMARY KEY (document_id, version)
  );

  -- 監査ログ。各行に直前の行のハッシュを含め、書き換えや削除を検知できるようにする
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    document_id INTEGER REFERENCES documents(id),
    detail TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    hash TEXT NOT NULL
  );
  CREATE INDEX audit_document ON audit_log(document_id);

  -- 記録の書き換え・削除をアプリからはできないようにする
  CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
  CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
  CREATE TRIGGER documents_no_delete BEFORE DELETE ON documents
    BEGIN SELECT RAISE(ABORT, 'documents cannot be deleted'); END;
  CREATE TRIGGER document_versions_no_update BEFORE UPDATE ON document_versions
    BEGIN SELECT RAISE(ABORT, 'document_versions is append-only'); END;
  CREATE TRIGGER document_versions_no_delete BEFORE DELETE ON document_versions
    BEGIN SELECT RAISE(ABORT, 'document_versions is append-only'); END;
  `,
  // 2: 文書のライフサイクル（訂正・削除・廃棄）、設定、関連文書、本文の検索
  {
    foreignKeysOff: true,
    sql: `
  CREATE TABLE documents_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'registered', 'rejected', 'deleted', 'disposed')),
    department_id INTEGER NOT NULL REFERENCES departments(id),
    doc_type TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    txn_date TEXT NOT NULL,
    counterparty TEXT NOT NULL,
    amount INTEGER,
    received_date TEXT NOT NULL,
    contract_start TEXT,
    contract_end TEXT,
    auto_renewal TEXT NOT NULL DEFAULT 'unknown',
    voucher_no TEXT NOT NULL DEFAULT '',
    confidentiality TEXT NOT NULL,
    retention_until TEXT NOT NULL,
    paper_disposition TEXT NOT NULL,
    paper_location TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    original_file_name TEXT NOT NULL,
    page_count INTEGER NOT NULL,
    min_ppi INTEGER,
    quality_verdict TEXT NOT NULL,
    quality_note TEXT NOT NULL DEFAULT '',
    late_entry INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    staging_path TEXT,
    storage_root TEXT,
    stored_path TEXT,
    current_version INTEGER NOT NULL DEFAULT 0,
    registered_by INTEGER NOT NULL REFERENCES users(id),
    registered_at TEXT NOT NULL,
    confirmed_by INTEGER REFERENCES users(id),
    confirmed_at TEXT,
    rejected_by INTEGER REFERENCES users(id),
    rejected_at TEXT,
    rejected_reason TEXT,
    paper_disposed_by INTEGER REFERENCES users(id),
    paper_disposed_at TEXT,
    deleted_by INTEGER REFERENCES users(id),
    deleted_at TEXT,
    deleted_reason TEXT,
    disposal_requested_by INTEGER REFERENCES users(id),
    disposal_requested_at TEXT,
    disposal_reason TEXT,
    disposed_by INTEGER REFERENCES users(id),
    disposed_at TEXT,
    text_status TEXT NOT NULL DEFAULT 'none' CHECK (text_status IN ('none', 'queued', 'running', 'done', 'error')),
    text_pages_done INTEGER NOT NULL DEFAULT 0,
    text_error TEXT,
    updated_at TEXT NOT NULL
  );
  INSERT INTO documents_new (
    id, status, department_id, doc_type, title, txn_date, counterparty, amount, received_date, contract_start,
    contract_end, auto_renewal, voucher_no, confidentiality, retention_until, paper_disposition, paper_location, notes,
    original_file_name, page_count, min_ppi, quality_verdict, quality_note, late_entry, sha256, size_bytes, staging_path,
    stored_path, current_version, registered_by, registered_at, confirmed_by, confirmed_at, rejected_by, rejected_at,
    rejected_reason, text_status, updated_at)
  SELECT
    id, status, department_id, doc_type, title, txn_date, counterparty, amount, received_date, contract_start,
    contract_end, auto_renewal, voucher_no, confidentiality, retention_until, paper_disposition, paper_location, notes,
    original_file_name, page_count, min_ppi, quality_verdict, quality_note, late_entry, sha256, size_bytes, staging_path,
    stored_path, CASE WHEN status = 'registered' THEN 1 ELSE 0 END, registered_by, registered_at, confirmed_by,
    confirmed_at, rejected_by, rejected_at, rejected_reason,
    CASE WHEN status = 'registered' THEN 'queued' ELSE 'none' END, updated_at
  FROM documents;
  DROP TRIGGER documents_no_delete;
  DROP TABLE documents;
  ALTER TABLE documents_new RENAME TO documents;
  CREATE INDEX documents_search ON documents(department_id, status, txn_date);
  CREATE INDEX documents_counterparty ON documents(counterparty);
  CREATE INDEX documents_amount ON documents(amount);
  CREATE INDEX documents_retention ON documents(status, retention_until);
  CREATE TRIGGER documents_no_delete BEFORE DELETE ON documents
    BEGIN SELECT RAISE(ABORT, 'documents cannot be deleted'); END;

  -- 版ごとのメタデータ（訂正の前後を比べるため）
  DROP TRIGGER document_versions_no_update;
  ALTER TABLE document_versions ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE document_versions ADD COLUMN storage_root TEXT;
  CREATE TRIGGER document_versions_no_update BEFORE UPDATE ON document_versions
    BEGIN SELECT RAISE(ABORT, 'document_versions is append-only'); END;

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT NOT NULL
  );

  CREATE TABLE document_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_id INTEGER NOT NULL REFERENCES documents(id),
    to_id INTEGER NOT NULL REFERENCES documents(id),
    relation TEXT NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    removed_by INTEGER REFERENCES users(id),
    removed_at TEXT
  );
  CREATE INDEX document_links_from ON document_links(from_id);
  CREATE INDEX document_links_to ON document_links(to_id);

  -- 本文（ページごと）と、その全文検索用の索引（3文字単位で日本語の部分一致に対応）
  CREATE TABLE document_pages (
    document_id INTEGER NOT NULL REFERENCES documents(id),
    page INTEGER NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (document_id, page)
  );
  CREATE VIRTUAL TABLE page_fts USING fts5(text, document_id UNINDEXED, page UNINDEXED, tokenize = 'trigram');

  -- 意味検索用の断片とベクトル
  CREATE TABLE chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id),
    page INTEGER NOT NULL,
    text TEXT NOT NULL,
    embedding BLOB NOT NULL
  );
  CREATE INDEX chunks_document ON chunks(document_id);
  `,
  },
  // 3: BoX3（OpenID Connect）でのログイン。メールアドレスで初回照合し、以降は BoX3 の利用者 ID（sub）で結び付ける
  `
  ALTER TABLE users ADD COLUMN email TEXT;
  ALTER TABLE users ADD COLUMN oidc_sub TEXT;
  CREATE UNIQUE INDEX users_email ON users(email) WHERE email IS NOT NULL;
  CREATE UNIQUE INDEX users_oidc_sub ON users(oidc_sub) WHERE oidc_sub IS NOT NULL;
  ALTER TABLE sessions ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'password';
  `,
  // 4: BoX3 で初めてログインした未登録の人を「承認待ち」（無効）で自動作成する。承認・却下で 0 に戻す
  `
  ALTER TABLE users ADD COLUMN pending_approval INTEGER NOT NULL DEFAULT 0;
  `,
  // 5: 利用者の削除。監査ログや文書が参照しているため行は消さず、削除済みの印を付ける
  `
  ALTER TABLE users ADD COLUMN deleted_at TEXT;
  `,
  // 6: BoX3 の部（Section）との同期。box3_key は照合のための値（code があれば code、なければ「本部名/部名」）
  `
  ALTER TABLE departments ADD COLUMN box3_key TEXT;
  ALTER TABLE departments ADD COLUMN box3_parent_name TEXT;
  ALTER TABLE departments ADD COLUMN box3_missing INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE departments ADD COLUMN box3_synced_at TEXT;
  CREATE UNIQUE INDEX departments_box3_key ON departments(box3_key) WHERE box3_key IS NOT NULL;
  `,
];

export function openDatabase(dbPath: string): DatabaseSync {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

function migrate(db: DatabaseSync) {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    const m = MIGRATIONS[v];
    const sql = typeof m === "string" ? m : m.sql;
    // 表の作り直しを伴う変更は、外部キーの検査を止めて行う（トランザクションの外でしか切り替えられない）
    const fkOff = typeof m !== "string" && m.foreignKeysOff;
    if (fkOff) db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN");
    try {
      db.exec(sql);
      if (fkOff) {
        const broken = db.prepare("PRAGMA foreign_key_check").all();
        if (broken.length > 0) throw new Error(`migration ${v + 1}: foreign key check failed`);
      }
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    } finally {
      if (fkOff) db.exec("PRAGMA foreign_keys = ON");
    }
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
