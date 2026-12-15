// The automatic analysis of one request, run in the background after it is sent (port of
// backend/analysis/job.py; its docstring has the full picture):
//
//   CNPJ (cached lookup) → statement files (already read at upload time) → merge + coverage
//   → classify lines (rules, then the local LLM) → statistics → score → LLM summary.
//
// Re-running is cheap and safe: the analyst's corrections live in their own tables and are applied on
// top every time. `recompute()` redoes only the cheap part (categories, statistics, score) after a
// correction, without calling the CNPJ service or the LLM.
//
// The clock is an input: `now` stamps the CNPJ lookup and the social checks, `today` fixes which months
// count (default: the day the request was sent, in Salvador's time zone).

import * as cnpjMod from "../cnpj.ts";
import { sqliteCache } from "../db/caches.ts";
import { getConnection, type Db } from "../db/database.ts";
import * as models from "../db/models.ts";
import { defaultClient, type LLMClient } from "../llm.ts";
import { get, pyStamp, pyStr, truthy, type Obj } from "../py.ts";
import { CONFIG_VERSION } from "../score/config.ts";
import { parseBrl, score as computeScore, type Override } from "../score/compute.ts";
import { gatherSocial, socialFlags } from "../social.ts";
import { expectedMonths, mergeStatements } from "../statements/merge.ts";
import { transactionToDict } from "../statements/model.ts";
import * as business from "./business.ts";
import { Owner, assignIds, classify, type TxDict } from "./classify.ts";
import { summariseFlows } from "./flows.ts";
import { compute } from "./stats.ts";
import { statementCoverage, statementFiles } from "./stored.ts";
import { summarise } from "./summary.ts";

export { STATEMENT_FIELD, parseFromJson, parseToJson, statementFiles } from "./stored.ts";

export type Llm = Pick<LLMClient, "chatJson"> & { model?: string };
export interface JobOptions {
  /** A client, null for rules-only, "default" for whatever `defaultClient()` finds, or a function that finds one. */
  llm?: Llm | null | "default" | (() => Promise<Llm | null>);
  /** The clock, read when each step needs it (so `finished_at` is the real finish time). */
  now?: () => Date;
  today?: string;
}
type Log = { error(err: unknown, msg: string): void };

const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : pyStr(v));

/** Money in/out for C2. A statement that was read but has no lines is "no movement" (C2 = 0), which
 * is not the same as no statement at all (C2 neutral). */
export function statementFlows(files: Obj[], merged: TxDict[], today: string): Obj {
  const flows = summariseFlows(merged, today) as Obj;
  if (!flows.disponivel && files.some((f) => f.status === "ok" || f.status === "empty")) return { disponivel: false, sem_movimento: true };
  return flows;
}

const mergedOf = (parsed: Parameters<typeof mergeStatements>[0]): TxDict[] => (parsed.length ? mergeStatements(parsed).map(transactionToDict) : []);

/** The score shown to the applicant at the end of the form: same rules as the analysis, from the CNPJ
 * (cached lookup) and the statement files already read, without the LLM. D2 waits for the analyst. */
export async function preliminaryScore(db: Db, answers: Obj, draftId: string | null | undefined, today: string, now: Date = new Date()) {
  let cnpjData: Obj | null = null;
  try {
    cnpjData = await cnpjMod.lookup(str(answers.cnpj), { cache: sqliteCache(db, "cnpj_cache"), now });
  } catch (e) {
    if (!(e instanceof cnpjMod.CNPJNotFound || e instanceof cnpjMod.CNPJLookupFailed)) throw e;
  }
  const uploads = draftId ? models.draftUploads(db, draftId) : [];
  const { files, parsed } = statementFiles(uploads);
  const social = await gatherSocial(answers, cnpjData, { fetch: false, cache: sqliteCache(db, "social_cache"), now });
  return computeScore(answers, cnpjData, statementFlows(files, mergedOf(parsed), today), today, undefined, social);
}

/** Which months count as "the last three closed" is fixed by when the request was sent (UTC-3). */
export function submissionDay(request: Obj): string {
  const stamp = pyStamp(str(request.created_at).replace(/Z$/, "+00:00"));
  if (!stamp) throw new Error(`unreadable created_at: ${request.created_at}`);
  return new Date(stamp.us / 1000 - 3 * 3_600_000).toISOString().slice(0, 10);
}

export function businessContext(answers: Obj, cnpjData: Obj | null): string {
  const parts: string[] = [];
  const cnae = get(get(cnpjData, "cnae_principal"), "descricao");
  if (truthy(cnae)) parts.push(`CNAE: ${pyStr(cnae)}`);
  if (truthy(answers.products_services)) parts.push(`Produtos/serviços: ${Array.from(pyStr(answers.products_services)).slice(0, 300).join("")}`);
  return parts.join(". ");
}

// ---- the analysis ---------------------------------------------------------------------------

/** Categories (with the analyst's re-tags), statistics and score from what `result` holds. */
function finish(db: Db, request: Obj, result: Obj, today: string): Obj {
  const answers = JSON.parse(request.answers_json as string) as Obj;
  const id = request.id as string;
  const retags = models.transactionOverrides(db, id);
  const statement = result.statement as Obj;
  const txs = (statement.transactions as TxDict[]).map((tx) => (Object.hasOwn(retags, tx.id!) ? { ...tx, categoria: retags[tx.id!]!, fonte: "analista" } : tx));
  statement.transactions = txs;
  statement.stats = txs.length
    ? compute(txs, { today, statedBalances: statement.stated_balances as [string, string][], loanAmount: parseBrl(answers.loan_amount) })
    : { disponivel: false };
  result.score = computeScore(answers, result.cnpj as Obj | null, statement.flows as Obj | null, today,
    models.factorOverrides(db, id) as unknown as Record<string, Override>, result.social as Obj | null);
  return result;
}

export async function analyse(db: Db, requestId: string, { llm = null, now = new Date(), today }: { llm?: Llm | null; now?: Date; today?: string } = {}): Promise<Obj> {
  const request = models.getSubmission(db, requestId);
  if (!request) throw new Error(`KeyError: ${requestId}`);
  const answers = JSON.parse(request.answers_json as string) as Obj;
  today ??= submissionDay(request);
  const flags: string[] = [];

  // CNPJ
  let cnpjData: cnpjMod.CnpjData | null = null;
  let cnpjError: string | null = null;
  try {
    cnpjData = await cnpjMod.lookup(str(answers.cnpj), { cache: sqliteCache(db, "cnpj_cache"), now });
    flags.push(...cnpjMod.flags(cnpjData, str(answers.full_name), str(answers.cpf)));
  } catch (e) {
    if (e instanceof cnpjMod.CNPJNotFound) cnpjError = "CNPJ não encontrado na base da Receita.";
    else if (e instanceof cnpjMod.CNPJLookupFailed) cnpjError = "Não foi possível consultar o CNPJ agora (dados não verificados).";
    else throw e;
  }
  if (cnpjError) flags.push(cnpjError);

  // Statement
  const { files, parsed } = statementFiles(models.requestUploads(db, requestId));
  const coverage = statementCoverage(parsed, expectedMonths(today, 3));
  const warnings = files.flatMap((f) => (f.warnings as string[] | undefined) ?? []);
  const missing = coverage.filter((c) => !c.covered).map((c) => c.label);
  if (answers.has_business_bank_account === "sim") {
    if (!files.length) flags.push("Nenhum extrato anexado.");
    else if (missing.length) flags.push(`Extrato sem cobertura completa de: ${missing.join(", ")}.`);
  }
  const merged = mergedOf(parsed);
  const owner = new Owner(str(answers.full_name), str(answers.cpf), str(answers.cnpj));
  const context = businessContext(answers, cnpjData);
  const cacheGet = (keys: string[]) => models.llmCacheGet(db, keys) as Record<string, never>;
  const cachePut = (items: Record<string, unknown>) => models.llmCachePut(db, items);
  const [classified, classWarnings] = await classify(assignIds(merged), { owner, businessContext: context, llm, modelName: llm?.model ?? "", cacheGet, cachePut });
  const stated = parsed.flatMap((p) => p.balances.map(([d, v]) => [d, v.toFixed(2)]));
  const social = await gatherSocial(answers, cnpjData, { fetch: true, cache: sqliteCache(db, "social_cache"), now });
  flags.push(...socialFlags(social, now));
  // The plain-words description is only written once the applicant confirmed the activity.
  const description = cnpjData && business.CONFIRMED.includes(answers.cnae_match as string)
    ? await business.describe(cnpjData as never, llm, { cacheGet, cachePut: cachePut as never })
    : null;

  const result: Obj = {
    today,
    cnpj: cnpjData,
    cnpj_error: cnpjError,
    cnpj_descricao: description,
    social,
    flags,
    llm: { used: llm !== null, model: llm?.model ?? null },
    statement: {
      files,
      coverage,
      warnings: [...warnings, ...classWarnings],
      transactions: classified,
      stated_balances: stated,
      // The same in/out series the applicant saw in the form; C2 is computed from it.
      flows: statementFlows(files, merged, today),
    },
  };
  finish(db, request, result, today);
  result.summary = await summarise((result.statement as Obj).stats as never, context, llm);
  return result;
}

/** Runs one analysis and stores it; never throws (errors are stored for the analyst). */
export async function run(dbPath: string, requestId: string, { llm = "default", now: clock = () => new Date(), ...rest }: JobOptions = {}, log?: Log): Promise<void> {
  try {
    const db = getConnection(dbPath);
    try {
      models.startAnalysis(db, requestId, clock());
      let client: Llm | null = null;
      try {
        // Inside the try: a client that can't be built is an analysis error the analyst sees, not a job stuck on "running".
        client = llm === "default" ? await defaultClient() : typeof llm === "function" ? await llm() : llm;
        const result = await analyse(db, requestId, { llm: client, now: clock(), today: rest.today });
        models.finishAnalysis(db, requestId, { result, configVersion: CONFIG_VERSION, llmModel: client?.model ?? null, now: clock() });
      } catch (e) {
        log?.error(e, `analysis of ${requestId} failed`);
        const name = e instanceof Error ? e.constructor.name : typeof e;
        models.finishAnalysis(db, requestId, { result: null, configVersion: CONFIG_VERSION, llmModel: null, error: `${name}: ${e instanceof Error ? e.message : String(e)}`, now: clock() });
      }
    } finally {
      db.close();
    }
  } catch (e) { // the database itself is gone: nothing to store the error in
    log?.error(e, `analysis of ${requestId} could not run`);
  }
}

/** Marks the analysis as running now (so a read right after the response says so), then runs it.
 * The returned promise never rejects; callers let it go (the server tracks it, see api/context.ts). */
export function start(dbPath: string, requestId: string, opts: JobOptions = {}, log?: Log): Promise<void> {
  try {
    const db = getConnection(dbPath);
    try {
      models.startAnalysis(db, requestId, opts.now?.());
    } finally {
      db.close();
    }
  } catch (e) {
    log?.error(e, `analysis of ${requestId} could not start`);
    return Promise.resolve();
  }
  return run(dbPath, requestId, opts, log);
}

/** After an analyst's correction: re-apply corrections to the stored analysis. */
export function recompute(db: Db, requestId: string, now: Date = new Date()): Obj | null {
  const analysis = models.getAnalysis(db, requestId);
  // While a re-analysis runs, its result will apply the new correction anyway; finishing the old
  // result here would mark the analysis "done" too early.
  if (!analysis || !analysis.result || analysis.status === "running") return null;
  const request = models.getSubmission(db, requestId)!;
  const result = finish(db, request, analysis.result as Obj, (analysis.result as Obj).today as string);
  models.finishAnalysis(db, requestId, { result, configVersion: CONFIG_VERSION, llmModel: analysis.llm_model as string | null, now });
  return result;
}
