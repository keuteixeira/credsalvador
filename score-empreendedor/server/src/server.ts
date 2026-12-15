// Production entry point (port of backend/server.py): one process serving the built page and the API.
//
//   GET  /healthz     liveness for the host (no password)
//   *    /api/...     the submissions API (api/index.ts), same paths the Vite dev proxy forwards to
//   GET  /            the built frontend (frontend/dist), /?design for the design system
//
// Everything except /healthz sits behind HTTP basic auth (APP_USERNAME / APP_PASSWORD), like the Mesa
// assistant. Unlike Mesa it fails closed: the form collects personal data (CPF, raça/cor, benefícios),
// so without APP_PASSWORD it answers 503 instead of serving it to anyone.
//
// That password is shared with applicants, so it only opens the page, POST /api/submissions, the CNPJ
// lookup and the draft's own file uploads (see isApplicantRoute). Reading requests, files and
// analyses back (the analyst view, /?analista) and recording outcomes need the admin login, user
// "admin" with ADMIN_PASSWORD. Without ADMIN_PASSWORD those routes answer 403 for everyone.
//
// Run it with `node src/server.ts`; the settings come from the environment (loadConfig), plus PORT and
// HOST (default 0.0.0.0, as the image needs; the Makefile dev targets use 127.0.0.1).

import fastifyStatic from "@fastify/static";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import * as job from "./analysis/job.ts";
import { api } from "./api/index.ts";
import type { ApiContext } from "./api/context.ts";
import { defaultClient } from "./llm.ts";
import { errorHandler, pathOf, registerCors, registerRouter } from "./api/compat.ts";
import * as retention from "./retention.ts";
import { LocalFileStore } from "./storage.ts";

export interface ServerConfig {
  appUsername: string;
  appPassword: string | null;
  adminPassword: string | null;
  frontendDist: string;
  dbPath: string;
  uploadsDir: string;
  /** Delete requests and files older than this many hours (see retention.ts); null keeps everything. */
  retentionHours: number | null;
}

const ADMIN_USERNAME = "admin";
const STARLETTE_TYPES: Record<string, string> = { ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".ico": "image/x-icon", ".map": "application/octet-stream" };
const root = resolve(import.meta.dirname, "..", "..");

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const dbPath = env.DB_PATH || join(root, "data", "score_empreendedor.db");
  const hours = env.RETENTION_HOURS ? Number(env.RETENTION_HOURS) : null;
  if (hours !== null && Number.isNaN(hours)) throw new Error(`RETENTION_HOURS is not a number: ${env.RETENTION_HOURS}`);
  return {
    appUsername: env.APP_USERNAME ?? "salvador",
    appPassword: env.APP_PASSWORD || null,
    adminPassword: env.ADMIN_PASSWORD || null,
    frontendDist: env.FRONTEND_DIST || join(root, "frontend", "dist"),
    dbPath,
    uploadsDir: env.UPLOADS_DIR || join(dirname(dbPath), "uploads"),
    retentionHours: hours || null,
  };
}

// ---- basic auth ---------------------------------------------------------------------------------

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** `[user, password]` from an `Authorization: Basic ...` header, or null if it isn't a well-formed one. */
export function credentials(header: string | undefined): [string, string] | null {
  if (!header || header.slice(0, 6).toLowerCase() !== "basic ") return null;
  const encoded = header.slice(6);
  if (!BASE64.test(encoded)) return null;
  let text: string;
  try {
    text = utf8.decode(Buffer.from(encoded, "base64"));
  } catch {
    return null;
  }
  const i = text.indexOf(":");
  return i < 0 ? [text, ""] : [text.slice(0, i), text.slice(i + 1)];
}

const digest = (s: string) => createHash("sha256").update(s).digest();

function matches(creds: [string, string] | null, username: string, password: string | null): boolean {
  if (!creds || !password) return false;
  // Compare both, always: no early exit that would time-leak which one was wrong. Hashing first
  // gives equal-length inputs, so the length of the real password doesn't leak either.
  const okUser = timingSafeEqual(digest(creds[0]), digest(username));
  const okPass = timingSafeEqual(digest(creds[1]), digest(password));
  return okUser && okPass;
}

const UPLOAD_ID = /^\/api\/uploads\/[0-9a-f-]{36}$/;
const UPLOAD_PASSWORD = /^\/api\/uploads\/[0-9a-f-]{36}\/password$/;
const CNPJ = /^\/api\/cnpj\/[0-9]{14}(?:\/descricao)?$/;
const INSTAGRAM = /^\/api\/social\/instagram\/[A-Za-z0-9._]{1,30}$/;

/** What the applicant password opens: the page and its assets, sending a request, the CNPJ lookup,
 * and adding/removing the files of the form being filled (those calls also need the draft id, which
 * only that browser knows). Reading requests, files or analyses is admin-only. */
export function isApplicantRoute(method: string, path: string): boolean {
  if (path !== "/api" && !path.startsWith("/api/")) return true;
  path = path.replace(/\/+$/, "");
  return (
    (method === "POST" && (path === "/api/submissions" || path === "/api/uploads")) ||
    (method === "GET" && (path === "/api/uploads/coverage" || CNPJ.test(path) || INSTAGRAM.test(path))) ||
    (method === "POST" && UPLOAD_PASSWORD.test(path)) ||
    (method === "DELETE" && UPLOAD_ID.test(path))
  );
}

// ---- the server -----------------------------------------------------------------------------------

declare module "fastify" {
  interface FastifyInstance {
    /** Resolves when no analysis is running (the tests wait for the background job with it). */
    analysesIdle(): Promise<void>;
  }
}

/** What the tests replace: the clock and the language model. */
export interface Deps {
  now?: () => Date;
  llm?: ApiContext["llm"];
  newId?: () => string;
}

export async function buildServer(config: ServerConfig, options: FastifyServerOptions = {}, deps: Deps = {}): Promise<FastifyInstance> {
  const app = Fastify({
    // The image runs behind the host's proxy: take the client address and scheme from its headers
    // (what the Python server's --proxy-headers did).
    trustProxy: true,
    // Like Starlette, a repeated query key means its last value.
    routerOptions: { querystringParser: (s) => Object.fromEntries(new URLSearchParams(s)) },
    // Starlette has no limit; this one only has to clear the 15 MB upload cap plus multipart overhead.
    bodyLimit: 20 * 1024 * 1024,
    exposeHeadRoutes: false, // the Python API answers HEAD on a GET route with 405
    ...options,
  });
  const log = app.log;

  if (!config.appPassword) log.warn("APP_PASSWORD is not set: every request except /healthz gets 503");

  app.addHook("onRequest", async (request, reply) => {
    const target = request.raw.url ?? "";
    const path = pathOf(target);
    // Whatever isn't origin-form or absolute-form ("*", authority-form) has no path to authorise.
    if (!path.startsWith("/")) return reply.code(400).type("text/plain; charset=utf-8").send("Bad Request");
    if (path === "/healthz") return;
    const deny = (status: number, text: string, headers: Record<string, string> = {}) =>
      reply.code(status).headers(headers).type("text/plain; charset=utf-8").send(text);
    if (!config.appPassword) return deny(503, "APP_PASSWORD não configurada.");
    const creds = credentials(request.headers.authorization);
    if (matches(creds, ADMIN_USERNAME, config.adminPassword)) return;
    if (!matches(creds, config.appUsername, config.appPassword)) {
      return deny(401, "Senha necessária.", { "www-authenticate": 'Basic realm="CredSalvador Score Empreendedor", charset="UTF-8"' });
    }
    if (!isApplicantRoute(request.method, path)) return deny(403, "Acesso restrito à equipe.");
  });

  registerCors(app); // under /api only, after the password check

  // html=True in Starlette serves index.html for "/" (and "/?design"). Mounted only when the build
  // exists, so a missing build is a clear 404 plus a startup warning rather than a 500 on the first page load.
  const staticMounted = existsSync(config.frontendDist) && statSync(config.frontendDist).isDirectory();
  registerRouter(app, { staticMounted });
  app.setErrorHandler(errorHandler);

  app.get("/healthz", async () => ({ status: "ok" }));

  // The analysis runs as a task after the response, instead of a thread; `pending` lets close() and the tests wait for it.
  const pending = new Set<Promise<void>>();
  app.decorate("analysesIdle", async () => { while (pending.size) await Promise.all(pending); });
  app.addHook("onClose", () => app.analysesIdle());
  const now = deps.now ?? (() => new Date());
  const ctx: ApiContext = {
    dbPath: () => config.dbPath,
    fileStore: () => new LocalFileStore(config.uploadsDir),
    now,
    newId: deps.newId ?? randomUUID,
    // Python has no such thing as a client that can't be built (it is Ollama or nothing): one that fails
    // to build (an unknown LLM_PROVIDER, say) means rules-only here too, with the reason in the log.
    llm: async () => {
      try {
        return await (deps.llm ?? defaultClient)();
      } catch (e) {
        log.warn(e, "LLM client unavailable: rules-only");
        return null;
      }
    },
    startAnalysis(requestId) {
      const task = job.start(config.dbPath, requestId, { now, llm: ctx.llm }, log);
      pending.add(task);
      void task.finally(() => pending.delete(task));
    },
  };
  await app.register(api, { ...ctx, prefix: "/api" });

  if (staticMounted) {
    // /api/... that matches no route goes to the 404/405 of the API, not to the files.
    await app.register(fastifyStatic, {
      root: resolve(config.frontendDist),
      allowedPath: (path) => !path.startsWith("/api/"),
      // The types Starlette's mimetypes table gives (the module type check in browsers accepts either spelling of JS).
      setHeaders: (reply, path) => {
        const type = STARLETTE_TYPES[extname(path)];
        if (type) reply.header("content-type", type);
      },
    });
  } else {
    log.warn(`No frontend build at ${config.frontendDist}: run \`npm run build\` in frontend/ first`);
  }

  if (config.retentionHours) {
    const stop = retention.start(() => config.dbPath, ctx.fileStore, config.retentionHours, log);
    app.addHook("onClose", async () => stop());
    log.info(`retention: deleting requests and files older than ${config.retentionHours} hours`);
  }
  return app;
}

if (import.meta.main) {
  const config = loadConfig();
  const app = await buildServer(config, { logger: true });
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void app.close());
  await app.listen({ host: process.env.HOST || "0.0.0.0", port: Number(process.env.PORT || 8010) });
}
