// Submissions, the analyst's list of requests and the LLM status (the routes of backend/api/main.py
// that need no score, CNPJ or social module).

import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import * as models from "../db/models.ts";
import { ollamaAvailable } from "../llm.ts";
import { HttpError } from "./compat.ts";
import { withDb, type ApiContext } from "./context.ts";

/** A stored row with `answers_json` decoded into `answers` (last key, like the Python row). */
export function withAnswers(row: models.Row): models.Row {
  const json = row.answers_json as string;
  delete row.answers_json;
  row.answers = JSON.parse(json);
  return row;
}

const OutcomeIn = z.object({
  window: z.string(), // "12mo" | "24mo": see db/models.ts recordOutcome
  status: z.string(),
});

export const submissionRoutes: FastifyPluginAsync<ApiContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get("/submissions/:submission_id", async (request) => {
    const { submission_id } = request.params as { submission_id: string };
    const row = withDb(ctx, (db) => models.getSubmission(db, submission_id));
    if (!row) throw new HttpError(404, "submission not found");
    return withAnswers(row);
  });

  r.get("/submissions", async () => ({ submissions: withDb(ctx, (db) => models.listSubmissions(db)).map(withAnswers) }));

  // Reserved for the future labeled-outcome follow-up (12/24-month repayment status) described in
  // salvador/credit-scoring-without-training-data.md. Not called by the questionnaire flow itself.
  r.post("/submissions/:submission_id/outcome", { schema: { body: OutcomeIn } }, async (request) => {
    const { submission_id } = request.params as { submission_id: string };
    const { window, status } = request.body;
    withDb(ctx, (db) => {
      if (!models.getSubmission(db, submission_id)) throw new HttpError(404, "submission not found");
      if (window !== "12mo" && window !== "24mo") throw new HttpError(400, "window must be '12mo' or '24mo'");
      models.recordOutcome(db, submission_id, window, status);
    });
    return { status: "ok" };
  });

  r.get("/llm/status", async () => {
    const model = process.env.LLM_MODEL || "gemma4:12b-mlx"; // as the Python OllamaClient reads it
    return { model, available: process.env.LLM_DISABLED !== "1" && (await ollamaAvailable()) };
  });

  r.get("/requests", async () => ({
    requests: withDb(ctx, (db) =>
      models.listSubmissions(db).map((row) => {
        const answers = JSON.parse(row.answers_json as string) as Record<string, unknown>;
        const analysis = models.getAnalysis(db, row.id as string);
        const result = analysis?.result as { score?: Record<string, unknown>; flags?: unknown[] } | null | undefined;
        const score = result?.score ?? {};
        return {
          id: row.id,
          created_at: row.created_at,
          name: answers.full_name ?? null,
          cnpj: answers.cnpj ?? null,
          loan_amount: answers.loan_amount ?? null,
          status: analysis?.status ?? "pendente",
          overall_0_100: score.overall_0_100 ?? null,
          complete: score.complete ?? null,
          flags: (result?.flags ?? []).length,
        };
      })),
  }));
};
