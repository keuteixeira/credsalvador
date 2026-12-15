// CNPJ lookup: public Receita Federal data that fills the business section and the formalisation
// factors (B1 age, B2 CNAE, B3 situação) without asking for the cartão CNPJ (port of backend/cnpj.py).
//
// Sources, in order: BrasilAPI, then minhareceita.org. Only the CNPJ number leaves the machine, and
// it is public business data. Results are cached for a week. The fictional fixtures in
// demo/cnpj_fixtures.json are served with CNPJ_FIXTURES=1 (the laptop demo: fixtures first, then the
// real lookup for any other CNPJ) or CNPJ_OFFLINE=1 (tests and seeding: fixtures only, nothing goes out).
//
// Python-isms kept on purpose: the number is only checked for having 14 digits (no check-digit rule);
// a 200 whose body is not JSON raises (it is neither "not found" nor "lookup failed"); redirects are
// not followed (httpx's default), so a 3xx counts as a failed source.

import { existsSync, readFileSync } from "node:fs";
import { isFresh, type Cache } from "./cache.ts";
import { get, has, isObj, pyFromIso, pyIsoUtc, pyStr, pyStrOrEmpty, truthy, type Obj } from "./py.ts";

export const SOURCES = [
  ["brasilapi", "https://brasilapi.com.br/api/cnpj/v1/{cnpj}"],
  ["minhareceita", "https://minhareceita.org/{cnpj}"],
] as const;
const FIXTURES = new URL("./demo/cnpj_fixtures.json", import.meta.url);
const TIMEOUT_MS = 10_000; // httpx's 10 s applies to each of connect/read/write; this is one deadline for the whole call
const SALVADOR = ["SALVADOR", "BA"] as const;

export class CNPJNotFound extends Error {}
/** Every source failed (network, rate limit): the form carries on and the analyst sees "não verificado". */
export class CNPJLookupFailed extends Error {}

export type CnpjData = Obj & { cnpj: string; fonte: string };

/** re.sub(r"\D", "", value): Python's \D keeps every Unicode decimal digit, not just 0-9. */
export const digits = (value: string | null | undefined): string => (value || "").replace(/\P{Nd}/gu, "");

const offline = () => process.env.CNPJ_OFFLINE === "1";
const fixturesFirst = () => offline() || process.env.CNPJ_FIXTURES === "1";

/** The fields the form and the score use, in one shape whatever the source. */
export function normalise(raw: unknown, source: string): CnpjData {
  if (!isObj(raw)) throw new TypeError("CNPJ response is not a JSON object");
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const secundarios = list(raw.cnaes_secundarios)
    .filter((c) => truthy(get(c, "codigo")))
    .map((c) => ({ codigo: pyStr(get(c, "codigo")), descricao: get(c, "descricao") ?? null }));
  const orNull = (v: unknown) => (truthy(v) ? v : null);
  return {
    cnpj: digits(raw.cnpj === undefined ? "" : pyStr(raw.cnpj)).padStart(14, "0"),
    razao_social: raw.razao_social ?? null,
    nome_fantasia: orNull(raw.nome_fantasia),
    situacao: pyStrOrEmpty(raw.descricao_situacao_cadastral).toUpperCase() || null,
    situacao_motivo: orNull(raw.descricao_motivo_situacao_cadastral),
    situacao_data: raw.data_situacao_cadastral ?? null,
    data_inicio_atividade: raw.data_inicio_atividade ?? null,
    cnae_principal: { codigo: pyStrOrEmpty(raw.cnae_fiscal), descricao: raw.cnae_fiscal_descricao ?? null },
    cnaes_secundarios: secundarios,
    mei: truthy(raw.opcao_pelo_mei),
    simples: truthy(raw.opcao_pelo_simples),
    porte: raw.porte ?? null,
    natureza_juridica: raw.natureza_juridica ?? null,
    municipio: raw.municipio ?? null,
    uf: raw.uf ?? null,
    bairro: raw.bairro ?? null,
    socios: list(raw.qsa).map((s) => get(s, "nome_socio")).filter(truthy),
    fonte: source,
  } as CnpjData;
}

function fixture(cnpj: string): CnpjData | null {
  if (!existsSync(FIXTURES)) return null;
  const data = JSON.parse(readFileSync(FIXTURES, "utf8")) as Obj;
  return has(data, cnpj) && truthy(data[cnpj]) ? normalise(data[cnpj], "demo") : null;
}

async function fetchCnpj(cnpj: string): Promise<CnpjData> {
  let lastError = "";
  for (const [name, url] of SOURCES) {
    let status: number, body: string;
    try {
      const resp = await fetch(url.replace("{cnpj}", cnpj), {
        headers: { "User-Agent": "credsalvador-prototipo" },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      [status, body] = [resp.status, await resp.text()];
    } catch (e) {
      lastError = String(e);
      continue;
    }
    if (status === 404) throw new CNPJNotFound(cnpj);
    if (status === 200) return normalise(JSON.parse(body), name);
    lastError = `${name}: HTTP ${status}`;
  }
  throw new CNPJLookupFailed(lastError);
}

export interface LookupOptions {
  cache?: Cache<CnpjData>;
  refresh?: boolean;
  /** The clock, for `consultado_em` and the cache's age. */
  now?: Date;
}

/** Normalised CNPJ data plus `consultado_em`. Throws CNPJNotFound or CNPJLookupFailed. */
export async function lookup(value: string, { cache, refresh = false, now = new Date() }: LookupOptions = {}): Promise<CnpjData> {
  const cnpj = digits(value);
  if (Array.from(cnpj).length !== 14) throw new CNPJNotFound(value);
  if (fixturesFirst()) {
    const found = fixture(cnpj);
    if (found) return { ...found, consultado_em: pyIsoUtc(now) };
    if (offline()) throw new CNPJNotFound(cnpj);
  }
  if (cache && !refresh) {
    const row = await cache.get(cnpj);
    if (row && isFresh(row.fetchedAt, now)) return { ...row.data, consultado_em: row.fetchedAt };
  }
  const data = await fetchCnpj(cnpj);
  const stamp = pyIsoUtc(now);
  await cache?.put(cnpj, stamp, data);
  return { ...data, consultado_em: stamp };
}

// ---- checks shown to the analyst (flags, never automatic refusals) ---------------------------

/** NFKD, ASCII only, letters and digits, single spaces, upper case. */
function plain(text: unknown): string {
  const t = (typeof text === "string" ? text : "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
  return t.replace(/[^A-Za-z0-9 ]/g, " ").replace(/ +/g, " ").trim().toUpperCase();
}

/** Whole months from the start date to `today` ("YYYY-MM-DD"); null with no (or an unreadable) start date. */
export function monthsActive(data: Obj, today: string): number | null {
  const start = typeof data.data_inicio_atividade === "string" ? pyFromIso(data.data_inicio_atividade) : null;
  const now = pyFromIso(today);
  if (!start || !now) return null;
  const [sy, sm, sd] = [+start.slice(0, 4), +start.slice(5, 7), +start.slice(8)];
  const [ty, tm, td] = [+now.slice(0, 4), +now.slice(5, 7), +now.slice(8)];
  return (ty - sy) * 12 + (tm - sm) - (td < sd ? 1 : 0);
}

/**
 * Does the applicant look like the CNPJ's holder? A MEI's razão social is usually "NOME DA PESSOA
 * 12345678900" (name + CPF); ME/EPP list partners in the QSA. null when there is nothing to compare.
 */
export function holderMatches(data: Obj, fullName: string, cpf: string): boolean | null {
  const name = plain(fullName);
  if (!name) return null;
  const razaoText = typeof data.razao_social === "string" ? data.razao_social : "";
  if (cpf && digits(cpf) && digits(razaoText).includes(digits(cpf))) return true;
  const socios = Array.isArray(data.socios) ? data.socios : [];
  const words = name.split(" ");
  const [first, last] = [words[0]!, words.at(-1)!];
  return [plain(razaoText), ...socios.map(plain)].some((c) => {
    const w = c.split(" ");
    return c !== "" && w.includes(first) && w.includes(last);
  });
}

/** Things the analyst should look at. Portuguese, short. */
export function flags(data: Obj, fullName = "", cpf = ""): string[] {
  const out: string[] = [];
  if (truthy(data.situacao) && data.situacao !== "ATIVA") {
    const motivo = truthy(data.situacao_motivo) ? ` (${pyStr(data.situacao_motivo)})` : "";
    out.push(`Situação cadastral ${pyStr(data.situacao)}${motivo}.`);
  }
  const upper = (v: unknown) => pyStrOrEmpty(v).toUpperCase();
  if (upper(data.municipio) !== SALVADOR[0] || upper(data.uf) !== SALVADOR[1]) {
    out.push(`CNPJ registrado em ${truthy(data.municipio) ? pyStr(data.municipio) : "?"}/${truthy(data.uf) ? pyStr(data.uf) : "?"}, fora de Salvador.`);
  }
  if (holderMatches(data, fullName, cpf) === false) {
    out.push("O nome de quem pede não aparece na razão social nem no quadro de sócios.");
  }
  return out;
}
