// A short Portuguese reading of the statement for the analyst, written by the model from numbers
// stats.ts already computed (port of backend/analysis/summary.py). It is labelled "gerado
// automaticamente" in the analyst view and never feeds the score.

import { z } from "zod";
import { lenientSchema, type LLMClient } from "../llm.ts";
import { pyRound } from "./numbers.ts";
import type { Stats } from "./stats.ts";

// The model is asked for at most four points; a longer list is cut to four below, not rejected.
const SCHEMA = lenientSchema(
  z.object({ resumo: z.string(), pontos_de_atencao: z.array(z.string()).max(4) }),
  z.object({ resumo: z.unknown(), pontos_de_atencao: z.array(z.unknown()).nullish().transform((v) => v ?? []) }),  // Python: `or []`
);

const SYSTEM =
  "Você ajuda um analista de microcrédito da Prefeitura de Salvador a ler o extrato da conta PJ de um " +
  "microempreendedor. Escreva em português simples. Use apenas os números do JSON, sem inventar outros e " +
  "sem fazer contas novas. Não recomende aprovar nem negar o crédito. " +
  "'resumo': 3 a 5 frases sobre vendas, regularidade, saldo, retiradas para o titular e gastos pessoais. " +
  "'pontos_de_atencao': até 4 itens curtos que o analista deveria conferir com a pessoa.";

const KEYS = [
  "meses_rotulos", "vendas_media_mensal", "saidas_negocio_media_mensal", "sobra_media_mensal", "saldo_medio",
  "razao_saldo_vendas_pct", "cv_semanal_vendas", "semanas_sem_venda", "n_semanas", "despesas_pessoais_por_mes",
  "despesas_pessoais_total", "retiradas_total", "meses_com_retirada", "meses_com_das", "parcelas_emprestimo_total",
  "mes_mais_forte", "mes_mais_fraco",
] as const;

const MONEY = new Set(["vendas_media_mensal", "saidas_negocio_media_mensal", "sobra_media_mensal", "saldo_medio",
  "despesas_pessoais_total", "retiradas_total", "parcelas_emprestimo_total", "vendas", "saidas", "retiradas"]);

/** 1234.5 → "R$ 1.234,50", so the model copies amounts the way the analyst reads them. */
export function brl(x: number | null): string | null {
  if (x === null) return null;
  const [int, cents] = Math.abs(pyRound(x, 2)).toFixed(2).split(".") as [string, string];
  const sign = x < 0 || Object.is(x, -0) ? "-" : "";
  return `R$ ${sign}${int.replace(/\B(?=(\d{3})+$)/g, ".")},${cents}`;
}

const fmt = (d: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(d).map(([k, v]) => [k, MONEY.has(k) && typeof v === "number" ? brl(v) : v]));

export interface Summary { resumo: string; pontos_de_atencao: string[] }

export async function summarise(
  stats: Stats | null | undefined,
  businessContext: string,
  llm: Pick<LLMClient, "chatJson"> | null,
): Promise<Summary | null> {
  if (!llm || !stats || !stats.disponivel) return null;
  const facts: Record<string, unknown> = fmt(Object.fromEntries(KEYS.map((k) => [k, stats[k]])));
  facts.por_mes = stats.por_mes.map((m) =>
    fmt({ rotulo: m.rotulo, vendas: m.vendas, saidas: m.saidas, retiradas: m.retiradas, despesas_pessoais_qtd: m.despesas_pessoais_qtd }));
  const user = `Atividade: ${businessContext || "não informada"}\nDados:\n${JSON.stringify(facts)}`;
  let reply;
  try {
    reply = await llm.chatJson(SYSTEM, user, SCHEMA);
  } catch { // the summary is optional
    return null;
  }
  const resumo = String(reply.resumo || "").trim();
  if (!resumo) return null;
  const pontos = reply.pontos_de_atencao.map((p) => String(p ?? "").trim()).filter(Boolean).slice(0, 4);
  return { resumo, pontos_de_atencao: pontos };
}
