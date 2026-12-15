// Numbers from the classified statement (port of backend/analysis/stats.py). The score reads
// these; the LLM only ever gets them already computed (summary.ts).
//
// Period: the closed months present in the statement, up to the last six. Amounts are floats in
// reais, rounded at the end. Sums per month and week go through nodejs-polars (buckets.ts).
//
// Average balance (saldo médio, the city sheet's C2) needs a level, not only flows: it is anchored
// on the last running balance in the statement, or on a stated balance (OFX LEDGERBAL); without
// either it isn't computed and C2 stays neutral.

import { CATEGORIES, type TxDict } from "./classify.ts";
import { dateRange, monthEnd, monthKey, sumBy } from "./buckets.ts";
import { mean, pyRound, sum, toNum } from "./numbers.ts";

export const MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro",
  "outubro", "novembro", "dezembro"];
export const MAX_MONTHS = 6;
// Share of the average monthly surplus a repayment can take, for the information-only
// "meses para pagar de forma saudável" (no interest; not a credit decision, per the review).
const HEALTHY_SHARE = 0.30;
const BUSINESS_OUT = new Set(["despesa_negocio", "imposto", "tarifa", "emprestimo_parcela"]);

export const monthLabel = (month: string): string => `${MONTHS_PT[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;

/** round(x, nd), None for NaN */
const r = (x: number | null | undefined, nd = 2): number | null => (x === null || x === undefined || Number.isNaN(x) ? null : pyRound(x, nd));

export interface Row { date: string; amount: number; balance: number; categoria: string | null }

/** The "YYYY-MM-DD" at the start of `value`, or "" unless it is a real calendar day (2026-02-30 is not). */
export function isoDay(value: unknown): string {
  const day = typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : "";
  const t = Date.parse(`${day}T00:00:00Z`);
  return day && !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === day ? day : "";
}

/** Rows with a valid date and amount, sorted by date (stable). Dates are "YYYY-MM-DD" (a time part is dropped). */
export function toRows(transactions: TxDict[]): Row[] {
  const rows: Row[] = [];
  for (const t of transactions) {
    const date = isoDay(t.date);
    const amount = toNum(t.amount);
    if (date && !Number.isNaN(amount)) {
      rows.push({ date, amount, balance: toNum(t.balance), categoria: t.categoria ?? null });
    }
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The closed months (before today's) present in the rows, oldest first, at most the last six. */
export function periodMonths(rows: { date: string }[], today: string): string[] {
  const current = monthKey(today);
  return [...new Set(rows.map((x) => monthKey(x.date)).filter((m) => m < current))].sort().slice(-MAX_MONTHS);
}

/** Daily end-of-day balance over `days`, or null without an anchor. */
function dailyBalance(rows: Row[], days: string[], stated: readonly (readonly [string, string])[]) {
  const [start, end] = [days[0]!, days[days.length - 1]!];
  const perDay = sumBy("1d", rows.map((x) => x.date), { amount: rows.map((x) => x.amount) });
  let acc = 0;
  const cumulative = days.map((d) => (acc += perDay.get(d)?.amount ?? 0)); // balance relative to the opening balance
  let anchorDay: string | null = null;
  let anchorValue = 0;
  let source = "";
  const withBalance = rows.filter((x) => !Number.isNaN(x.balance));
  if (withBalance.length) {
    // Lines are in file order within a day, so the last line with a balance closes its day.
    const last = withBalance[withBalance.length - 1]!;
    [anchorDay, anchorValue, source] = [last.date, last.balance, "extrato"];
  } else {
    // A stated balance dated after the period (OFX LEDGERBAL on the export day) would include flows
    // we cut off; clamping it to the period's end is a small, accepted error. One dated before the
    // period can't anchor it and is ignored.
    let best: readonly [string, string] | null = null;
    for (const s of stated) if (isoDay(s[0]) && s[0] >= start && (best === null || s[0] > best[0])) best = s;
    if (best) [anchorDay, anchorValue, source] = [best[0].slice(0, 10), Number(best[1]), "saldo informado"];
  }
  if (anchorDay === null) return null;
  anchorDay = anchorDay < start ? start : anchorDay > end ? end : anchorDay;
  const opening = anchorValue - cumulative[days.indexOf(anchorDay)]!;
  return { days, values: cumulative.map((c) => opening + c), source };
}

const NEG0 = (x: number) => -x; // -(0.0) is -0.0 in Python too, and `_r` keeps the sign

export function compute(
  transactions: TxDict[],
  opts: { today: string; statedBalances?: readonly (readonly [string, string])[]; loanAmount?: number | null },
) {
  const { today, statedBalances = [], loanAmount = null } = opts;
  const all = toRows(transactions);
  if (!all.length) return { disponivel: false as const };
  const months = periodMonths(all, today);
  if (!months.length) return { disponivel: false as const };
  const start = `${months[0]}-01`;
  const end = monthEnd(months[months.length - 1]!);
  const rows = all.filter((x) => x.date >= start && x.date <= end);
  const covered = new Set(months);

  // Per-month totals and counts for every mask, in one polars pass.
  const masks: Record<string, (x: Row) => boolean> = {
    venda: (x) => x.categoria === "venda",
    entradas: (x) => x.amount > 0,
    saidas: (x) => x.amount < 0,
    retirada: (x) => x.categoria === "retirada",
    pessoal: (x) => x.categoria === "despesa_pessoal",
    negocio: (x) => BUSINESS_OUT.has(x.categoria ?? ""),
    imposto: (x) => x.categoria === "imposto",
    parcela: (x) => x.categoria === "emprestimo_parcela",
  };
  const cols: Record<string, number[]> = {};
  for (const [name, test] of Object.entries(masks)) {
    cols[`s_${name}`] = rows.map((x) => (test(x) ? x.amount : 0));
    cols[`n_${name}`] = rows.map((x) => (test(x) ? 1 : 0));
  }
  const byMonth = sumBy("1mo", rows.map((x) => x.date), cols);
  const col = (key: string) => months.map((m) => byMonth.get(`${m}-01`)?.[key] ?? 0);
  const vendas = col("s_venda");
  const entradas = col("s_entradas");
  const saidas = col("s_saidas").map(NEG0);
  const retiradas = col("s_retirada").map(NEG0);
  const pessoaisValor = col("s_pessoal").map(NEG0);
  const pessoaisQtd = col("n_pessoal");
  const saidasNegocio = col("s_negocio").map(NEG0);
  const impostosQtd = col("n_imposto");
  const parcelas = col("s_parcela").map(NEG0);

  const days = dateRange(start, end);
  const balance = dailyBalance(rows, days, statedBalances);
  let saldoMes: Map<string, number> | null = null;
  if (balance) {
    const perMonth = sumBy("1mo", days, { b: balance.values, n: days.map(() => 1) });
    saldoMes = new Map(months.map((m) => [m, perMonth.get(`${m}-01`)!.b / perMonth.get(`${m}-01`)!.n]));
  }

  const porMes = months.map((m, i) => ({
    mes: m,
    rotulo: monthLabel(m),
    entradas: r(entradas[i]),
    saidas: r(saidas[i]),
    vendas: r(vendas[i]),
    retiradas: r(retiradas[i]),
    saidas_negocio: r(saidasNegocio[i]),
    despesas_pessoais_qtd: pessoaisQtd[i]!,
    despesas_pessoais_valor: r(pessoaisValor[i]),
    impostos_qtd: impostosQtd[i]!,
    parcelas_emprestimo: r(parcelas[i]),
    saldo_medio: saldoMes ? r(saldoMes.get(m)) : null,
  }));

  const vendasMedia = mean(vendas);
  // Only days of months the statement covers: a missing month in the middle has no data, and its
  // flat (or zero-sale) days would distort the average balance and the weekly regularity.
  const saldoMedio = balance
    ? mean(balance.values.filter((_, i) => covered.has(monthKey(days[i]!))))
    : null;
  const sobraMedia = mean(vendas.map((v, i) => v - saidasNegocio[i]!));

  // Weekly regularity of sales: every full week (Mon-Sun) inside the period counts, empty ones
  // too; the partial weeks at the edges would look emptier than they are.
  const salesPerDay = sumBy("1d", rows.filter(masks.venda!).map((x) => x.date), {
    v: rows.filter(masks.venda!).map((x) => x.amount),
  });
  const coveredDays = days.filter((d) => covered.has(monthKey(d)));
  const perWeek = sumBy("1w", coveredDays, {
    v: coveredDays.map((d) => salesPerDay.get(d)?.v ?? 0),
    n: coveredDays.map(() => 1),
  });
  const weeks = [...perWeek.values()].filter((w) => w.n === 7).map((w) => w.v!);
  const weeksMean = weeks.length ? mean(weeks) : NaN;
  const cv = weeksMean > 0 ? Math.sqrt(mean(weeks.map((w) => (w - weeksMean) ** 2))) / weeksMean : null;

  const totalSaidas = sum(saidas);
  const sobraPositive = sobraMedia > 0;
  const healthyMonths = loanAmount && sobraPositive ? Math.ceil(loanAmount / (HEALTHY_SHARE * sobraMedia)) : null;

  const byCategory: Record<string, { qtd: number; valor: number | null }> = {};
  const catTotals = new Map<string, { qtd: number; sum: number }>();
  for (const x of rows) {
    if (x.categoria === null) continue;
    const t = catTotals.get(x.categoria) ?? { qtd: 0, sum: 0 };
    t.qtd += 1;
    t.sum += x.amount;
    catTotals.set(x.categoria, t);
  }
  for (const k of Object.keys(CATEGORIES)) {
    const t = catTotals.get(k);
    if (t) byCategory[k] = { qtd: t.qtd, valor: r(t.sum) };
  }

  const strongest = Math.max(...vendas);
  const pessoaisTotal = sum(pessoaisValor);
  return {
    disponivel: true as const,
    meses: months,
    meses_rotulos: months.map(monthLabel),
    inicio: start,
    fim: end,
    n_lancamentos: rows.length,
    por_mes: porMes,
    vendas_media_mensal: r(vendasMedia),
    saidas_negocio_media_mensal: r(mean(saidasNegocio)),
    sobra_media_mensal: r(sobraMedia),
    saldo_medio: r(saldoMedio),
    saldo_medio_fonte: balance?.source ?? null,
    razao_saldo_vendas_pct: saldoMedio !== null && vendasMedia > 0 ? r(100 * saldoMedio / vendasMedia, 1) : null,
    cv_semanal_vendas: r(cv),
    semanas_sem_venda: weeks.filter((w) => w === 0).length,
    n_semanas: weeks.length,
    despesas_pessoais_por_mes: r(mean(pessoaisQtd), 1),
    despesas_pessoais_max_mes: Math.max(...pessoaisQtd),
    despesas_pessoais_total: r(pessoaisTotal),
    despesas_pessoais_pct_saidas: totalSaidas ? r(100 * pessoaisTotal / totalSaidas, 1) : null,
    retiradas_total: r(sum(retiradas)),
    meses_com_retirada: retiradas.filter((x) => x > 0).length,
    meses_com_das: impostosQtd.filter((x) => x > 0).length,
    parcelas_emprestimo_total: r(sum(parcelas)),
    mes_mais_forte: strongest > 0 ? monthLabel(months[vendas.indexOf(strongest)]!) : null,
    mes_mais_fraco: strongest > 0 ? monthLabel(months[vendas.indexOf(Math.min(...vendas))]!) : null,
    meses_pagamento_saudavel: healthyMonths,
    por_categoria: byCategory,
  };
}

export type Stats = ReturnType<typeof compute>;
