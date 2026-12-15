// Labels each statement line with what it is (port of backend/analysis/classify.py; the Python
// module's docstring has the full rationale).
//
// Order of precedence, recorded per line in `fonte`: "analista" (applied later by the job),
// "regra" (structural rules), "llm" (the model labels the remaining unique descriptions in
// batches), "palavra-chave" (keywords, when there is no model or it failed).

import { createHash } from "node:crypto";
import { z } from "zod";
import { lenientSchema, type LLMClient } from "../llm.ts";

export const CATEGORIES: Record<string, string> = {
  venda: "Venda / recebimento de cliente",
  transferencia_propria: "Transferência entre contas do titular",
  retirada: "Retirada / pró-labore para o titular",
  despesa_negocio: "Despesa do negócio",
  despesa_pessoal: "Despesa pessoal",
  imposto: "Imposto (DAS)",
  tarifa: "Tarifa bancária",
  emprestimo_entrada: "Entrada de empréstimo",
  emprestimo_parcela: "Parcela de empréstimo",
  estorno: "Estorno / devolução",
  outro: "Outro",
};
const INFLOW = new Set(["venda", "transferencia_propria", "emprestimo_entrada", "estorno", "outro"]);
const OUTFLOW = new Set(["retirada", "despesa_negocio", "despesa_pessoal", "imposto", "tarifa", "emprestimo_parcela",
  "transferencia_propria", "estorno", "outro"]);

/** A statement line in the JSON shape the API and the golden files use (Transaction.to_dict()). */
export interface TxDict {
  date: string;
  amount: string | number;
  description?: string;
  fitid?: string | null;
  balance?: string | number | null;
  counterparty_doc?: string | null;
  counterparty_name?: string | null;
  kind?: string | null;
  upload_id?: string | null;
  id?: string;
  categoria?: string;
  fonte?: string;
}

const TAX = /\b(DAS|SIMPLES NACIONAL|PGMEI|DARF|DAS-?MEI)\b/;
const FEE = /\b(TARIFA|TAR\b|PACOTE( DE)? SERV|IOF|ANUIDADE|MENSALIDADE PACOTE|CESTA DE SERV)/;
const LOAN = /(EMPREST|EMPRÉST|FINANCIAMENTO|CREDIAMIGO|CREDIBAHIA|CONSIGNADO|PARCELA EMPR|PRONAMPE|CAPITAL DE GIRO|OPERACAO DE CREDITO|OPERACAO_CREDITO)/;
// Money in that is plainly a customer paying: card-machine settlements, PIX/TED received, deposits.
const SALE = new RegExp(
  "(PIX RECEB|RECEBIMENTO|REPASSE|MAQUININHA|VENDA|CIELO|STONE|GETNET|PAGSEGURO|PAGBANK|SUMUP|" +
  "INFINITEPAY|MERCADO ?PAGO|DEPOSITO|TED RECEB|TRANSF(ERENCIA)? RECEB|LIQUIDACAO)",
);
const REFUND = /\b(ESTORNO|DEVOLUCAO|DEVOLVIDO|REEMBOLSO|CHARGEBACK)\b/;
// The city sheet's examples, plus common Brazilian personal spending.
const PERSONAL = new RegExp(
  "(SALAO|BELEZA|CABELEIREIR|MANICURE|BARBEARIA|ESCOLA|COLEGIO|MENSALIDADE|FACULDADE|FARMACIA|DROGARIA|" +
  "DROGA ?RAIA|PAGUE ?MENOS|IFOOD|RAPPI|CINEMA|NETFLIX|SPOTIFY|DISNEY|AMAZON PRIME|GLOBOPLAY|STREAMING|" +
  "RESTAURANTE|LANCHONETE|ACADEMIA|SMARTFIT|PLANO DE SAUDE|HAPVIDA|UNIMED|PET ?SHOP|SHOPPING|" +
  "CASAS BAHIA|MAGAZINE|RENNER|RIACHUELO|C&A|\\bUBER\\b|99 ?APP|99POP|ALUGUEL RESID|CONDOMINIO|" +
  "\\bCLARO\\b|\\bVIVO\\b|\\bTIM\\b|\\bOI\\b|\\bBET\\b|APOSTA)",
);

export function plain(text: string | null | undefined): string {
  const ascii = (text || "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
  return ascii.replace(/[^A-Za-z0-9&/\- ]/g, " ").replace(/\s+/g, " ").trim().toUpperCase();
}

/** What the model is asked about: the description without digits (order numbers, dates, card
 * endings), so "IFOOD *PEDIDO 8812" and "IFOOD *PEDIDO 9931" are one question. */
export function llmKey(description: string): string {
  return plain(description).replace(/\d+/g, " ").replace(/\s+/g, " ").trim();
}

// \P{Nd} is Python's \D: it also keeps non-ASCII digits.
export const digits = (text: string | null | undefined): string => (text || "").replace(/\P{Nd}/gu, "");

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

/** Stable id of a line across re-analyses: its upload, bank id or content, and its position
 * among identical lines of the same file. */
export function txId(tx: TxDict, occurrence = 0): string {
  const basis = (["upload_id", "fitid", "date", "amount", "description"] as const)
    .map((k) => (tx[k] ? String(tx[k]) : "")).join("|");
  return sha1(`${basis}|${occurrence}`).slice(0, 12);
}

export function assignIds(transactions: TxDict[]): TxDict[] {
  const seen = new Map<string, number>();
  return transactions.map((tx) => {
    const base = txId(tx);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...tx, id: txId(tx, n) };
  });
}

/** Who owns the business, to recognise transfers to/from them. */
export class Owner {
  first: string;
  last: string;
  cpf: string;
  cnpj: string;

  constructor(fullName = "", cpf = "", cnpj = "") {
    const words = plain(fullName).split(" ").filter(Boolean);
    this.first = words[0] ?? "";
    this.last = words.length > 1 ? words[words.length - 1]! : "";
    this.cpf = digits(cpf);
    this.cnpj = digits(cnpj);
  }

  /** "cpf", "cnpj" or null. */
  matches(tx: TxDict): "cpf" | "cnpj" | null {
    const doc = digits(tx.counterparty_doc);
    if (doc) {
      if (this.cpf && doc === this.cpf) return "cpf";
      if (this.cnpj && doc === this.cnpj) return "cnpj";
      return null;
    }
    const text = plain(`${tx.description ?? ""} ${tx.counterparty_name || ""}`);
    if (this.cpf && digits(text).includes(this.cpf)) return "cpf";
    if (this.cnpj && digits(text).includes(this.cnpj)) return "cnpj";
    const words = text.split(" ");
    if (this.first && this.last && words.includes(this.first) && words.includes(this.last)) return "cpf";
    return null;
  }
}

export function ruleCategory(tx: TxDict, owner: Owner): string | null {
  const amount = Number(tx.amount);
  const text = plain(`${tx.description ?? ""} ${tx.kind || ""}`);
  const who = owner.matches(tx);
  if (who === "cnpj") return "transferencia_propria";
  if (who === "cpf") return amount < 0 ? "retirada" : "transferencia_propria";
  if (REFUND.test(text)) return "estorno";
  if (LOAN.test(text)) return amount < 0 ? "emprestimo_parcela" : "emprestimo_entrada";
  if (amount < 0 && TAX.test(text)) return "imposto";
  if (amount < 0 && FEE.test(text)) return "tarifa";
  if (amount > 0 && SALE.test(text)) return "venda";
  return null;
}

/** Without the model: an inflow that no rule explained is taken as a sale (most money into a
 * MEI's PJ account is), an outflow is personal if it matches the personal list, else business. */
export function keywordCategory(tx: TxDict): string {
  if (Number(tx.amount) >= 0) return "venda";
  return PERSONAL.test(plain(tx.description)) ? "despesa_pessoal" : "despesa_negocio";
}

const CATEGORY_NAMES = Object.keys(CATEGORIES).sort() as [string, ...string[]];
// The model is asked for the strict shape; each item is checked below, so one bad item costs only itself.
const LLM_SCHEMA = lenientSchema(
  z.object({ itens: z.array(z.object({ i: z.number().int(), categoria: z.enum(CATEGORY_NAMES) })) }),
  z.object({ itens: z.array(z.unknown()).default([]) }),
);

const SYSTEM =
  "Você classifica lançamentos do extrato bancário da conta PJ de um microempreendedor (MEI) de Salvador. " +
  "Para cada linha, escolha uma categoria:\n" +
  "- venda: dinheiro de clientes (PIX recebido, maquininha, depósito).\n" +
  "- despesa_negocio: compra de insumos, mercadoria, gás, embalagens, fornecedores, aluguel do ponto, " +
  "manutenção de equipamentos, combustível de entrega — coerente com a atividade do negócio.\n" +
  "- despesa_pessoal: gasto da pessoa ou da família pago pela conta da empresa: salão de beleza, escola, " +
  "mensalidades, farmácia, delivery de comida, cinema, streaming, roupas, academia, contas da casa.\n" +
  "- outro: quando não der para saber.\n" +
  "Use as demais categorias só quando forem evidentes. Considere a atividade do negócio: para uma " +
  "lanchonete, compras em atacadista são do negócio; um restaurante pode ser pessoal. " +
  "Responda só com o JSON pedido, um item por linha, usando o índice i.";

const cacheKey = (model: string, context: string, sign: string, description: string) =>
  sha1(`${model}|${context}|${sign}|${description}`);

type Cached = Record<string, { categoria: string }>;

export interface ClassifyOptions {
  owner: Owner;
  businessContext?: string;
  /** null or undefined: rules and keywords only. */
  llm?: Pick<LLMClient, "chatJson"> | null;
  modelName?: string;
  cacheGet?: (keys: string[]) => Cached | Promise<Cached>;
  cachePut?: (items: Cached) => void | Promise<void>;
  batchSize?: number;
}

/** Returns the transactions with "categoria" and "fonte", and warnings. Transactions need "id".
 * The analyst's re-tags are applied afterwards, by the analysis job. */
export async function classify(transactions: TxDict[], opts: ClassifyOptions): Promise<[TxDict[], string[]]> {
  const { owner, businessContext = "", llm = null, modelName = "", cacheGet, cachePut, batchSize = 60 } = opts;
  const warnings: string[] = [];
  const out: TxDict[] = [];
  // (sign, plain description) -> indexes in out
  const pending = new Map<string, { sign: string; desc: string; indexes: number[] }>();
  for (const original of transactions) {
    const tx = { ...original };
    const cat = ruleCategory(tx, owner);
    if (cat) {
      tx.categoria = cat;
      tx.fonte = "regra";
    } else {
      const sign = Number(tx.amount) >= 0 ? "+" : "-";
      const desc = llmKey(tx.description ?? "");
      const k = `${sign}\0${desc}`;
      if (!pending.has(k)) pending.set(k, { sign, desc, indexes: [] });
      pending.get(k)!.indexes.push(out.length);
    }
    out.push(tx);
  }

  const labels = new Map<string, string>();
  if (pending.size && llm) {
    const keys = new Map([...pending].map(([k, p]) => [k, cacheKey(modelName, businessContext, p.sign, p.desc)]));
    const cached = cacheGet ? await cacheGet([...keys.values()]) : {};
    for (const [k, ck] of keys) if (cached[ck]) labels.set(k, cached[ck].categoria);
    const todo = [...pending.keys()].filter((k) => !labels.has(k));
    const fresh: Cached = {};
    try {
      for (let start = 0; start < todo.length; start += batchSize) {
        const batch = todo.slice(start, start + batchSize);
        const lines = batch.map((k, i) => `${i}: [${pending.get(k)!.sign}] ${pending.get(k)!.desc}`).join("\n");
        const user = `Atividade do negócio: ${businessContext || "não informada"}\n` +
          "Lançamentos ([+] entrada, [-] saída):\n" + lines;
        const reply = await llm.chatJson(SYSTEM, user, LLM_SCHEMA);
        for (const item of reply.itens) {
          const { i, categoria } = (item ?? {}) as { i?: unknown; categoria?: unknown };
          const k = Number.isInteger(i) ? batch[i as number] : undefined;
          if (k !== undefined && typeof categoria === "string" && Object.hasOwn(CATEGORIES, categoria)) {
            labels.set(k, categoria);
            fresh[keys.get(k)!] = { categoria };
          }
        }
      }
    } catch { // any LLM failure falls back to keywords
      warnings.push("O modelo local não respondeu; parte dos lançamentos foi classificada por palavras-chave.");
    }
    if (cachePut && Object.keys(fresh).length) await cachePut(fresh);
  }

  for (const [k, { indexes }] of pending) {
    for (const idx of indexes) {
      const tx = out[idx]!;
      let cat: string | null | undefined = labels.get(k);
      // Guard against a label that contradicts the direction of the money.
      const amount = Number(tx.amount);
      if (cat && ((amount >= 0 && !INFLOW.has(cat)) || (amount < 0 && !OUTFLOW.has(cat)))) cat = null;
      if (cat) {
        tx.categoria = cat;
        tx.fonte = "llm";
      } else {
        tx.categoria = keywordCategory(tx);
        tx.fonte = "palavra-chave";
      }
    }
  }
  if (pending.size && !llm) {
    warnings.push("Modelo local indisponível: lançamentos classificados por regras e palavras-chave.");
  }
  return [out, warnings];
}
