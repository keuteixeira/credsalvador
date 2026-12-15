// Money in and out of the statement, by month and by week, and how the money in changed (port of
// backend/analysis/flows.py). Computed from the raw lines only (no categories, no LLM), so it's
// instant: the form shows it to the applicant as soon as their files are read, and the analysis
// stores the same numbers so the analyst sees exactly what the applicant saw.
//
// Only closed months count (the current month is partial), up to the last six.

import type { TxDict } from "./classify.ts";
import { dateRange, monthEnd, monthKey, sumBy, weekStart } from "./buckets.ts";
import { mean, pyRound, sum } from "./numbers.ts";
import { periodMonths, toRows } from "./stats.ts";

const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MONTHS_LONG = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro",
  "outubro", "novembro", "dezembro"];

const r = (x: number) => pyRound(x, 2);

export interface FlowPeriod { periodo: string; rotulo: string; entradas: number; saidas: number; liquido: number }
export type Flows =
  | { disponivel: false }
  | {
    disponivel: true;
    meses: FlowPeriod[];
    semanas: (FlowPeriod & { parcial: boolean })[];
    totais: { entradas: number; saidas: number; entradas_media_mensal: number; saidas_media_mensal: number; n_lancamentos: number };
    crescimento: { de: string; ate: string; pct: number } | null;
  };

/** `today` is "YYYY-MM-DD". Each period has saidas as a positive number. */
export function summariseFlows(transactions: TxDict[], today: string): Flows {
  if (!transactions.length) return { disponivel: false };
  const all = toRows(transactions);
  const months = periodMonths(all, today);
  if (!months.length) return { disponivel: false };
  const inPeriod = new Set(months);
  const rows = all.filter((x) => inPeriod.has(monthKey(x.date)));
  const dates = rows.map((x) => x.date);
  const cols = {
    entradas: rows.map((x) => Math.max(x.amount, 0)),
    saidas: rows.map((x) => Math.max(-x.amount, 0)),
  };

  const byMonth = sumBy("1mo", dates, cols);
  const monthly = months.map((m) => ({ m, entradas: byMonth.get(`${m}-01`)?.entradas ?? 0, saidas: byMonth.get(`${m}-01`)?.saidas ?? 0 }));
  const meses: FlowPeriod[] = monthly.map(({ m, entradas, saidas }) => ({
    periodo: m,
    rotulo: `${MONTHS_SHORT[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`,
    entradas: r(entradas),
    saidas: r(saidas),
    liquido: r(entradas - saidas),
  }));

  // Weeks Monday-Sunday, every week that has a day in the covered months (edge weeks are partial
  // and marked so the chart can say so).
  const daysInWeek = new Map<string, number>();
  for (const m of months) for (const d of dateRange(`${m}-01`, monthEnd(m))) daysInWeek.set(weekStart(d), (daysInWeek.get(weekStart(d)) ?? 0) + 1);
  const byWeek = sumBy("1w", dates, cols);
  const semanas = [...daysInWeek].sort(([a], [b]) => (a < b ? -1 : 1)).map(([w, n]) => {
    const entradas = byWeek.get(w)?.entradas ?? 0;
    const saidas = byWeek.get(w)?.saidas ?? 0;
    return { periodo: w, rotulo: `${w.slice(8, 10)}/${w.slice(5, 7)}`, entradas: r(entradas), saidas: r(saidas), liquido: r(entradas - saidas), parcial: n < 7 };
  });

  let crescimento: { de: string; ate: string; pct: number } | null = null;
  if (meses.length >= 2 && meses[0]!.entradas > 0) {
    const [first, last] = [meses[0]!, meses[meses.length - 1]!];
    crescimento = {
      de: MONTHS_LONG[Number(months[0]!.slice(5, 7)) - 1]!,
      ate: MONTHS_LONG[Number(months[months.length - 1]!.slice(5, 7)) - 1]!,
      pct: pyRound(100 * (last.entradas - first.entradas) / first.entradas, 1),
    };
  }

  return {
    disponivel: true,
    meses,
    semanas,
    totais: {
      entradas: r(sum(cols.entradas)),
      saidas: r(sum(cols.saidas)),
      entradas_media_mensal: r(mean(monthly.map((x) => x.entradas))),
      saidas_media_mensal: r(mean(monthly.map((x) => x.saidas))),
      n_lancamentos: rows.length,
    },
    crescimento,
  };
}
