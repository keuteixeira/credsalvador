// What every API route needs: where the database and the file store are (read per request, so the
// tests and the retention job can point them elsewhere), and a connection per request.

import { getConnection, initSchema, type Db } from "../db/database.ts";
import type { Llm } from "../analysis/job.ts";
import type { FileStore } from "../storage.ts";

export interface ApiContext {
  /** Read on every request, like Python's module-level DB_PATH. */
  dbPath(): string;
  /** Attachments live next to the database (data/uploads/ by default, git-ignored). */
  fileStore(): FileStore;
  /** The clock: "today" for the form's coverage and the submit-time score, and the time rows are stamped with. */
  now(): Date;
  /** A fresh id for an upload or a request (a random UUID; the tests fix them, since line ids are hashed from the upload id). */
  newId(): string;
  /** The local model, or null when it is off or unreachable (rules-only). */
  llm(): Promise<Llm | null>;
  /** Starts the analysis of a request in the background (see server.ts); never throws. */
  startAnalysis(requestId: string): void;
}

// Schema init only needs to run once per DB file, not on every request.
const initialised = new Set<string>();

/** Runs `fn` with a connection to the database and closes it after (one per request, as in Python). */
export function withDb<T>(ctx: ApiContext, fn: (db: Db) => T): T {
  const db = open(ctx);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** `withDb` for a body that awaits: the connection stays open until it settles. */
export async function withDbAsync<T>(ctx: ApiContext, fn: (db: Db) => Promise<T>): Promise<T> {
  const db = open(ctx);
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}

function open(ctx: ApiContext): Db {
  const path = ctx.dbPath();
  if (!initialised.has(path)) {
    const init = getConnection(path);
    try {
      initSchema(init);
    } finally {
      init.close();
    }
    initialised.add(path);
  }
  return getConnection(path);
}

/** Python's `date.today()`: the date of `d` in the server's time zone (the image sets TZ=America/Bahia), "YYYY-MM-DD". */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
