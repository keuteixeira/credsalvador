// Sums per day, ISO week (Monday to Sunday) or month with nodejs-polars: the port of pandas'
// groupby(to_period("W-SUN" | "M")). Buckets are keyed by their first day, "YYYY-MM-DD".
//
// Only non-empty buckets come back (polars' group_by_dynamic is sparse). Callers read a bucket
// with `?? 0`, which is pandas' reindex(fill_value=0) for any list of buckets, including the ones
// before the first or after the last row that upsample() would not create.

import pl from "nodejs-polars";

export type Every = "1d" | "1w" | "1mo";
export type Sums = Record<string, number>;

const DAY_MS = 86_400_000;

/** Every day from `start` to `end` inclusive (date_range). */
export function dateRange(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(start); t <= Date.parse(end); t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** The Monday of the week holding `day` (Period W-SUN start_time). */
export function weekStart(day: string): string {
  const t = Date.parse(day);
  return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

export function monthKey(day: string): string {
  return day.slice(0, 7);
}

/** Last day of "YYYY-MM". */
export function monthEnd(month: string): string {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
}

export function sumBy(every: Every, dates: string[], cols: Record<string, number[]>): Map<string, Sums> {
  const out = new Map<string, Sums>();
  const names = Object.keys(cols);
  if (!dates.length || !names.length) return out;
  const df = pl
    .DataFrame({ date: dates.map((d) => new Date(d)), ...cols })
    .sort("date")
    .groupByDynamic({ indexColumn: "date", every, startBy: every === "1w" ? "monday" : "window" })
    .agg(names.map((n) => pl.col(n).sum()));
  const keys = df.getColumn("date").toArray() as unknown as Date[];
  const values = names.map((n) => df.getColumn(n).toArray() as unknown as number[]);
  keys.forEach((k, i) => out.set(k.toISOString().slice(0, 10), Object.fromEntries(names.map((n, j) => [n, values[j]![i]!]))));
  return out;
}
