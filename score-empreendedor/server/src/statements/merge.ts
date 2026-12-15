// Combine several uploaded statements and check month coverage (port of backend/statements/merge.py).
//
// Applicants upload one file per month, or overlapping exports, or the same month twice in
// different formats. mergeStatements concatenates them and drops cross-file duplicates; it never
// dedupes within a single file, because two identical R$25 marmita sales on the same day are real.
// coverage tells the form which of the required closed months are still missing.

import { normKey, type ParsedStatement, type Transaction } from "./model.ts";
import { daysInMonth } from "./numbers.ts";

export const MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto",
  "setembro", "outubro", "novembro", "dezembro"];

export type YearMonth = [year: number, month: number];

/** The last `n` closed months before `today` ("YYYY-MM-DD"), oldest first. */
export function expectedMonths(today: string, n = 3): YearMonth[] {
  let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const out: YearMonth[] = [];
  for (let i = 0; i < n; i++) {
    m -= 1;
    if (m === 0) [y, m] = [y - 1, 12];
    out.push([y, m]);
  }
  return out.reverse();
}

export const monthLabel = (year: number, month: number): string => `${MONTHS_PT[month - 1]} de ${year}`;

const contentKey = (t: Transaction) => `${t.date}|${t.amount.toString()}|${normKey(t.description)}`;

/**
 * Concatenate, drop cross-file duplicates, sort by date (stable).
 * Each incoming transaction may consume at most one earlier-file transaction: same FITID when both
 * have one, else same date, amount and normalised description. Transactions from the same file never
 * match each other because a file's rows join the pool only after the file is done.
 */
export function mergeStatements(parsed: ParsedStatement[]): Transaction[] {
  const kept: Transaction[] = [];
  const used = new Set<number>();
  const byFitid = new Map<string, number[]>();
  const byContent = new Map<string, number[]>();
  const push = (map: Map<string, number[]>, key: string, i: number) => map.set(key, [...(map.get(key) ?? []), i]);

  for (const st of parsed) {
    const fresh: Transaction[] = [];
    for (const t of st.transactions) {
      let match: number | undefined;
      if (t.fitid) match = byFitid.get(t.fitid)?.find((i) => !used.has(i));
      if (match === undefined) {
        match = byContent.get(contentKey(t))?.find((i) => !used.has(i) && !(t.fitid && kept[i]!.fitid));
      }
      if (match !== undefined) used.add(match);
      else fresh.push(t);
    }
    for (const t of fresh) {
      const i = kept.length;
      kept.push(t);
      if (t.fitid) push(byFitid, t.fitid, i);
      push(byContent, contentKey(t), i);
    }
  }
  return kept.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export interface MonthCoverage {
  month: string;
  label: string;
  covered: boolean;
  n_transactions: number;
}

/** One entry per required month: covered if a file's period spans the whole month, or that
 * month's transactions run from day <= 5 to the last 5 days. */
export function coverage(parsed: ParsedStatement[], months: YearMonth[]): MonthCoverage[] {
  const usable = parsed.filter((p) => p.status === "ok");
  const txs = mergeStatements(usable);
  return months.map(([y, m]) => {
    const last = daysInMonth(y, m);
    const prefix = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
    const firstDay = `${prefix}-01`, lastDay = `${prefix}-${String(last).padStart(2, "0")}`;
    const inMonth = txs.filter((t) => t.date.startsWith(prefix + "-")).map((t) => Number(t.date.slice(8)));
    let covered = usable.some((p) => p.periodStart && p.periodEnd && p.periodStart <= firstDay && p.periodEnd >= lastDay);
    if (!covered && inMonth.length) covered = Math.min(...inMonth) <= 5 && Math.max(...inMonth) >= last - 4;
    return { month: prefix, label: monthLabel(y, m), covered, n_transactions: inMonth.length };
  });
}
