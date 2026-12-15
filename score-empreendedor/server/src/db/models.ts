// Queries (port of backend/db/models.py): plain SQL over better-sqlite3, which is synchronous.
// Rows come back as plain objects keyed by column name, like the Python dict rows.

import type { Db } from "./database.ts";

export type Row = Record<string, unknown>;

/** Python's `datetime.now(UTC).isoformat()`, so rows written here sort and compare like the Python ones. */
export function isoNow(date: Date = new Date()): string {
  const micros = String(date.getUTCMilliseconds() * 1000).padStart(6, "0");
  const base = date.toISOString().slice(0, 19);
  return `${base}${date.getUTCMilliseconds() ? "." + micros : ""}+00:00`;
}

const dumps = (value: unknown): string => JSON.stringify(value);

// ---- requests ------------------------------------------------------------------------------

export function createSubmission(db: Db, id: string, answersJson: string, draftId: string | null = null, now: Date = new Date()): void {
  db.transaction(() => {
    db.prepare(
      "INSERT INTO requests (id, created_at, answers_json, outcome_12mo_status, outcome_24mo_status, " +
        "outcome_recorded_at, draft_id) VALUES (?, ?, ?, NULL, NULL, NULL, ?)",
    ).run(id, isoNow(now), answersJson, draftId);
    if (draftId) {
      // The files uploaded while filling the form now belong to this request.
      db.prepare("UPDATE uploads SET request_id = ? WHERE draft_id = ? AND request_id IS NULL").run(id, draftId);
    }
  })();
}

export const getSubmission = (db: Db, id: string): Row | undefined =>
  db.prepare("SELECT * FROM requests WHERE id = ?").get(id) as Row | undefined;

export const listSubmissions = (db: Db): Row[] =>
  db.prepare("SELECT * FROM requests ORDER BY created_at DESC").all() as Row[];

const OUTCOME_COLUMNS: Record<string, string> = { "12mo": "outcome_12mo_status", "24mo": "outcome_24mo_status" };

/** window is '12mo' or '24mo': reserved for the future labeled-outcome follow-up. */
export function recordOutcome(db: Db, id: string, window: string, status: string): void {
  // The API route already validates this, but this function owns the SQL interpolation and
  // shouldn't rely on every future caller re-checking it.
  if (!Object.hasOwn(OUTCOME_COLUMNS, window)) throw new Error(`window must be one of ["12mo", "24mo"], got '${window}'`);
  db.prepare(`UPDATE requests SET ${OUTCOME_COLUMNS[window]} = ?, outcome_recorded_at = ? WHERE id = ?`).run(status, isoNow(), id);
}

// ---- uploads -------------------------------------------------------------------------------

export interface NewUpload {
  id: string;
  draftId: string;
  fieldId: string;
  filename: string;
  storageKey: string;
  ext: string;
  size: number;
  sha256: string;
  parse: unknown;
}

export function createUpload(db: Db, u: NewUpload): void {
  db.prepare(
    "INSERT INTO uploads (id, draft_id, request_id, field_id, filename, storage_key, ext, size, sha256, " +
      "created_at, parse_json) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(u.id, u.draftId, u.fieldId, u.filename, u.storageKey, u.ext, u.size, u.sha256, isoNow(),
    u.parse != null ? dumps(u.parse) : null);
}

export function setUploadParse(db: Db, id: string, parse: unknown): void {
  db.prepare("UPDATE uploads SET parse_json = ? WHERE id = ?").run(dumps(parse), id);
}

/** Replaces `parse_json` by the decoded `parse` (last key, like the Python row). */
function withParse(row: Row | undefined): Row | undefined {
  if (row) {
    const json = row.parse_json as string | null;
    delete row.parse_json;
    row.parse = json ? JSON.parse(json) : null;
  }
  return row;
}

export const getUpload = (db: Db, id: string): Row | undefined =>
  withParse(db.prepare("SELECT * FROM uploads WHERE id = ?").get(id) as Row | undefined);

export function deleteUpload(db: Db, id: string): void {
  db.prepare("DELETE FROM uploads WHERE id = ?").run(id);
}

export function draftUploads(db: Db, draftId: string, fieldId?: string): Row[] {
  let sql = "SELECT * FROM uploads WHERE draft_id = ? AND request_id IS NULL";
  const params = [draftId];
  if (fieldId) {
    sql += " AND field_id = ?";
    params.push(fieldId);
  }
  return (db.prepare(sql + " ORDER BY created_at, rowid").all(...params) as Row[]).map((r) => withParse(r)!);
}

export const requestUploads = (db: Db, requestId: string): Row[] =>
  (db.prepare("SELECT * FROM uploads WHERE request_id = ? ORDER BY created_at, rowid").all(requestId) as Row[]).map((r) => withParse(r)!);

// ---- analyses and the analyst's corrections ------------------------------------------------

export function startAnalysis(db: Db, requestId: string, now: Date = new Date()): void {
  db.prepare(
    "INSERT INTO analyses (request_id, status, started_at, finished_at, result_json, error) " +
      "VALUES (?, 'running', ?, NULL, NULL, NULL) " +
      "ON CONFLICT(request_id) DO UPDATE SET status = 'running', started_at = excluded.started_at, " +
      "finished_at = NULL, error = NULL",
  ).run(requestId, isoNow(now));
}

export interface Finish {
  result: unknown;
  configVersion: string | null;
  llmModel: string | null;
  error?: string | null;
  now?: Date;
}

export function finishAnalysis(db: Db, requestId: string, { result, configVersion, llmModel, error = null, now = new Date() }: Finish): void {
  db.prepare(
    "UPDATE analyses SET status = ?, finished_at = ?, result_json = ?, config_version = ?, llm_model = ?, " +
      "error = ? WHERE request_id = ?",
  ).run(error ? "error" : "done", isoNow(now), result ? dumps(result) : null, configVersion, llmModel, error, requestId);
}

export function getAnalysis(db: Db, requestId: string): Row | undefined {
  const row = db.prepare("SELECT * FROM analyses WHERE request_id = ?").get(requestId) as Row | undefined;
  if (row) {
    const json = row.result_json as string | null;
    delete row.result_json;
    row.result = json ? JSON.parse(json) : null;
  }
  return row;
}

export function addFactorOverride(db: Db, requestId: string, factor: string, score: number | null, reason: string, now: Date = new Date()): void {
  db.prepare("INSERT INTO factor_overrides (request_id, factor, score, reason, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(requestId, factor, score, reason, isoNow(now));
}

/** The latest correction per factor. A null score means "back to the automatic value". */
export function factorOverrides(db: Db, requestId: string): Record<string, Row> {
  const latest = new Map<string, Row>();
  for (const row of db.prepare("SELECT * FROM factor_overrides WHERE request_id = ? ORDER BY id").all(requestId) as Row[]) {
    latest.set(row.factor as string, row);
  }
  return Object.fromEntries([...latest].filter(([, v]) => v.score !== null));
}

export const factorOverrideHistory = (db: Db, requestId: string): Row[] =>
  db.prepare("SELECT factor, score, reason, created_at FROM factor_overrides WHERE request_id = ? ORDER BY id")
    .all(requestId) as Row[];

export function addTransactionOverride(db: Db, requestId: string, txId: string, category: string, now: Date = new Date()): void {
  db.prepare("INSERT INTO transaction_overrides (request_id, tx_id, category, created_at) VALUES (?, ?, ?, ?)")
    .run(requestId, txId, category, isoNow(now));
}

export function transactionOverrides(db: Db, requestId: string): Record<string, string> {
  const latest: Record<string, string> = {};
  const rows = db.prepare("SELECT tx_id, category FROM transaction_overrides WHERE request_id = ? ORDER BY id").all(requestId);
  for (const row of rows as { tx_id: string; category: string }[]) latest[row.tx_id] = row.category;
  return latest;
}

// ---- LLM label cache -----------------------------------------------------------------------

export function llmCacheGet(db: Db, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let i = 0; i < keys.length; i += 500) {
    const chunk = keys.slice(i, i + 500);
    const rows = db.prepare(`SELECT key, value_json FROM llm_cache WHERE key IN (${chunk.map(() => "?").join(",")})`).all(...chunk);
    for (const { key, value_json } of rows as { key: string; value_json: string }[]) out[key] = JSON.parse(value_json);
  }
  return out;
}

export function llmCachePut(db: Db, items: Record<string, unknown>): void {
  const put = db.prepare("INSERT OR REPLACE INTO llm_cache (key, value_json) VALUES (?, ?)");
  db.transaction(() => {
    for (const [k, v] of Object.entries(items)) put.run(k, dumps(v));
  })();
}
