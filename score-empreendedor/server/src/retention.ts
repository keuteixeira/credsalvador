// Deletes what applicants sent once it is older than the retention period (port of
// backend/retention.py; its docstring has the rationale).
//
// The test's privacy notice (frontend/src/components/PrivacyNotice.jsx) promises that everything is
// deleted at most 48 hours after it is sent. The deploy sets RETENTION_HOURS=48 and the server then
// runs `purge` at startup and every 2 hours. To keep the promise with runs that far apart, each run
// deletes what is older than RETENTION_HOURS minus the interval (46 hours), so nothing outlives 48
// hours. Without RETENTION_HOURS (the laptop demo) nothing is deleted.
//
// What goes: requests older than the cutoff with their analyses, the analyst's corrections and their
// files; files uploaded to drafts that were never sent; cached CNPJ and Instagram lookups; and the
// LLM label cache, which holds statement descriptions (names of clients and suppliers) without a
// date, so it is cleared on every run.

import { getConnection, initSchema, type Db } from "./db/database.ts";
import { isoNow } from "./db/models.ts";
import type { FileStore } from "./storage.ts";

type Log = { info(msg: string): void; error(err: unknown, msg: string): void };

/** Deletes everything created before `olderThan`. Returns how many requests and files went. */
export async function purge(db: Db, store: FileStore, olderThan: Date, log?: Log): Promise<{ requests: number; files: number }> {
  const cutoff = isoNow(olderThan);
  const oldRequests = (db.prepare("SELECT id FROM requests WHERE created_at < ?").all(cutoff) as { id: string }[]).map((r) => r.id);
  const marks = oldRequests.map(() => "?").join(",");
  const keys = (db.prepare("SELECT storage_key FROM uploads WHERE created_at < ? AND request_id IS NULL").all(cutoff) as { storage_key: string }[])
    .map((r) => r.storage_key);
  if (oldRequests.length) {
    keys.push(...(db.prepare(`SELECT storage_key FROM uploads WHERE request_id IN (${marks})`).all(...oldRequests) as { storage_key: string }[])
      .map((r) => r.storage_key));
  }
  for (const key of keys) {
    try {
      await store.delete(key);
    } catch (err) {
      log?.error(err, "retention: could not delete a stored file");
    }
  }
  db.transaction(() => {
    db.prepare("DELETE FROM uploads WHERE created_at < ? AND request_id IS NULL").run(cutoff);
    if (oldRequests.length) {
      for (const table of ["uploads", "analyses", "factor_overrides", "transaction_overrides"]) {
        db.prepare(`DELETE FROM ${table} WHERE request_id IN (${marks})`).run(...oldRequests);
      }
      db.prepare(`DELETE FROM requests WHERE id IN (${marks})`).run(...oldRequests);
    }
    db.prepare("DELETE FROM cnpj_cache WHERE fetched_at < ?").run(cutoff);
    db.prepare("DELETE FROM social_cache WHERE fetched_at < ?").run(cutoff);
    db.prepare("DELETE FROM llm_cache").run();
  })();
  return { requests: oldRequests.length, files: keys.length };
}

/** Runs `purge` now and then every `everySeconds`. Each run deletes what is older than `hours`
 * minus the interval, so nothing is kept longer than `hours`. Returns a function that stops it. */
export function start(dbPath: () => string, store: () => FileStore, hours: number, log?: Log, everySeconds = 2 * 60 * 60): () => void {
  const maxAgeMs = hours * 3_600_000 - everySeconds * 1000;
  if (maxAgeMs <= 0) throw new Error("the retention period must be longer than the purge interval");

  const run = async () => {
    try {
      const db = getConnection(dbPath());
      try {
        initSchema(db);
        const done = await purge(db, store(), new Date(Date.now() - maxAgeMs), log);
        if (done.requests || done.files) log?.info(`retention: deleted ${done.requests} requests and ${done.files} files`);
      } finally {
        db.close();
      }
    } catch (err) { // keep the loop alive; the next run tries again
      log?.error(err, "retention: purge failed");
    }
  };
  void run();
  const timer = setInterval(run, everySeconds * 1000);
  timer.unref(); // like the daemon thread: never keeps the process alive
  return () => clearInterval(timer);
}
