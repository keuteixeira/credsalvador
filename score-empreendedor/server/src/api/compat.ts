// What makes the Fastify API answer like the Python one: `{"detail": ...}` error bodies, the 422
// validation errors in pydantic's shape, JSON body decoding, and the 404 / 405 / trailing-slash
// behaviour of Starlette's router.

import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest, RouteOptions } from "fastify";
import { z, type ZodType } from "zod";
import { pyFloat } from "../py.ts";

/** The Python API's HTTPException: `{"detail": detail}` with the status. */
export class HttpError extends Error {
  readonly status: number;
  readonly detail: unknown;
  constructor(status: number, detail: unknown) {
    super(typeof detail === "string" ? detail : "http error");
    this.status = status;
    this.detail = detail;
  }
}

// ---- validation errors (pydantic v2 shapes, as Python prints them) -----------------------

type Loc = (string | number)[];
export interface Detail { type: string; loc: Loc; msg: string; input: unknown; ctx?: unknown }
type Where = "body" | "query";

/** Thrown by the validators; the error handler answers 422 `{"detail": [...]}`. */
export class ValidationFailed extends Error {
  readonly detail: Detail[];
  constructor(detail: Detail[]) {
    super("validation failed");
    this.detail = detail;
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A string schema with pydantic's `min_length` / `max_length` (counted in code points, like Python). */
export function pyString({ min, max }: { min?: number; max?: number }) {
  return z.string().superRefine((s, ctx) => {
    const n = [...s].length;
    if (min !== undefined && n < min) {
      ctx.addIssue({ code: "custom", params: { pydantic: { type: "string_too_short", msg: `String should have at least ${plural(min, "character")}`, ctx: { min_length: min } } } });
    } else if (max !== undefined && n > max) {
      ctx.addIssue({ code: "custom", params: { pydantic: { type: "string_too_long", msg: `String should have at most ${plural(max, "character")}`, ctx: { max_length: max } } } });
    }
  });
}

/** A JSON object with at least `min` keys (pydantic `dict` with `Field(min_length=...)`). */
export function pyDict(min: number) {
  return z.record(z.string(), z.unknown()).superRefine((d, ctx) => {
    const n = Object.keys(d).length;
    if (n < min) {
      ctx.addIssue({ code: "custom", params: { pydantic: { type: "too_short", msg: `Dictionary should have at least ${plural(min, "item")} after validation, not ${n}`,
        ctx: { field_type: "Dictionary", min_length: min, actual_length: n } } } });
    }
  });
}

/** pydantic's `float | None` with `ge` / `le`, in its lax mode: numbers, booleans and numeric strings
 * ("4", " 3 ", "1_0", "nan") are read as floats; null is None. The upper bound is checked first, and
 * NaN fails it (as in pydantic). */
export function pyFloatOrNull({ ge, le }: { ge: number; le: number }) {
  const bad = (ctx: z.RefinementCtx, type: string, msg: string, extra?: unknown) =>
    ctx.addIssue({ code: "custom", params: { pydantic: { type, msg, ...(extra ? { ctx: extra } : {}) } } });
  return z.unknown().transform((v, ctx): number | null => {
    if (v === null || v === undefined) return null;
    let x: number | null = null;
    if (typeof v === "number") x = v;
    else if (typeof v === "boolean") x = Number(v);
    else if (typeof v === "string") {
      x = pyFloat(v);
      if (x === null) { bad(ctx, "float_parsing", "Input should be a valid number, unable to parse string as a number"); return z.NEVER; }
    } else { bad(ctx, "float_type", "Input should be a valid number"); return z.NEVER; }
    if (!(x <= le)) { bad(ctx, "less_than_equal", `Input should be less than or equal to ${le}`, { le }); return z.NEVER; }
    if (!(x >= ge)) { bad(ctx, "greater_than_equal", `Input should be greater than or equal to ${ge}`, { ge }); return z.NEVER; }
    return x;
  });
}

const at = (root: unknown, path: PropertyKey[]): unknown =>
  path.reduce<unknown>((v, k) => (v !== null && typeof v === "object" ? (v as Record<PropertyKey, unknown>)[k] : undefined), root);

/** Zod issues as the Python API's `detail` list. `root` is the validated value, `where` the request part. */
export function toDetail(issues: z.core.$ZodIssue[], root: unknown, where: Where): Detail[] {
  return issues.map((issue): Detail => {
    const path = issue.path.map((k) => (typeof k === "symbol" ? String(k) : k));
    const loc: Loc = [where, ...path];
    const value = at(root, issue.path);
    if (issue.code === "custom") {
      const py = (issue.params as { pydantic?: { type: string; msg: string; ctx: unknown } } | undefined)?.pydantic;
      if (py) return { type: py.type, loc, msg: py.msg, input: value, ...(py.ctx === undefined ? {} : { ctx: py.ctx }) };
    }
    if (issue.code === "invalid_type") {
      if (value === undefined || (path.length === 0 && value === null)) { // a null body is no body at all
        // pydantic echoes the model's input for a missing body field, and null for query/form fields.
        const parent = where === "body" ? (path.length ? at(root, issue.path.slice(0, -1)) : null) : null;
        return { type: "missing", loc, msg: "Field required", input: parent ?? null };
      }
      const expected = (issue as { expected?: string }).expected;
      if (expected === "string") return { type: "string_type", loc, msg: "Input should be a valid string", input: value };
      if (expected === "record") return { type: "dict_type", loc, msg: "Input should be a valid dictionary", input: value };
      if (expected === "number") return { type: "float_type", loc, msg: "Input should be a valid number", input: value };
      if (expected === "object") {
        return { type: "model_attributes_type", loc, msg: "Input should be a valid dictionary or object to extract fields from", input: value };
      }
    }
    throw new Error(`no pydantic equivalent for zod issue ${JSON.stringify(issue)}`);
  });
}

/** Parses `data` with `schema`; on failure throws the 422 the Python API would have sent. */
function parseOr422<T>(schema: ZodType<T>, data: unknown, where: Where): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new ValidationFailed(toDetail(r.error.issues, data, where));
  return r.data;
}

/** Fastify's `validatorCompiler` for route `schema.body` / `schema.querystring`. */
export const validatorCompiler = ({ schema, httpPart }: { schema: unknown; httpPart?: string }) => (data: unknown) => {
  try {
    return { value: parseOr422(schema as ZodType, data, httpPart === "querystring" ? "query" : "body") };
  } catch (error) {
    return { error: error as Error };
  }
};

// ---- JSON bodies -----------------------------------------------------------------------------------

const MAX_LOCATED_JSON = 100_000;

/** Where and why Python's `json.loads` rejects `text` (null when it accepts it). Positions are code points. */
export function pyJsonError(text: string): { pos: number; msg: string } | null {
  // The position is only worth locating in a body a person could have typed; a bigger one
  // answers at position 0 instead of spending the event loop on it.
  if (text.length > MAX_LOCATED_JSON) return { pos: 0, msg: "Expecting value" };
  const s = Array.from(text);
  const n = s.length;
  const fail = (msg: string, pos: number) => { throw { msg, pos }; };
  const ws = (i: number) => { while (i < n && " \t\n\r".includes(s[i]!)) i++; return i; };
  const lit = (i: number, word: string) => word.split("").every((c, k) => s[i + k] === c);
  const NUM = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?/;

  function string(i: number): number { // `i` is just after the opening quote
    const begin = i - 1;
    for (;;) {
      if (i >= n) fail("Unterminated string starting at", begin);
      const c = s[i]!;
      if (c === '"') return i + 1;
      if (c < " ") fail("Invalid control character at", i);
      if (c !== "\\") { i++; continue; }
      const e = s[i + 1];
      if (e === undefined) fail("Unterminated string starting at", begin);
      if (e === "u") {
        if (!/^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6).join(""))) fail("Invalid \\uXXXX escape", i + 1);
        i += 6;
      } else if ('"\\/bfnrt'.includes(e!)) i += 2;
      else fail("Invalid \\escape", i);
    }
  }
  function value(i: number): number {
    const c = s[i];
    if (c === '"') return string(i + 1);
    if (c === "{") {
      i = ws(i + 1);
      if (s[i] === "}") return i + 1;
      for (;;) {
        if (s[i] !== '"') fail("Expecting property name enclosed in double quotes", i);
        i = ws(string(i + 1));
        if (s[i] !== ":") fail("Expecting ':' delimiter", i);
        i = ws(value(ws(i + 1)));
        if (s[i] === "}") return i + 1;
        if (s[i] !== ",") fail("Expecting ',' delimiter", i);
        i = ws(i + 1);
      }
    }
    if (c === "[") {
      i = ws(i + 1);
      if (s[i] === "]") return i + 1;
      for (;;) {
        i = ws(value(i));
        if (s[i] === "]") return i + 1;
        if (s[i] !== ",") fail("Expecting ',' delimiter", i);
        i = ws(i + 1);
      }
    }
    for (const [word, len] of [["null", 4], ["true", 4], ["false", 5], ["NaN", 3], ["Infinity", 8], ["-Infinity", 9]] as const) {
      if (lit(i, word)) return i + len;
    }
    const m = NUM.exec(s.slice(i, i + 400).join(""));
    if (m) return i + m[0].length;
    return fail("Expecting value", i);
  }
  try {
    const end = ws(value(ws(0)));
    if (end !== n) fail("Extra data", end);
    return null;
  } catch (e) {
    return e as { pos: number; msg: string };
  }
}

/** A JSON content type as the Python API reads it: application/json or application/*+json. */
export const isJson = (contentType: string | undefined): boolean => /^\s*application\/(?:[^;\/\s]*\+)?json\s*(?:;|$)/i.test(contentType ?? "");

/** The Python API decodes a JSON body, hands anything else to the model as the raw string, and treats an
 * empty body as no body at all (a missing required body). */
export function registerBodyParsers(app: FastifyInstance): void {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "string" }, (req, body: string, done) => {
    if (!body) return done(null, undefined);
    if (!isJson(req.headers["content-type"])) return done(null, body);
    try {
      return done(null, JSON.parse(body));
    } catch (error) { // find where Python would stop; NaN, Infinity and the like it reads, JSON.parse does not
      const bad = pyJsonError(body) ?? { pos: 0, msg: String(error) };
      done(new ValidationFailed([{ type: "json_invalid", loc: ["body", bad.pos], msg: "JSON decode error", input: {}, ctx: { error: bad.msg } }]));
    }
  });
}

// ---- error bodies and the router's 404 / 405 / 307 -----------------------------------------------

export function errorHandler(error: FastifyError | HttpError | ValidationFailed, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof HttpError) {
    return reply.code(error.status).send({ detail: error.detail });
  }
  if (error instanceof ValidationFailed) return reply.code(422).send({ detail: error.detail });
  if ((error as FastifyError).code === "FST_STATIC_FORBIDDEN_PATH") return reply.code(404).send({ detail: "Not Found" }); // `//` and `%00` in a path
  const status = (error as FastifyError).statusCode;
  if (status && status < 500) return reply.code(status).send({ detail: error.message }); // e.g. a body the server can't read
  request.log.error(error);
  // Starlette's crash handler sits outside the CORS middleware: no CORS headers on a 500.
  reply.removeHeader("vary").removeHeader("access-control-allow-origin");
  return reply.code(500).type("text/plain; charset=utf-8").send("Internal Server Error");
}

/** The path of a request URL as Starlette sees it (percent-decoded, no query). */
export function pathOf(url: string): string {
  // An absolute-form target ("GET http://x/api/requests"): the router drops the scheme and host,
  // so must everything that decides on the path (the Python server handed Starlette only the path).
  const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?]*/i, "").split("?", 1)[0]!;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Collects every route registered below `app` (register this first) and answers the requests that
 * match none like Starlette does (the toggled slash matches a route of any method).
 *
 * Under /api (or anywhere, when there is no frontend build): the first route whose path matches
 * gives 405 with its method as `Allow`; a path that matches once its trailing slash is toggled gets
 * a 307 there; everything else is 404. Elsewhere the frontend mount takes the request: GET and
 * HEAD that find no file are 404, any other method 405 (no `Allow`). */
export function registerRouter(app: FastifyInstance, { staticMounted }: { staticMounted: boolean }): void {
  const routes: { method: string; regex: RegExp }[] = [];
  app.addHook("onRoute", (route: RouteOptions) => {
    if (route.url.includes("*")) return; // the static files' wildcard, CORS preflight
    const regex = new RegExp("^" + route.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:[A-Za-z_]+/g, "[^/]+") + "$");
    for (const method of [route.method].flat()) routes.push({ method, regex });
  });
  app.setNotFoundHandler((request, reply) => {
    const path = pathOf(request.url);
    if (!path.startsWith("/api/") && staticMounted) {
      return reply.code(request.method === "GET" || request.method === "HEAD" ? 404 : 405)
        .send({ detail: request.method === "GET" || request.method === "HEAD" ? "Not Found" : "Method Not Allowed" });
    }
    const partial = routes.find((r) => r.regex.test(path));
    if (partial) return reply.code(405).header("allow", partial.method).send({ detail: "Method Not Allowed" });
    const toggled = path.endsWith("/") ? path.replace(/\/+$/, "") : path + "/";
    if (path !== "/" && routes.some((r) => r.regex.test(toggled))) {
      const query = request.url.includes("?") ? "?" + request.url.split("?").slice(1).join("?") : "";
      return reply.code(307).header("location", `${request.protocol}://${request.headers.host ?? request.hostname}${toggled}${query}`).send();
    }
    return reply.code(404).send({ detail: "Not Found" });
  });
}

// ---- CORS (Starlette's CORSMiddleware on the API only, for the Vite dev server) -----------------------

const CORS_ORIGINS = ["http://localhost:5174"];
const CORS_METHODS = "GET, POST, PATCH, DELETE";

/** CORS for the paths under /api/, with the headers and answers Starlette's middleware gives:
 * `Vary: Origin` on every response, the allowed origin echoed back, and 200 "OK" / 400 for a preflight.
 * Register it after the auth hook: Starlette's CORS sits inside the password check too. */
export function registerCors(app: FastifyInstance): void {
  app.addHook("onRequest", async (request, reply) => {
    if (!pathOf(request.raw.url ?? "/").startsWith("/api/")) return;
    const origin = request.headers.origin;
    const allowed = origin !== undefined && CORS_ORIGINS.includes(origin);
    const requestedMethod = request.headers["access-control-request-method"];
    if (request.method === "OPTIONS" && origin !== undefined && requestedMethod !== undefined) {
      const headers: Record<string, string> = {
        "access-control-allow-methods": CORS_METHODS,
        "access-control-max-age": "600",
        vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network",
      };
      if (allowed) headers["access-control-allow-origin"] = origin;
      const asked = request.headers["access-control-request-headers"];
      if (typeof asked === "string") headers["access-control-allow-headers"] = asked;
      const refusal = !allowed ? "Disallowed CORS origin" : !CORS_METHODS.split(", ").includes(requestedMethod as string) ? "Disallowed CORS method" : null;
      return reply.code(refusal ? 400 : 200).headers(headers).type("text/plain; charset=utf-8").send(refusal ?? "OK");
    }
    reply.header("vary", "Origin");
    if (allowed) reply.header("access-control-allow-origin", origin);
  });
}
