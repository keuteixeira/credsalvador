// A plain-language description of what the business is registered to do, from its CNPJ (port of
// backend/analysis/business.py; see the Python docstring for why).
//
// CNAE descriptions are written for the tax system, so the model rewrites the registered
// activities in everyday Portuguese, in the first person, as a starting point for the applicant's
// own description. It only sees the CNAE texts. Cached per CNPJ and set of CNAEs. Without the
// model, the main CNAE text is used as is.

import { createHash } from "node:crypto";
import { z } from "zod";
import { lenientSchema, type LLMClient } from "../llm.ts";

// The model is asked for at most 260 characters; a longer reply is cut to 300 below, not rejected.
const SCHEMA = lenientSchema(z.object({ resumo: z.string().max(260) }), z.object({ resumo: z.unknown() }));

const PROMPT_VERSION = "4";

/** B2 answers after which the description is written: the applicant recognised the activity. */
export const CONFIRMED = ["sim", "em_parte"];

const SYSTEM =
  "Você escreve, em português simples e em primeira pessoa, uma descrição curta da empresa de um " +
  "microempreendedor, como se fosse a própria pessoa contando o que faz, a partir das atividades da " +
  "empresa. É um rascunho que ela vai conferir e corrigir. Use só as atividades " +
  "informadas; não invente produtos, clientes, tamanho, tempo de negócio nem qualidade. Uma ou duas frases, " +
  "juntando atividades parecidas, começando por um verbo ('Vendo', 'Faço', 'Ofereço', 'Trabalho com'). " +
  "Sem códigos e sem jargão ('preponderantemente', 'não especificados anteriormente', " +
  "'similares').\n" +
  "Exemplo: atividades 'Fornecimento de alimentos preparados preponderantemente para consumo domiciliar' e " +
  "'Lanchonetes, casas de chá, de sucos e similares' → 'Vendo comida pronta para levar para casa, como " +
  "marmitas, e também lanches e sucos.'";

interface Cnae { codigo?: string | number | null; descricao?: string | null }
export interface CnpjData {
  cnpj?: string;
  cnae_principal?: Cnae | null;
  cnaes_secundarios?: Cnae[] | null;
  [key: string]: unknown;
}
export interface Description { resumo: string; fonte: "llm" | "cnae" }

function activities(cnpj: CnpjData): string[] {
  const main = cnpj.cnae_principal?.descricao;
  const others = (cnpj.cnaes_secundarios ?? []).map((c) => c.descricao);
  return [main, ...others].filter((a): a is string => !!a);
}

export function cacheKey(cnpj: CnpjData, model: string): string {
  const codes = [cnpj.cnae_principal?.codigo, ...(cnpj.cnaes_secundarios ?? []).map((c) => c.codigo)];
  const basis = `descricao|v${PROMPT_VERSION}|${model}|${cnpj.cnpj}|${codes.map((c) => c ?? "None").join(",")}`;
  return createHash("sha1").update(basis).digest("hex");
}

type Cached = Record<string, Description>;

export async function describe(
  cnpj: CnpjData,
  llm: Pick<LLMClient, "chatJson"> & { model?: string } | null,
  opts: { cacheGet?: (keys: string[]) => Cached | Promise<Cached>; cachePut?: (items: Cached) => void | Promise<void> } = {},
): Promise<Description> {
  const acts = activities(cnpj);
  const fallback: Description = { resumo: acts[0] ?? "", fonte: "cnae" };
  if (!llm || !acts.length) return fallback;
  const key = cacheKey(cnpj, llm.model ?? "");
  if (opts.cacheGet) {
    const hit = (await opts.cacheGet([key]))[key];
    if (hit) return hit;
  }
  const user = "Atividades da empresa (a primeira é a principal):\n" + acts.slice(0, 8).map((a) => `- ${a}`).join("\n");
  let reply;
  try {
    reply = await llm.chatJson(SYSTEM, user, SCHEMA);
  } catch { // the plain description is optional
    return fallback;
  }
  const resumo = String(reply.resumo || "").split(/\s+/).filter(Boolean).join(" ").slice(0, 300);
  if (!resumo) return fallback;
  const out: Description = { resumo, fonte: "llm" };
  if (opts.cachePut) await opts.cachePut({ [key]: out });
  return out;
}
