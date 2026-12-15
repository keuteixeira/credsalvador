// Factor values (0–5) and the overall score (0–100) from the request, the CNPJ data and the
// statement's money in and out (port of backend/score/compute.py).
//
// A factor with no data is `score: null` and stays out of every average: missing is neutral, never
// zero. The analyst's correction replaces the automatic value but both are kept and shown.
//
// Pure functions: the analysis job gathers the inputs. `today` is "YYYY-MM-DD". Answer keys and option
// values (has_business_bank_account == "nao", ...) are the frontend's strings (frontend/src/scoring/intake.js).

import { monthsActive } from "../cnpj.ts";
import { pyRound } from "../analysis/numbers.ts";
import { pyStrip } from "../statements/model.ts";
import { daysInMonth } from "../statements/numbers.ts";
import {
  commas, get, has, isObj, pyFixed, pyFloat, pyFloatStr, pyFromIso, pyNumStr, pyStr, pyStrOrEmpty, pySum, truthy, type Obj,
} from "../py.ts";
import * as C from "./config.ts";

export interface Factor {
  score: number | null;
  source: string;
  evidence: string | null;
  missing_reason: string | null;
  automatic_score?: number | null;
  override?: { score: number; reason: string; at: string } | null;
  label?: string;
}
export type Factors = Record<string, Factor>;
export interface Override { score: number | string; reason: string; created_at: string }

/** "4.800,00" → 4800; null when empty or unreadable. Python's float() decides what is readable ("1_000", "nan", "inf"). */
export function parseBrl(value: unknown): number | null {
  const s = pyStrip(pyStrip(pyStrOrEmpty(value)).replaceAll("R$", ""));
  if (!s) return null;
  return pyFloat(s.replaceAll(".", "").replaceAll(",", "."));
}

export function parsePct(value: unknown): number | null {
  const s = pyStrip(pyStrOrEmpty(value)).replaceAll(",", ".").replaceAll("%", "");
  return s ? pyFloat(s) : null;
}

/** `x or 0.0`: JS `||` would turn NaN, which Python keeps, into 0. */
const orZero = (x: number | null): number => (x === null || x === 0 ? 0 : x);

const factor = (score: number | null, source: string, evidence: string | null, missing_reason: string | null = null): Factor =>
  ({ score, source, evidence, missing_reason });

/** f"R$ {x:,.2f}" with dots for thousands and a comma for cents. */
const fmtBrl = (x: number): string => `R$ ${pyFixed(x, 2, true)}`.replaceAll(",", "X").replaceAll(".", ",").replaceAll("X", ".");

/** `x in value` for a list (or, as in Python, a substring of a string). */
const contains = (value: unknown, x: string): boolean => (Array.isArray(value) ? value.includes(x) : typeof value === "string" && value.includes(x));

// ---- one function per factor --------------------------------------------------------------

function addMonths(day: string, n: number): string {
  const [y, m0] = [+day.slice(0, 4), +day.slice(5, 7)];
  const total = m0 - 1 + n;
  const year = y + Math.floor(total / 12), month = (total % 12 + 12) % 12 + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(Math.min(+day.slice(8), daysInMonth(year, month))).padStart(2, "0")}`;
}

function mustDay(today: string): string {
  const d = pyFromIso(today);
  if (!d) throw new RangeError(`invalid date: ${today}`);
  return d;
}

export function b1(cnpjData: Obj | null | undefined, todayText: string): Factor {
  const today = mustDay(todayText);
  const raw = get(cnpjData, "data_inicio_atividade");
  const start = truthy(raw) && typeof raw === "string" ? pyFromIso(raw) : null;
  if (start === null) return factor(null, "cnpj", null, "CNPJ não consultado.");
  const band = C.B1_BANDS.find(([n]) => today <= addMonths(start, n));
  const points = today >= addMonths(start, 36) ? C.B1_FROM_36_MONTHS : band ? band[1] : 4;
  const months = monthsActive(cnpjData as Obj, today)!;
  const [years, rest] = [Math.floor(months / 12), ((months % 12) + 12) % 12];
  return factor(points, "cnpj", `CNPJ aberto em ${start} (${years} ano(s) e ${rest} mês(es)).`);
}

export function b2(answers: Obj, cnpjData: Obj | null | undefined): Factor {
  const match = answers.cnae_match;
  if (!has(C.B2_POINTS, match)) return factor(null, "declarado", null, "Sem confirmação da atividade.");
  const cnae = get(get(cnpjData, "cnae_principal"), "descricao");
  const label = { sim: "confirma", em_parte: "confirma em parte", nao: "não confirma" }[match as "sim"];
  return factor(C.B2_POINTS[match]!, "declarado", `A pessoa ${label} a atividade registrada: ${truthy(cnae) ? pyStr(cnae) : "CNAE não consultado"}.`);
}

export function b3(cnpjData: Obj | null | undefined): Factor {
  const situacao = get(cnpjData, "situacao");
  if (!truthy(situacao)) return factor(null, "cnpj", null, "CNPJ não consultado.");
  return factor(situacao === "ATIVA" ? 5 : 0, "cnpj", `Situação cadastral: ${pyStr(situacao)}.`);
}

/** Having a PJ account: it shows the intent to manage the business's money apart (team's sheet). */
export function c1(answers: Obj): Factor {
  const account = answers.has_business_bank_account;
  if (!has(C.C1_POINTS, account)) return factor(null, "declarado", null, "Sem resposta sobre conta PJ.");
  return factor(C.C1_POINTS[account]!, "declarado", account === "sim" ? "Tem conta PJ." : "Não tem conta PJ.");
}

/** Average money in per month against the monthly instalment (PROPOSTA, see config). */
export function c2(answers: Obj, flows: Obj | null | undefined): Factor {
  const loan = parseBrl(answers.loan_amount);
  if (!truthy(flows) || !truthy(get(flows, "disponivel"))) {
    if (flows != null && truthy(get(flows, "sem_movimento"))) return factor(0, "extrato", "Sem movimentação no extrato.");
    return factor(null, "extrato", null, "Extrato não lido.");
  }
  if (loan === null || loan === 0) return factor(null, "extrato", null, "Sem valor do empréstimo."); // NaN counts as a value, as in Python
  const totais = get(flows, "totais") as { entradas_media_mensal: number; n_lancamentos: number };
  const entradas = totais.entradas_media_mensal;
  const nMeses = (get(flows, "meses") as unknown[]).length;
  if (totais.n_lancamentos === 0) return factor(0, "extrato", "Sem movimentação no extrato.");
  const instalment = loan / C.C2_INSTALMENTS;
  let points: number;
  if (entradas < instalment) points = 1;
  else if (pyRound(entradas, 2) <= pyRound(instalment * (1 + C.C2_MARGIN), 2)) points = 2.5; // cents, not float noise
  else points = 5;
  const account = answers.has_business_bank_account === "nao" ? " (extrato de conta que não é PJ)" : "";
  return factor(
    points,
    "extrato",
    `Entradas médias de ${fmtBrl(entradas)}/mês em ${nMeses} mês(es)${account}; parcela de referência ` +
      `${fmtBrl(instalment)} (empréstimo ÷ ${C.C2_INSTALMENTS}).`,
  );
}

/** Margin % of one product: (price − cost − price × card fee − freight/commission − other) ÷ price. */
export function productMargin(row: Obj): number | null {
  const sale = parseBrl(row.sale);
  if (sale === null || sale === 0 || sale <= 0) return null;
  const cost = orZero(parseBrl(row.cost));
  const fee = orZero(parsePct(row.card_fee_pct)) / 100;
  const variable = orZero(parseBrl(row.variable_costs));
  const other = orZero(parseBrl(row.other_costs));
  return (100 * (sale - cost - sale * fee - variable - other)) / sale;
}

/** Average margin weighted by each product's share of sales (equal shares when not given). */
export function weightedMargin(rows: unknown): [number | null, [string, number, number][]] {
  const items: [string, number, number | null][] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isObj(row)) continue;
    const m = productMargin(row);
    if (m !== null) items.push([truthy(row.name) ? pyStr(row.name) : "?", m, parsePct(row.sales_share_pct)]);
  }
  if (!items.length) return [null, []];
  let weights: number[];
  if (items.every(([, , s]) => s !== null && s > 0)) {
    const total = pySum(items.map(([, , s]) => s!));
    weights = items.map(([, , s]) => s! / total);
  } else {
    weights = items.map(() => 1 / items.length);
  }
  const avg = pySum(items.map(([, m], i) => m * weights[i]!));
  return [avg, items.map(([n, m], i) => [n, m, weights[i]!])];
}

export function c3(answers: Obj): Factor {
  const basis = answers.pricing_basis;
  if (has(C.C3_BASIS_POINTS, basis)) {
    const label = { nao_possuo: "não tem essa informação agora", mercado: "usa a média de mercado", justo: "usa o valor que considera justo" }[basis as "justo"];
    return factor(C.C3_BASIS_POINTS[basis]!, "declarado", `Para definir o preço, ${label}.`);
  }
  const [avg, items] = weightedMargin(truthy(answers.price_items) ? answers.price_items : []);
  if (avg === null) return factor(null, "calculado", null, "Sem preços e custos.");
  const detail = items.slice(0, 5).map(([n, m]) => `${n}: ${pyFixed(m, 0)}%`).join("; ");
  const band = C.C3_BANDS.find(([bound]) => avg <= bound);
  const score = avg < 0 ? 0 : band ? band[1] : 5;
  return factor(score, "calculado", `Margem média ponderada ${pyFixed(avg, 1)}% (${detail}).`);
}

export function c5(answers: Obj): Factor {
  const rows = (Array.isArray(answers.purchase_items) ? answers.purchase_items : []).filter((r): r is Obj => isObj(r) && truthy(parseBrl(r.cost)));
  const scored: [number, number][] = [];
  for (const r of rows) {
    const p = has(C.C5_POINTS, r.category) ? C.C5_POINTS[r.category] : null;
    const v = parseBrl(r.cost)!;
    if (p !== null && p !== undefined && v > 0) scored.push([p, v]);
  }
  if (!scored.length) return factor(null, "declarado", null, "Itens sem categoria que o sistema pontue.");
  const avg = pySum(scored.map(([p, v]) => p * v)) / pySum(scored.map(([, v]) => v));
  const cats = [...new Set(rows.filter((r) => truthy(r.category)).map((r) => (has(C.C5_LABELS, r.category) ? C.C5_LABELS[r.category]! : pyStr(r.category))))].sort();
  const withLink = rows.filter((r) => pyStrip(pyStrOrEmpty(r.link))).length;
  return factor(
    pyRound(avg, 2),
    "declarado",
    `Média ponderada pelo valor dos itens (${cats.join(", ")}). ${withLink} de ${rows.length} item(ns) com link ` +
      "para o analista conferir o preço.",
  );
}

export function c6(answers: Obj): Factor {
  const purpose = answers.investment_purpose;
  if (!has(C.C6_POINTS, purpose)) return factor(null, "declarado", null, "Sem objetivo do investimento.");
  const change = answers.expected_sales_change;
  const increase = parseBrl(answers.expected_sales_increase);
  let extra = "";
  if (change === "aumentar" && increase !== null && increase !== 0) extra = ` Espera vender ${fmtBrl(increase)} a mais por mês.`;
  else if (change === "manter") extra = " Espera manter as vendas atuais.";
  return factor(C.C6_POINTS[purpose]!, "declarado", `Objetivo: ${C.C6_LABELS[purpose]}.${extra}`);
}

export function d1(answers: Obj, place?: Obj | null): Factor {
  const ch = answers.sales_channels;
  const channels = new Set<unknown>(typeof ch === "string" ? [...ch] : Array.isArray(ch) ? ch : []); // a string is a set of characters
  if (!channels.size) return factor(null, "declarado", null, "Sem canais de venda.");
  const digital = [...channels].filter((c): c is string => typeof c === "string" && C.DIGITAL_CHANNELS.has(c)).sort();
  const points = C.D1_POINTS_BY_COUNT[digital.length] ?? C.D1_MAX;
  let evidence = digital.length ? `${digital.length} canal(is) digital(is): ${digital.join(", ")}.` : "Só vende no presencial.";
  if (truthy(place)) {
    const status = truthy(place!.permanently_closed) ? " (fechado)" : "";
    const rating = truthy(place!.rating) ? `, nota ${pyStr(place!.rating)} com ${pyStr(place!.reviews)} avaliações` : "";
    evidence += ` Google Maps: ${pyStr(place!.name)}${status}${rating}.`;
  }
  return factor(points, "declarado", evidence);
}

/** The business's Instagram (team's reply, Dec 3), from its public profile. */
export function d2(answers: Obj, instagram?: Obj | null): Factor {
  if (!contains(answers.sales_channels, "instagram") || !pyStrip(pyStrOrEmpty(answers.sales_instagram_where))) {
    return factor(C.D2_NO_INSTAGRAM, "declarado", "Não informou Instagram do negócio.");
  }
  if (!truthy(instagram)) return factor(null, "instagram", null, "Instagram ainda não consultado.");
  const ig = instagram!;
  if (truthy(ig.private)) return factor(null, "instagram", null, "Perfil privado: o analista avalia.");
  const followers = truthy(ig.followers) ? (ig.followers as number) : 0;
  const band = C.D2_FOLLOWER_BANDS.find(([limit]) => followers <= limit);
  let points = band ? band[1] : C.D2_TOP;
  const posts = truthy(ig.posts_last_28_days) ? (ig.posts_last_28_days as number) : 0;
  const weekly = posts >= C.D2_WEEKLY_POSTS;
  if (!weekly) points = C.D2_LEVEL_DOWN.get(points) ?? points;
  const evidence =
    `@${pyStr(ig.handle)}: ${groupInt(followers)} seguidores`.replaceAll(",", ".") +
    `, ${"posts_last_28_days" in ig ? pyStr(ig.posts_last_28_days) : 0} post(s) nas últimas 4 semanas` +
    (weekly ? "" : " (menos de 1 por semana)") +
    (ig.engagement_pct != null ? `, engajamento ${typeof ig.engagement_pct === "number" ? pyFloatStr(ig.engagement_pct) : pyStr(ig.engagement_pct)}`.replaceAll(".", ",") + "%" : "") +
    ".";
  return factor(points, "instagram", evidence);
}

/** f"{n:,}" for a count: whole numbers get thousands commas; a fraction keeps its digits. */
const groupInt = (n: number): string => {
  const [int, frac] = pyNumStr(n).split(".") as [string, string | undefined];
  return commas(int) + (frac === undefined ? "" : `.${frac}`);
};

// ---- aggregation --------------------------------------------------------------------------

export function computeFactors(answers: Obj, cnpjData: Obj | null | undefined, flows: Obj | null | undefined, today: string, social?: Obj | null): Factors {
  const s = social ?? {};
  return {
    B1: b1(cnpjData, today),
    B2: b2(answers, cnpjData),
    B3: b3(cnpjData),
    C1: c1(answers),
    C2: c2(answers, flows),
    C3: c3(answers),
    C5: c5(answers),
    C6: c6(answers),
    D1: d1(answers, get(s, "place") as Obj | null),
    D2: d2(answers, get(s, "instagram") as Obj | null),
  };
}

/** float(x): a number, or text Python's float() reads; anything else raises like Python. */
function toFloat(x: unknown): number {
  const v = typeof x === "string" ? pyFloat(x) : typeof x === "number" ? x : typeof x === "boolean" ? Number(x) : null;
  if (v === null) throw new TypeError(`could not convert to float: ${pyStr(x)}`);
  return v;
}

export function applyOverrides(factors: Factors, overrides: Record<string, Override>): Factors {
  const out: Factors = {};
  for (const [key, f0] of Object.entries(factors)) {
    const f: Factor = { ...f0, automatic_score: f0.score, override: null };
    if (has(overrides, key)) {
      const o = overrides[key]!;
      if (!("reason" in o) || !("created_at" in o)) throw new TypeError(`override for ${key} needs reason and created_at`); // Python: KeyError
      f.score = toFloat(o.score);
      f.override = { score: f.score, reason: o.reason, at: o.created_at };
    }
    out[key] = f;
  }
  return out;
}

export function aggregate(factors: Factors) {
  const weights = C.FACTOR_WEIGHTS;
  const keys = Object.keys(factors);
  const present = keys.filter((k) => factors[k]!.score !== null);
  const totalWeight = pySum(keys.map((k) => weights[k]!));
  const haveWeight = pySum(present.map((k) => weights[k]!));
  const completeness = totalWeight ? haveWeight / totalWeight : 0.0;

  const dimensions: Record<string, { label: string; score_0_100: number | null; factors: string[] }> = {};
  for (const [key, dim] of Object.entries(C.DIMENSIONS)) {
    const inDim = dim.factors.filter((f) => present.includes(f));
    const mean = inDim.length
      ? pySum(inDim.map((f) => factors[f]!.score! * weights[f]!)) / pySum(inDim.map((f) => weights[f]!))
      : null;
    dimensions[key] = { label: dim.label, score_0_100: mean !== null ? pyRound(mean * 20, 1) : null, factors: dim.factors };
  }

  const overall = present.length
    ? pyRound((20 * pySum(present.map((k) => factors[k]!.score! * weights[k]!))) / haveWeight, 1)
    : null;

  // The three factors that pull the score down the most (LGPD art. 20: the main reasons).
  const lowest = present
    .filter((k) => factors[k]!.score! < 5)
    .sort((a, b) => factors[a]!.score! - factors[b]!.score! || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, 3);
  const reasons = lowest.map((k) => {
    const f = factors[k]!;
    return {
      factor: k,
      label: C.FACTORS[k]!,
      score: f.score!,
      // A corrected factor is explained by the analyst's reason, not the automatic evidence.
      evidence: f.override ? `Corrigido pelo analista: ${f.override.reason}` : f.evidence,
    };
  });
  return {
    overall_0_100: overall,
    complete: completeness >= C.MIN_COMPLETENESS,
    completeness: pyRound(completeness, 2),
    dimensions,
    reasons,
    missing: keys.filter((k) => !present.includes(k)),
  };
}

/**
 * `flows` is the statement's money in/out (analysis/flows.ts); `social` the public Instagram / Google
 * Maps data (social.ts). Nothing here needs the LLM, so the same score can be shown to the applicant
 * the moment the request is sent.
 */
export function score(answers: Obj, cnpjData: Obj | null | undefined, flows: Obj | null | undefined, today: string, overrides?: Record<string, Override>, social?: Obj | null) {
  const factors = applyOverrides(computeFactors(answers, cnpjData, flows, today, social), overrides ?? {});
  for (const [key, f] of Object.entries(factors)) f.label = C.FACTORS[key]!;
  return { config_version: C.CONFIG_VERSION, factors, ...aggregate(factors) };
}
