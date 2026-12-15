// Port of tests/test_retention.py, plus the start() loop.

import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getConnection, initSchema, type Db } from "../src/db/database.ts";
import * as models from "../src/db/models.ts";
import * as retention from "../src/retention.ts";
import { LocalFileStore } from "../src/storage.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "retention-"));
const HOUR = 3_600_000;
const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR);

function open(dir: string): Db {
  const db = getConnection(join(dir, "t.db"));
  initSchema(db);
  return db;
}

const age = (db: Db, table: string, column: string, keyCol: string, key: string, hours: number) =>
  db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${keyCol} = ?`).run(models.isoNow(hoursAgo(hours)), key);

async function addUpload(db: Db, store: LocalFileStore, id: string, draftId: string) {
  const key = await store.put(draftId, ".ofx", Buffer.from("data"));
  models.createUpload(db, { id, draftId, fieldId: "extrato", filename: "x.ofx", storageKey: key, ext: ".ofx", size: 4, sha256: "0", parse: null });
  return key;
}

const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

afterEach(() => vi.useRealTimers());

describe("purge", () => {
  it("deletes old requests, files and drafts and keeps new ones", async () => {
    const dir = tmp();
    const db = open(dir);
    const store = new LocalFileStore(join(dir, "uploads"));

    const oldKey = await addUpload(db, store, "u-old", "draft-old-1");
    models.createSubmission(db, "r-old", "{}", "draft-old-1");
    models.startAnalysis(db, "r-old");
    models.addFactorOverride(db, "r-old", "f", 1.0, "porque");
    models.addTransactionOverride(db, "r-old", "t", "venda");
    age(db, "requests", "created_at", "id", "r-old", 49);

    const staleDraftKey = await addUpload(db, store, "u-draft", "draft-stale");
    age(db, "uploads", "created_at", "id", "u-draft", 49);

    const newKey = await addUpload(db, store, "u-new", "draft-new-1");
    models.createSubmission(db, "r-new", "{}", "draft-new-1");
    db.prepare("INSERT INTO llm_cache (key, value_json) VALUES ('k', '{}')").run();
    db.prepare("INSERT INTO cnpj_cache (cnpj, fetched_at, data_json) VALUES ('old', ?, '{}'), ('new', ?, '{}')").run(models.isoNow(hoursAgo(49)), models.isoNow());
    db.prepare("INSERT INTO social_cache (key, fetched_at, data_json) VALUES ('old', ?, '{}'), ('new', ?, '{}')").run(models.isoNow(hoursAgo(49)), models.isoNow());

    const done = await retention.purge(db, store, hoursAgo(48));

    expect(done).toEqual({ requests: 1, files: 2 });
    expect(models.listSubmissions(db).map((r) => r.id)).toEqual(["r-new"]);
    expect(models.getUpload(db, "u-old")).toBeUndefined();
    expect(models.getUpload(db, "u-draft")).toBeUndefined();
    expect(models.getUpload(db, "u-new")).toBeDefined();
    expect(models.getAnalysis(db, "r-old")).toBeUndefined();
    expect(count(db, "factor_overrides")).toBe(0);
    expect(count(db, "transaction_overrides")).toBe(0);
    expect(count(db, "llm_cache")).toBe(0);
    expect(db.prepare("SELECT cnpj FROM cnpj_cache").all()).toEqual([{ cnpj: "new" }]);
    expect(db.prepare("SELECT key FROM social_cache").all()).toEqual([{ key: "new" }]);
    expect(existsSync(join(dir, "uploads", oldKey))).toBe(false);
    expect(existsSync(join(dir, "uploads", staleDraftKey))).toBe(false);
    expect(existsSync(join(dir, "uploads", newKey))).toBe(true);
  });

  it("is a no-op with nothing old", async () => {
    const dir = tmp();
    const db = open(dir);
    models.createSubmission(db, "r", "{}");
    expect(await retention.purge(db, new LocalFileStore(join(dir, "uploads")), hoursAgo(48))).toEqual({ requests: 0, files: 0 });
    expect(models.listSubmissions(db)).toHaveLength(1);
  });

  it("compares dates as the Python rows store them (+00:00, microseconds)", async () => {
    const dir = tmp();
    const db = open(dir);
    models.createSubmission(db, "py", "{}");
    db.prepare("UPDATE requests SET created_at = '2026-01-01T00:00:00.123456+00:00' WHERE id = 'py'").run();
    models.createSubmission(db, "node", "{}");
    expect(await retention.purge(db, new LocalFileStore(join(dir, "uploads")), new Date("2026-06-01T00:00:00Z"))).toEqual({ requests: 1, files: 0 });
    expect(models.listSubmissions(db).map((r) => r.id)).toEqual(["node"]);
  });

  it("keeps going when a file can't be deleted", async () => {
    const dir = tmp();
    const db = open(dir);
    const store = new LocalFileStore(join(dir, "uploads"));
    await addUpload(db, store, "u", "draft-stale");
    db.prepare("UPDATE uploads SET created_at = ?, storage_key = '../outside' WHERE id = 'u'").run(models.isoNow(hoursAgo(49)));
    const errors: string[] = [];
    const done = await retention.purge(db, store, hoursAgo(48), { info() {}, error: (_e, msg) => errors.push(msg) });
    expect(done).toEqual({ requests: 0, files: 1 });
    expect(errors).toEqual(["retention: could not delete a stored file"]);
    expect(models.getUpload(db, "u")).toBeUndefined();
  });
});

describe("start", () => {
  it("needs a period longer than the purge interval", () => {
    expect(() => retention.start(() => "x", () => new LocalFileStore("x"), 2)).toThrow("longer than the purge interval");
  });

  it("purges at startup and every interval what is older than RETENTION_HOURS minus the interval", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const dir = tmp();
    const db = open(dir);
    for (const [id, hours] of [["r-47h", 47], ["r-45h", 45]] as const) {
      models.createSubmission(db, id, "{}");
      age(db, "requests", "created_at", "id", id, hours);
    }
    db.close();
    const stop = retention.start(() => join(dir, "t.db"), () => new LocalFileStore(join(dir, "uploads")), 48);
    await vi.waitFor(() => expect(ids(dir)).toEqual(["r-45h"])); // 47h > 46h: gone at startup, 45h stays

    // Two hours later the 45h-old request is 47h old.
    vi.setSystemTime(new Date(Date.now() + 2 * HOUR + 1));
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    await vi.waitFor(() => expect(ids(dir)).toEqual([]));
    stop();
  });
});

function ids(dir: string): string[] {
  const db = open(dir);
  try {
    return models.listSubmissions(db).map((r) => r.id as string);
  } finally {
    db.close();
  }
}
