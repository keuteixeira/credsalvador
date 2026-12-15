// What cnpj.ts and social.ts need from the storage that backs `cnpj_cache` and `social_cache` (the
// Python code takes a SQLite connection). The API/DB port provides the SQLite one; without a cache
// every call goes out.

import { pyStamp } from "./py.ts";

type Maybe<T> = T | Promise<T>;

export interface Cache<T> {
  get(key: string): Maybe<{ fetchedAt: string; data: T } | null | undefined>;
  put(key: string, fetchedAt: string, data: T): Maybe<void>;
}

export const CACHE_TTL_US = 7 * 86_400 * 1_000_000; // a week

/** `now - datetime.fromisoformat(fetchedAt) < CACHE_TTL`; an unreadable stamp counts as stale (Python raises). */
export function isFresh(fetchedAt: string, now: Date): boolean {
  const t = pyStamp(fetchedAt);
  return t !== null && now.getTime() * 1000 - t.us < CACHE_TTL_US;
}
