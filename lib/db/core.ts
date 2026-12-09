// データベース（SQLite）の接続とスキーマ。
// 管理者作成スクリプト（scripts/create-admin.mts）からも直接読み込むため、
// node: 以外のモジュールを import しないこと。

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS: string[] = [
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
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
