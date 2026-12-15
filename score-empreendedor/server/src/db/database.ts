// SQLite access (port of backend/db/database.py). Same schema, byte for byte, so a
// score_empreendedor.db written by the Python backend opens here and the other way round.

import Database from "better-sqlite3";

export type Db = Database.Database;

// One row per CredSalvador request. Named `requests` rather than reusing the old `submissions`
// table, whose score columns were NOT NULL: CREATE TABLE IF NOT EXISTS would keep that table in an
// existing database file and every insert would fail.
//
// uploads: one row per attached file. `draft_id` ties files to a form being filled (they are
//   uploaded before the request exists); `request_id` is set on submit. `parse_json` keeps what was
//   read from a statement at upload time, so the analysis never needs the file's password again.
// analyses: the latest automatic analysis of a request (CNPJ, statement, score).
// factor_overrides / transaction_overrides: the analyst's corrections, kept apart from the
//   automatic values (append-only; the latest per factor/line wins).
// llm_cache: labels the local LLM already gave a statement description.
// social_cache: public Instagram / Google Maps data fetched through Apify (backend/social.py).
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    answers_json TEXT NOT NULL,
    outcome_12mo_status TEXT,
    outcome_24mo_status TEXT,
    outcome_recorded_at TEXT
);

CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY,
    draft_id TEXT NOT NULL,
    request_id TEXT REFERENCES requests(id),
    field_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    parse_json TEXT
);
CREATE INDEX IF NOT EXISTS uploads_draft ON uploads(draft_id);
CREATE INDEX IF NOT EXISTS uploads_request ON uploads(request_id);

CREATE TABLE IF NOT EXISTS cnpj_cache (
    cnpj TEXT PRIMARY KEY,
    fetched_at TEXT NOT NULL,
    data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS analyses (
    request_id TEXT PRIMARY KEY REFERENCES requests(id),
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    config_version TEXT,
    llm_model TEXT,
    result_json TEXT,
    error TEXT
);

CREATE TABLE IF NOT EXISTS factor_overrides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL REFERENCES requests(id),
    factor TEXT NOT NULL,
    score REAL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transaction_overrides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL REFERENCES requests(id),
    tx_id TEXT NOT NULL,
    category TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS social_cache (
    key TEXT PRIMARY KEY,
    fetched_at TEXT NOT NULL,
    data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_cache (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);
`;

export function getConnection(dbPath: string): Db {
  const db = new Database(dbPath, { timeout: 30_000 });
  db.pragma("foreign_keys = ON");
  return db;
}

function addColumnIfMissing(db: Db, table: string, column: string, decl: string): void {
  const columns = new Set((db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name));
  if (!columns.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
}

export function initSchema(db: Db): void {
  db.exec(SCHEMA);
  // Database files made before uploads existed.
  addColumnIfMissing(db, "requests", "draft_id", "TEXT");
}
