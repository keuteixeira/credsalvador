// The submissions API (port of backend/api/main.py). server.ts mounts it under /api.
//
// The routes are split by what they need: `submissions.ts` and `uploads.ts` need only the database,
// the file store and the statement parsers; `analysis.ts` has the ones that run the score, the CNPJ
// and Instagram lookups and the analysis job.

import multipart from "@fastify/multipart";
import type { FastifyPluginAsync } from "fastify";
import type { ApiContext } from "./context.ts";
import { MAX_UPLOAD_BYTES } from "../storage.ts";
import { errorHandler, registerBodyParsers, validatorCompiler } from "./compat.ts";
import { analysisRoutes } from "./analysis.ts";
import { submissionRoutes } from "./submissions.ts";
import { uploadRoutes } from "./uploads.ts";

export const api: FastifyPluginAsync<ApiContext> = async (app, { dbPath, fileStore, now, newId, llm, startAnalysis }) => {
  const ctx: ApiContext = { dbPath, fileStore, now, newId, llm, startAnalysis }; // not the register options: they also carry the prefix
  // Starlette matches on the decoded path, with `[^/]+` for a parameter: an empty one ("/api/submissions/")
  // or one holding a slash (from "%2F") is no match. find-my-way takes both.
  app.addHook("onRequest", async (request, reply) => {
    if (Object.values(request.params as Record<string, string>).some((v) => v === "" || v.includes("/"))) return reply.callNotFound();
  });
  registerBodyParsers(app);
  await app.register(multipart, { preservePath: true, throwFileSizeLimit: false, limits: { fileSize: MAX_UPLOAD_BYTES + 1 } }); // after the parsers: it adds its own
  app.setValidatorCompiler(validatorCompiler);

  // Order matters only for the `Allow` header of a 405, which names the first route on that path:
  // in Python POST /submissions comes before GET /submissions.
  await app.register(analysisRoutes, ctx);
  await app.register(submissionRoutes, ctx);
  await app.register(uploadRoutes, ctx);
};
