// The SQLite side of cache.ts: `cnpj_cache` and `social_cache` (rows of fetched_at and data_json).

import type { Cache } from "../cache.ts";
import type { Db } from "./database.ts";

const TABLES = { cnpj_cache: "cnpj", social_cache: "key" } as const;

export function sqliteCache<T>(db: Db, table: keyof typeof TABLES): Cache<T> {
  const key = TABLES[table];
  return {
    get(k) {
      const row = db.prepare(`SELECT fetched_at, data_json FROM ${table} WHERE ${key} = ?`).get(k) as { fetched_at: string; data_json: string } | undefined;
      return row && { fetchedAt: row.fetched_at, data: JSON.parse(row.data_json) as T };
    },
    put(k, fetchedAt, data) {
      db.prepare(`INSERT OR REPLACE INTO ${table} (${key}, fetched_at, data_json) VALUES (?, ?, ?)`).run(k, fetchedAt, JSON.stringify(data));
    },
  };
}
