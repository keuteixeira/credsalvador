// The score, the CNPJ lookup and the Instagram/Maps lookups against the Python backend.
//
// 1. golden/analysis/*.json: for each seeded applicant, the CNPJ data and flags, the social data and
//    flags, and the score, rebuilt from the same inputs ("today" is 2026-12-02, noon UTC).
// 2. fixtures/score-cnpj-social.json: edge cases and what the Python backend answers for each (see
//    fixtures/score_cnpj_social.py, removed; it is at projectsbyif/cda_5@5b3204e): thresholds, malformed and unexpected inputs, HTTP failures.
//
// No test reaches the network: `fetch` is replaced by a script of canned responses.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Cache } from "../src/cache.ts";
import * as cnpj from "../src/cnpj.ts";
import { isObj, type Obj } from "../src/py.ts";
import * as S from "../src/score/compute.ts";
import * as social from "../src/social.ts";
import { expectExact, expectParity } from "./parity.ts";

const here = import.meta.dirname;
const py = JSON.parse(readFileSync(join(here, "fixtures/score-cnpj-social.json"), "utf8"));
const NOW = new Date(py.now);
const golden = (name: string) => JSON.parse(readFileSync(join(here, `../../golden/analysis/${name}.json`), "utf8"));

// ---- stubs ---------------------------------------------------------------------------------------

type Step = { status: number; reason: string; text: string } | { error: string } | { final: string };
interface Call { method: string; url: string; headers: Record<string, string>; json: unknown }

/** Replaces fetch with a script of responses, one per call; returns what was asked. */
function stubFetch(plan: Step[]): Call[] {
  const calls: Call[] = [];
  const steps = [...plan];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? "GET", url, headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)), json: body });
    expect(init.signal, "every call has a timeout").toBeInstanceOf(AbortSignal);
    const step = steps.shift();
    if (!step) throw new Error(`unexpected call to ${url}`);
    if ("error" in step) throw step.error.endsWith("Timeout") ? new DOMException("timed out", "TimeoutError") : new TypeError("fetch failed");
    const resp = "final" in step
      ? new Response("", { status: 200 })
      : new Response([204, 205, 304].includes(step.status) ? null : step.text, { status: step.status, statusText: step.reason });
    Object.defineProperty(resp, "url", { value: "final" in step ? step.final : url });
    return resp;
  });
  return calls;
}

interface Row { key: string; fetched_at: string; data: unknown }
function memCache(preload: [string, string, unknown][]): Cache<any> & { rows(): Row[] } {
  const m = new Map(preload.map(([k, t, d]) => [k, { fetchedAt: t, data: d }]));
  return {
    get: (k) => m.get(k),
    put: (k, fetchedAt, data) => void m.set(k, { fetchedAt, data: JSON.parse(JSON.stringify(data)) }),
    rows: () => [...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, v]) => ({ key, fetched_at: v.fetchedAt, data: v.data })),
  };
}

/** The test inputs go through JSON, as in the Python generator. */
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x));
/** The generator writes non-finite floats as strings. */
const enc = (x: unknown): unknown =>
  typeof x === "number" && !Number.isFinite(x) ? (Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf")
    : Array.isArray(x) ? x.map(enc)
    : isObj(x) ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, enc(v)]))
    : x;
const errorName: Record<string, string> = { JSONDecodeError: "SyntaxError", AttributeError: "TypeError" };

beforeEach(() => {
  vi.stubGlobal("fetch", () => { throw new Error("network access in test"); }); // a forgotten stub fails loudly
  for (const k of ["CNPJ_FIXTURES", "CNPJ_OFFLINE", "APIFY_TOKEN", "SOCIAL_DISABLED", "APIFY_INSTAGRAM_ACTOR", "APIFY_PLACES_ACTOR"]) vi.stubEnv(k, undefined as unknown as string);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ---- golden ----------------------------------------------------------------------------------------

describe.each(["organizada", "mistura", "irregular"])("golden analysis: %s", (name) => {
  const g = golden(name);
  const answers: Obj = py.people[name];

  it("looks the CNPJ up in the fixtures and flags it like Python", async () => {
    vi.stubEnv("CNPJ_OFFLINE", "1");
    const data = await cnpj.lookup(answers.cnpj as string, { now: NOW });
    expectExact(data, g.cnpj);
    expect(g.cnpj_error).toBeNull();
    expect(cnpj.flags(data, answers.full_name as string, answers.cpf as string)).toEqual([]); // golden.flags is empty
  });

  it("reads the Instagram fixture and flags it like Python", async () => {
    vi.stubEnv("CNPJ_OFFLINE", "1");
    vi.stubEnv("SOCIAL_DISABLED", "1");
    const got = await social.gatherSocial(answers, g.cnpj, { now: NOW });
    expectExact(got, g.social);
    expect(social.socialFlags(got, NOW)).toEqual([]);
    expect(g.flags).toEqual([]);
  });

  it("scores like Python", () => {
    const got = S.score(answers, g.cnpj, g.statement.flows, g.today, undefined, g.social);
    expectParity(plain(got), g.score);
    expectExact(plain(got), g.score); // the arithmetic is the same, so the floats are too
    expect(got.config_version).toBe("2026-12-credsalvador-v3");
  });
});

// ---- Python-derived edge cases ---------------------------------------------------------------------

const FUNCTIONS: Record<string, (...a: any[]) => unknown> = {
  b1: S.b1, b2: S.b2, b3: S.b3, c1: S.c1, c2: S.c2, c3: S.c3, c5: S.c5, c6: S.c6, d1: S.d1, d2: S.d2,
  product_margin: S.productMargin, parse_brl: S.parseBrl, parse_pct: S.parsePct,
  score: S.score, compute_factors: S.computeFactors,
  "cnpj.normalise": cnpj.normalise, "cnpj.digits": cnpj.digits, "cnpj.months_active": cnpj.monthsActive,
  "cnpj.holder_matches": cnpj.holderMatches, "cnpj.flags": cnpj.flags,
};

// Where Python raises on a malformed input and the port answers instead (or raises something else):
// it must not hang, and the answer is not compared. Everything else must match exactly.
const PYTHON_ONLY_CRASHES = new Set([
  "b2:TypeError", // an unhashable answer ([]) in a dict lookup
  "c1:TypeError",
  "d1:KeyError", // place without a "reviews" key: the port prints None
]);

describe("score, CNPJ helpers and parsers: Python's answers", () => {
  const cases: any[] = py.calls;
  it.each(cases.map((c, i) => [`${c.fn} #${i} ${JSON.stringify(c.args).slice(0, 90)}`, c] as const))("%s", (_t, c) => {
    const args = plain(c.args);
    const run = () => enc(FUNCTIONS[c.fn]!(...args));
    if ("raises" in c) {
      if (PYTHON_ONLY_CRASHES.has(`${c.fn}:${c.raises}`)) return void (() => { try { run(); } catch { /* either is fine */ } })();
      return expect(run).toThrow();
    }
    expectExact(run(), c.ok);
  });
});

describe("CNPJ lookup against stubbed HTTP", () => {
  it.each(py.lookups.map((c: any): [string, any] => [c.title, c]) as [string, any][])("%s", async (_t, c: any) => {
    for (const [k, v] of Object.entries(c.env)) vi.stubEnv(k, v as string);
    const calls = stubFetch(c.plan);
    const cache = memCache(c.preload);
    const run = () => cnpj.lookup(c.value, { cache, refresh: c.refresh, now: NOW });
    if ("raises" in c) {
      const err = await run().then(() => null, (e: Error) => e);
      expect(err?.constructor.name).toBe(errorName[c.raises] ?? c.raises);
      if (c.raises === "CNPJNotFound") expect(err?.message).toBe(c.message);
    } else {
      expectExact(plain(await run()), c.ok);
    }
    expect(calls.map((x) => [x.method, x.url])).toEqual(c.calls.map((x: Call) => [x.method, x.url]));
    for (const [call, want] of calls.map((x, i) => [x, c.calls[i]] as const)) expect(call.headers["User-Agent"]).toBe(want.headers["User-Agent"]);
    expect(cache.rows()).toEqual(c.cache);
  });
});

describe("Instagram handles", () => {
  it.each(py.handles.map((c: any): [string, any] => [JSON.stringify(c.text), c]) as [string, any][])("%s", (_t, c: any) => {
    expect(social.instagramHandle(c.text)).toBe(c.ok);
  });
});

// Python parses these and then fails when it subtracts them from an aware "now" (offset-less
// timestamps) or iterates a non-dict; the port skips the post.
const SKIPPED_POSTS = /timestamp '2026-12-01(T10:00(:00)?)?'$|not a dict/;
// Python 3.12 also reads these; the port reads only the extended form with an offset (Apify's).
const UNPARSED = /timestamp '(20261201T100000Z|2026-12-01T10:00:00 Z|2026-12-01T10:00:00\+00:00:30)'$/;

describe("Instagram and Maps summaries", () => {
  it.each(py.summaries.map((c: any): [string, any] => [c.title, c]) as [string, any][])("%s", (_t, c: any) => {
    const run = () => ("place" in c ? social.summarisePlace(plain(c.item)) : social.summariseInstagram(plain(c.item), NOW));
    if (UNPARSED.test(c.title)) return expect((run() as any).posts).toEqual([]);
    if ("raises" in c) {
      expect(c.title).toMatch(SKIPPED_POSTS);
      const got = run() as any;
      expect(got.posts.length).toBeLessThanOrEqual(1);
      return;
    }
    expectExact(plain(run()), c.ok);
  });
});

describe("Apify lookups, Maps links, social flags and gather_social", () => {
  it.each(py.social.map((c: any): [string, any] => [c.title, c]) as [string, any][])("%s", async (_t, c: any) => {
    for (const [k, v] of Object.entries(c.env)) vi.stubEnv(k, v as string);
    const cache = memCache(c.preload ?? []);
    const calls = "plan" in c ? stubFetch(c.plan) : [];
    const run = (): unknown => {
      switch (c.kind) {
        case "instagram": return social.instagram(c.arg, { cache, refresh: c.refresh, now: NOW });
        case "cached": return social.cachedInstagram(c.arg, { cache, now: NOW });
        case "place": return social.place(c.arg, { cache, now: NOW });
        case "flags": return social.socialFlags(plain(c.social), NOW);
        case "gather": return social.gatherSocial(plain(c.answers), plain(c.cnpj), { cache, fetch: c.fetch, now: NOW });
      }
    };
    if ("raises" in c) {
      const err = await Promise.resolve().then(run).then(() => null, (e: Error) => e);
      // Python iterates the dict an actor returned instead of a list and crashes; the port says "not found".
      const want = c.title === "JSON object, not a list" ? "SocialUnavailable" : (errorName[c.raises] ?? c.raises);
      expect(err?.constructor.name).toBe(want);
      if (c.message_kind === "exact") expect(err?.message).toBe(c.message);
    } else {
      expectExact(plain(await run()), c.ok);
    }
    if ("calls" in c) {
      expect(calls.map((x) => [x.method, x.url, x.json])).toEqual(c.calls.map((x: Call) => [x.method, x.url, x.json]));
      for (const [call, want] of calls.map((x, i) => [x, c.calls[i]] as const)) if (want.headers?.Authorization) expect(call.headers.Authorization).toBe(want.headers.Authorization);
      expect(cache.rows()).toEqual(c.cache);
    }
  });
});
