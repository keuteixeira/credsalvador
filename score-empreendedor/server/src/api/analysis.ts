// The routes that run the score, the CNPJ and Instagram lookups and the analysis job (the rest of
// backend/api/main.py). Registered before the other plugins: in Python POST /submissions comes first,
// and the `Allow` header of a 405 names the first route on that path.

import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import * as business from "../analysis/business.ts";
import { CATEGORIES } from "../analysis/classify.ts";
import * as job from "../analysis/job.ts";
import * as cnpjMod from "../cnpj.ts";
import { sqliteCache } from "../db/caches.ts";
import type { Db } from "../db/database.ts";
import * as models from "../db/models.ts";
import { pyStrip } from "../statements/model.ts";
import { type Obj } from "../py.ts";
import { D2_LEVELS, FACTORS } from "../score/config.ts";
import * as social from "../social.ts";
import * as storage from "../storage.ts";
import { HttpError, pyDict, pyFloatOrNull, pyString } from "./compat.ts";
import { localDate, withDb, withDbAsync, type ApiContext } from "./context.ts";
import { withAnswers } from "./submissions.ts";

const SubmissionIn = z.object({
  // The request's answers (sections A–C), as the frontend validated them.
  answers: pyDict(1),
  // Ties the files uploaded while filling the form to this request.
  draft_id: z.string().nullish(),
});

const OverrideIn = z.object({
  factor: z.string(),
  score: pyFloatOrNull({ ge: 0, le: 5 }).optional(), // null = back to the automatic value
  reason: pyString({ min: 3, max: 1000 }),
});

const RetagIn = z.object({ category: z.string() });

/** What the applicant sees: the overall and per-area scores, which factors are still with the
 * analyst, and a plain line per area. No evidence texts (they quote the statement). */
export function publicScore(score: Record<string, unknown>) {
  return {
    overall_0_100: score.overall_0_100,
    complete: score.complete,
    dimensions: score.dimensions,
    pending: [...(score.missing as string[])],
    config_version: score.config_version,
  };
}

export const analysisRoutes: FastifyPluginAsync<ApiContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  /** `lookup` with the 404 / 503 the form expects. */
  async function lookupCnpj(db: Db, cnpj: string) {
    try {
      return await cnpjMod.lookup(cnpj, { cache: sqliteCache(db, "cnpj_cache"), now: ctx.now() });
    } catch (e) {
      if (e instanceof cnpjMod.CNPJNotFound) throw new HttpError(404, "CNPJ não encontrado.");
      if (e instanceof cnpjMod.CNPJLookupFailed) throw new HttpError(503, "Consulta ao CNPJ indisponível.");
      throw e;
    }
  }

  r.post("/submissions", { schema: { body: SubmissionIn } }, async (request, reply) => {
    const { answers, draft_id: draftId } = request.body;
    const id = ctx.newId();
    if (draftId) {
      try {
        storage.checkDraftId(draftId);
      } catch (e) {
        if (e instanceof storage.UploadRejected) throw new HttpError(422, e.message);
        throw e;
      }
    }
    const now = ctx.now();
    // The preliminary score uses the draft's files, so it is computed before they move to the request.
    const preliminary = await withDbAsync(ctx, (db) => job.preliminaryScore(db, answers as Obj, draftId, localDate(now), now));
    withDb(ctx, (db) => models.createSubmission(db, id, JSON.stringify(answers), draftId ?? null, now));
    reply.send({ id, score: publicScore(preliminary) });
    ctx.startAnalysis(id); // after the response: the analysis can take a while
    return reply;
  });

  r.get("/cnpj/:cnpj", async (request) => {
    const { cnpj } = request.params as { cnpj: string };
    return withDbAsync(ctx, (db) => lookupCnpj(db, cnpj));
  });

  // What the business is registered to do, in plain Portuguese and in the first person (local LLM;
  // CNAE text without it). The form calls it only after the applicant confirms the activity.
  r.get("/cnpj/:cnpj/descricao", async (request) => {
    const { cnpj } = request.params as { cnpj: string };
    return withDbAsync(ctx, async (db) => {
      const data = await lookupCnpj(db, cnpj);
      return business.describe(data as never, await ctx.llm(), {
        cacheGet: (keys) => models.llmCacheGet(db, keys) as Record<string, never>,
        cachePut: (items) => models.llmCachePut(db, items),
      });
    });
  });

  // What the form shows under the Instagram link: enough for the applicant to recognise the profile
  // and see what counts (followers, recent posts). Cached; the analysis reuses it.
  r.get("/social/instagram/:handle", async (request) => {
    const { handle } = request.params as { handle: string };
    const clean = social.instagramHandle(handle);
    if (!clean) throw new HttpError(400, "Perfil inválido.");
    const now = ctx.now();
    return withDbAsync(ctx, async (db) => {
      const opts = { cache: sqliteCache<Obj>(db, "social_cache"), now };
      if (!social.available() && !(await social.cachedInstagram(clean, opts))) throw new HttpError(503, "Consulta ao Instagram indisponível.");
      let ig: Obj;
      try {
        ig = await social.instagram(clean, opts);
      } catch (e) {
        if (e instanceof social.SocialUnavailable) throw new HttpError(404, "Não encontramos esse perfil.");
        throw e;
      }
      return Object.fromEntries(["handle", "full_name", "followers", "posts_count", "private", "business_account", "last_post", "posts_last_28_days"]
        .map((k) => [k, ig[k] ?? null]));
    });
  });

  r.get("/requests/:request_id", async (request) => {
    const { request_id } = request.params as { request_id: string };
    return withDb(ctx, (db) => {
      const row = models.getSubmission(db, request_id);
      if (!row) throw new HttpError(404, "request not found");
      withAnswers(row);
      row.analysis = models.getAnalysis(db, request_id) ?? null;
      row.uploads = models.requestUploads(db, request_id).map((u) => ({ id: u.id, field_id: u.field_id, filename: u.filename, size: u.size, created_at: u.created_at }));
      row.override_history = models.factorOverrideHistory(db, request_id);
      row.categories = CATEGORIES;
      row.d2_levels = D2_LEVELS.map(([score, label]) => ({ score, label }));
      return row;
    });
  });

  r.post("/requests/:request_id/reanalyse", async (request, reply) => {
    const { request_id } = request.params as { request_id: string };
    if (!withDb(ctx, (db) => models.getSubmission(db, request_id))) throw new HttpError(404, "request not found");
    reply.send({ status: "running" });
    ctx.startAnalysis(request_id);
    return reply;
  });

  r.post("/requests/:request_id/overrides", { schema: { body: OverrideIn } }, async (request) => {
    const { request_id } = request.params as { request_id: string };
    const body = request.body;
    return withDb(ctx, (db) => {
      if (!models.getSubmission(db, request_id)) throw new HttpError(404, "request not found");
      if (!Object.hasOwn(FACTORS, body.factor)) throw new HttpError(400, "unknown factor");
      models.addFactorOverride(db, request_id, body.factor, body.score ?? null, pyStrip(body.reason), ctx.now());
      const result = job.recompute(db, request_id, ctx.now());
      return { score: result ? result.score : null };
    });
  });

  r.patch("/requests/:request_id/transactions/:tx_id", { schema: { body: RetagIn } }, async (request) => {
    const { request_id, tx_id } = request.params as { request_id: string; tx_id: string };
    const { category } = request.body;
    if (!Object.hasOwn(CATEGORIES, category)) throw new HttpError(400, "unknown category");
    return withDb(ctx, (db) => {
      const analysis = models.getAnalysis(db, request_id);
      const result = analysis?.result as Obj | null | undefined;
      const txs = ((result?.statement as Obj | undefined)?.transactions as { id: string }[] | undefined) ?? [];
      if (!txs.some((t) => t.id === tx_id)) throw new HttpError(404, "transaction not found");
      models.addTransactionOverride(db, request_id, tx_id, category, ctx.now());
      const after = job.recompute(db, request_id, ctx.now());
      // Python indexes the result here: a re-analysis still running (no result to recompute) is a 500.
      if (!after) throw new Error("no analysis result to recompute");
      return { score: after.score, stats: (after.statement as Obj).stats };
    });
  });
};
