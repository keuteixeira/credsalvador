// Ports of tests/test_api.py, tests/test_api_flow.py and tests/test_server.py cases that go through
// the score, the CNPJ and Instagram lookups and the analysis job: the applicant's path (CNPJ, uploads,
// submission) and the analyst's (analysis, overrides, re-tagging), with the demo CNPJ fixtures, no
// LLM and no network. The clock is pinned to 2026-12-02, so the last three closed months are Sep-Nov.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/analysis/job.ts";
import { getConnection } from "../src/db/database.ts";
import * as models from "../src/db/models.ts";
import { admin, applicant, makeServer, monthLines, ofx, upload, type Env } from "./helpers.ts";

const NOW = new Date("2026-12-02T12:00:00Z");
const CNPJ = "48.192.736/0001-35"; // fictional demo fixture (src/demo/cnpj_fixtures.json)
const CPF = "527.183.946-09";
const ANSWERS: Record<string, unknown> = {
  full_name: "Maria das Graças Souza", cpf: CPF, cnpj: CNPJ, cnae_match: "sim", products_services: "Marmitas",
  purchase_items: [{ description: "Freezer", cost: "3.000,00", category: "maquina_equipamento" }],
  loan_amount: "3.000,00", investment_purpose: "aumentar_producao", has_business_bank_account: "sim", pricing_basis: "valores",
  price_items: [{ name: "Marmita", sale: "20,00", cost: "12,00" }], sales_channels: ["whatsapp", "instagram"],
  // Not a demo fixture and Apify is off in tests: D2 stays "not checked" (neutral).
  sales_instagram_where: "https://instagram.com/perfil.sem.fixture",
};
const SAMPLE = { answers: { full_name: "Maria da Silva", cnpj: "11.222.333/0001-81", loan_amount: "4.640,00" } };

let env: Env;
beforeEach(async () => {
  for (const [k, v] of Object.entries({ LLM_DISABLED: "1", CNPJ_FIXTURES: "1", CNPJ_OFFLINE: "1", SOCIAL_DISABLED: "1" })) vi.stubEnv(k, v);
  env = await makeServer({}, { now: () => NOW, llm: async () => null });
});
afterEach(async () => {
  await env.app.close();
  vi.unstubAllEnvs();
});

const call = (method: string, url: string, payload?: unknown, headers = admin) => env.app.inject({ method: method as "GET", url, payload: payload as string, headers });
const submitRaw = async (body: unknown, headers = applicant) => {
  const r = await call("POST", "/api/submissions", body, headers);
  await env.app.analysesIdle();
  return r;
};
const submit = async (answers: unknown = ANSWERS, draft?: string) => (await submitRaw({ answers, draft_id: draft })).json();
const detail = async (id: string) => (await call("GET", `/api/requests/${id}`)).json();

async function submitWithStatement(personal = 1) {
  const draft = "draft-flow-0001";
  const file = ofx([...monthLines(2026, 9, personal), ...monthLines(2026, 10, personal), ...monthLines(2026, 11, personal)]);
  expect((await upload(env.app, draft, "extrato.ofx", file)).statusCode).toBe(200);
  return (await submit(ANSWERS, draft)).id as string;
}

describe("submissions (tests/test_api.py)", () => {
  it("creates and fetches a submission", async () => {
    const created = await submitRaw(SAMPLE);
    expect(created.statusCode).toBe(200);
    const id = created.json().id;
    const body = (await call("GET", `/api/submissions/${id}`)).json();
    expect(body.answers).toEqual(SAMPLE.answers);
    expect(body).not.toHaveProperty("dimension_scores");
    expect(body.outcome_12mo_status).toBeNull();
    expect(Object.keys(created.json())).toEqual(["id", "score"]);
  });

  it("lists, records an outcome, rejects a bad window", async () => {
    const id = (await submit(SAMPLE.answers)).id;
    await submit(SAMPLE.answers);
    expect((await call("GET", "/api/submissions")).json().submissions).toHaveLength(2);
    expect((await call("POST", `/api/submissions/${id}/outcome`, { window: "12mo", status: "paid" })).statusCode).toBe(200);
    const fetched = (await call("GET", `/api/submissions/${id}`)).json();
    expect(fetched.outcome_12mo_status).toBe("paid");
    expect(fetched.outcome_recorded_at).not.toBeNull();
    expect((await call("POST", `/api/submissions/${id}/outcome`, { window: "36mo", status: "paid" })).statusCode).toBe(400);
  });

  it("rejects empty answers, a missing body and a bad draft id", async () => {
    expect((await submitRaw({ answers: {} })).json().detail).toEqual([
      { type: "too_short", loc: ["body", "answers"], msg: "Dictionary should have at least 1 item after validation, not 0", input: {}, ctx: { field_type: "Dictionary", min_length: 1, actual_length: 0 } }]);
    expect((await submitRaw({})).json().detail).toEqual([{ type: "missing", loc: ["body", "answers"], msg: "Field required", input: {} }]);
    const dict = (input: unknown) => [{ type: "dict_type", loc: ["body", "answers"], msg: "Input should be a valid dictionary", input }];
    expect((await submitRaw({ answers: [] })).json().detail).toEqual(dict([]));
    expect((await submitRaw({ answers: null })).json().detail).toEqual(dict(null));
    expect((await submitRaw({ answers: { a: 1 }, draft_id: 5 })).json().detail).toEqual([{ type: "string_type", loc: ["body", "draft_id"], msg: "Input should be a valid string", input: 5 }]);
    const badDraft = await submitRaw({ answers: { a: 1 }, draft_id: "x" });
    expect([badDraft.statusCode, badDraft.json()]).toEqual([422, { detail: "Identificador de rascunho inválido." }]);
    expect((await submitRaw({ answers: { a: 1 }, draft_id: null })).statusCode).toBe(200);
    expect((await submitRaw({ answers: { a: 1 }, draft_id: "" })).statusCode).toBe(200);
  });
});

describe("the applicant (tests/test_server.py, tests/test_api_flow.py)", () => {
  it("can send, and can look up a CNPJ, but not read requests", async () => {
    const created = await submitRaw(SAMPLE);
    expect(created.statusCode).toBe(200);
    const sid = created.json().id;
    expect((await call("GET", `/api/submissions/${sid}`, undefined, applicant)).statusCode).toBe(403);
    expect((await call("GET", "/api/cnpj/48192736000135", undefined, applicant)).statusCode).toBe(200);
    expect((await call("GET", "/api/cnpj/48192736000135/descricao", undefined, applicant)).statusCode).toBe(200);
    expect((await call("GET", "/api/requests", undefined, applicant)).statusCode).toBe(403);
    expect((await call("GET", `/api/requests/${sid}`, undefined, applicant)).statusCode).toBe(403);
    expect((await call("POST", `/api/requests/${sid}/reanalyse`, undefined, applicant)).statusCode).toBe(403);
    expect((await call("POST", `/api/requests/${sid}/overrides`, { factor: "D2", reason: "abc" }, applicant)).statusCode).toBe(403);
    expect((await call("GET", "/api/requests")).statusCode).toBe(200);
  });

  it("CNPJ lookup: the offline fixture, the 404 and the plain description", async () => {
    const body = (await call("GET", "/api/cnpj/48192736000135")).json();
    expect(body).toMatchObject({ situacao: "ATIVA", mei: true, municipio: "SALVADOR", cnae_principal: { codigo: "5620104" }, consultado_em: "2026-12-02T12:00:00+00:00" });
    const missing = await call("GET", "/api/cnpj/11222333000181");
    expect([missing.statusCode, missing.json()]).toEqual([404, { detail: "CNPJ não encontrado." }]);
    expect((await call("GET", "/api/cnpj/123")).statusCode).toBe(404);
    expect((await call("GET", "/api/cnpj/11222333000181/descricao")).statusCode).toBe(404);
    expect((await call("GET", "/api/cnpj/48192736000135/descricao")).json()).toEqual({ resumo: expect.any(String), fonte: "cnae" });
  });

  it("looks the CNPJ up again from the cache (a week) without the fixtures", async () => {
    vi.stubEnv("CNPJ_FIXTURES", "");
    vi.stubEnv("CNPJ_OFFLINE", "");
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return new Response(JSON.stringify({ cnpj: "04486030000100", razao_social: "REAL LTDA" }), { status: 200 });
    });
    try {
      expect((await call("GET", "/api/cnpj/04486030000100")).json().razao_social).toBe("REAL LTDA");
      expect((await call("GET", "/api/cnpj/04486030000100")).json().razao_social).toBe("REAL LTDA");
      expect(fetched).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the Instagram lookup: fixture profile, 400, 503 and 404", async () => {
    const body = (await call("GET", "/api/social/instagram/sabordagracinha.demo")).json();
    expect(body).toMatchObject({ followers: 1840, posts_last_28_days: 10 });
    expect(body).not.toHaveProperty("posts");
    expect(Object.keys(body)).toEqual(["handle", "full_name", "followers", "posts_count", "private", "business_account", "last_post", "posts_last_28_days"]);
    expect((await call("GET", "/api/social/instagram/perfil.sem.fixture")).statusCode).toBe(503); // Apify off
    const bad = await call("GET", "/api/social/instagram/@@@");
    expect([bad.statusCode, bad.json()]).toEqual([400, { detail: "Perfil inválido." }]);
  });
});

describe("the analysis (tests/test_api_flow.py)", () => {
  it("a submission runs the analysis", async () => {
    const rid = await submitWithStatement();
    const body = await detail(rid);
    const analysis = body.analysis;
    expect(analysis.status, analysis.error).toBe("done");
    const result = analysis.result;
    expect(result.cnpj.razao_social).toMatch(/^MARIA DAS GRACAS SOUZA/);
    // Apify is off in tests, so only the Instagram check is flagged.
    expect(result.flags.filter((f: string) => !f.startsWith("Instagram não consultado"))).toEqual([]);
    expect(body.uploads).toHaveLength(1);
    expect(Object.keys(body.uploads[0])).toEqual(["id", "field_id", "filename", "size", "created_at"]);
    const stats = result.statement.stats;
    expect(stats.meses).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect([stats.meses_com_retirada, stats.meses_com_das]).toEqual([3, 3]);
    const flows = result.statement.flows;
    expect(flows.meses.map((m: { periodo: string }) => m.periodo)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(flows.meses[0].entradas).toBeCloseTo(28 * 150);
    expect(result.cnpj_descricao.fonte).toBe("cnae"); // no LLM in tests
    const f = result.score.factors;
    expect([f.B3.score, f.B2.score, f.C1.score, f.C2.score, f.C3.score, f.C5.score]).toEqual([5, 5, 5, 5, 5, 5]);
    expect(f.D2.score).toBeNull();
    expect(result.score.overall_0_100).not.toBeNull();
    expect(body.categories.venda).toBe("Venda / recebimento de cliente");
    expect(body.d2_levels[0]).toEqual({ score: expect.any(Number), label: expect.any(String) });
    expect((await call("GET", "/api/requests")).json().requests[0]).toMatchObject({ id: rid, status: "done" });
  });

  it("the analysis is running right after the response, then done", async () => {
    const sent = await call("POST", "/api/submissions", { answers: ANSWERS }, applicant);
    const during = await detail(sent.json().id);
    expect(["running", "done"]).toContain(during.analysis.status);
    await env.app.analysesIdle();
    expect((await detail(sent.json().id)).analysis.status).toBe("done");
  });

  it("personal outflows are information and re-tagging updates them", async () => {
    // C1 is now the PJ account (team's sheet); personal spending stays as analyst information.
    const rid = await submitWithStatement(4);
    const result = (await detail(rid)).analysis.result;
    expect(result.score.factors.C1.score).toBe(5);
    expect(result.statement.stats.despesas_pessoais_por_mes).toBe(4);
    const salon = result.statement.transactions.filter((t: { description: string }) => t.description.includes("SALAO"));
    let last;
    for (const t of salon.slice(0, -3)) {
      last = await call("PATCH", `/api/requests/${rid}/transactions/${t.id}`, { category: "despesa_negocio" });
      expect(last.statusCode).toBe(200);
    }
    expect(last!.json().stats.despesas_pessoais_por_mes).toBe(1);
    const after = (await detail(rid)).analysis.result;
    expect(after.statement.transactions.filter((t: { fonte: string }) => t.fonte === "analista")).toHaveLength(salon.length - 3);
  });

  it("re-tagging answers 400, 404 and keeps the id unique per request", async () => {
    const rid = await submitWithStatement();
    const tx = (await detail(rid)).analysis.result.statement.transactions[0].id;
    const bad = await call("PATCH", `/api/requests/${rid}/transactions/${tx}`, { category: "nope" });
    expect([bad.statusCode, bad.json()]).toEqual([400, { detail: "unknown category" }]);
    const none = await call("PATCH", `/api/requests/${rid}/transactions/zzz`, { category: "venda" });
    expect([none.statusCode, none.json()]).toEqual([404, { detail: "transaction not found" }]);
    const noRequest = await call("PATCH", "/api/requests/nope/transactions/zzz", { category: "venda" });
    expect([noRequest.statusCode, noRequest.json()]).toEqual([404, { detail: "transaction not found" }]);
    expect((await call("PATCH", `/api/requests/${rid}/transactions/${tx}`, {})).json().detail).toEqual([
      { type: "missing", loc: ["body", "category"], msg: "Field required", input: {} }]);
  });

  it("submit returns the preliminary score, the same rules as the full analysis", async () => {
    const draft = "draft-prelim-001";
    await upload(env.app, draft, "extrato.ofx", ofx([...monthLines(2026, 9, 0), ...monthLines(2026, 10, 0), ...monthLines(2026, 11, 0)]));
    const body = await submit(ANSWERS, draft);
    const prelim = body.score;
    expect(prelim.overall_0_100).not.toBeNull();
    expect(prelim.pending).toEqual(["D2"]);
    expect(Object.keys(prelim.dimensions).sort()).toEqual(["formalizacao", "gestao_financeira", "marketing"]);
    expect(prelim.dimensions.marketing.score_0_100).toBe(80); // D1 only: 2 digital channels = 4
    expect((await detail(body.id)).analysis.result.score.overall_0_100).toBe(prelim.overall_0_100);
    expect(JSON.stringify(prelim)).not.toContain("evidence");
  });

  it("a factor override, and back to automatic", async () => {
    const rid = await submitWithStatement();
    let r = await call("POST", `/api/requests/${rid}/overrides`, { factor: "D2", score: 4, reason: "Instagram com vendas" });
    expect(r.json().score.factors.D2.score).toBe(4);
    r = await call("POST", `/api/requests/${rid}/overrides`, { factor: "D2", score: null, reason: "desfeito" });
    expect(r.json().score.factors.D2.score).toBeNull();
    const unknown = await call("POST", `/api/requests/${rid}/overrides`, { factor: "A7", score: 1, reason: "x x x" });
    expect([unknown.statusCode, unknown.json()]).toEqual([400, { detail: "unknown factor" }]);
    expect((await detail(rid)).override_history.map((h: { score: number | null }) => h.score)).toEqual([4, null]);
    // the reason is stored stripped; the length is checked before stripping
    await call("POST", `/api/requests/${rid}/overrides`, { factor: "D2", reason: "  ab  " });
    expect((await detail(rid)).override_history.at(-1)).toMatchObject({ score: null, reason: "ab" });
    expect((await call("POST", "/api/requests/nope/overrides", { factor: "D2", reason: "abc" })).statusCode).toBe(404);
  });

  it("override bodies are validated like pydantic's float | None with ge/le", async () => {
    const rid = await submitWithStatement();
    const post = (score: unknown, reason = "abc") => call("POST", `/api/requests/${rid}/overrides`, { factor: "D2", score, reason });
    const one = async (r: ReturnType<typeof post>) => (await r).json().detail;
    const score = (type: string, msg: string, input: unknown, ctx?: object) => [{ type, loc: ["body", "score"], msg, input, ...(ctx ? { ctx } : {}) }];
    for (const ok of ["4", true, " 3 ", 0, 5, "0", "5.0"]) expect((await post(ok)).statusCode, String(ok)).toBe(200);
    expect(await one(post("x"))).toEqual(score("float_parsing", "Input should be a valid number, unable to parse string as a number", "x"));
    expect(await one(post(-1))).toEqual(score("greater_than_equal", "Input should be greater than or equal to 0", -1, { ge: 0 }));
    expect(await one(post(6.5))).toEqual(score("less_than_equal", "Input should be less than or equal to 5", 6.5, { le: 5 }));
    expect(await one(post([1]))).toEqual(score("float_type", "Input should be a valid number", [1]));
    expect(await one(post({ a: 1 }))).toEqual(score("float_type", "Input should be a valid number", { a: 1 }));
    expect(await one(post("nan"))).toEqual(score("less_than_equal", "Input should be less than or equal to 5", "nan", { le: 5 }));
    expect(await one(post("1_0"))).toEqual(score("less_than_equal", "Input should be less than or equal to 5", "1_0", { le: 5 }));
    expect(await one(post(2, "ab"))).toEqual([{ type: "string_too_short", loc: ["body", "reason"], msg: "String should have at least 3 characters", input: "ab", ctx: { min_length: 3 } }]);
    expect((await one(post(2, "a".repeat(1001))))[0].type).toBe("string_too_long");
    expect(await one(call("POST", `/api/requests/${rid}/overrides`, { score: 1 }))).toEqual([
      { type: "missing", loc: ["body", "factor"], msg: "Field required", input: { score: 1 } },
      { type: "missing", loc: ["body", "reason"], msg: "Field required", input: { score: 1 } }]);
  });

  it("an override or a re-tag while the analysis runs waits for the job (no recompute)", async () => {
    const rid = (await submit(SAMPLE.answers)).id;
    const db = (await import("../src/db/database.ts")).getConnection(env.config.dbPath);
    db.prepare("UPDATE analyses SET status = 'running' WHERE request_id = ?").run(rid);
    db.close();
    const r = await call("POST", `/api/requests/${rid}/overrides`, { factor: "D2", score: 3, reason: "abc" });
    expect(r.json()).toEqual({ score: null });
    expect((await detail(rid)).analysis.status).toBe("running"); // not finished early
  });

  it("reanalyse runs the job again", async () => {
    const rid = await submitWithStatement();
    await call("POST", `/api/requests/${rid}/overrides`, { factor: "D2", score: 2, reason: "abc" });
    const r = await call("POST", `/api/requests/${rid}/reanalyse`);
    expect([r.statusCode, r.json()]).toEqual([200, { status: "running" }]);
    await env.app.analysesIdle();
    const after = await detail(rid);
    expect(after.analysis.status).toBe("done");
    expect(after.analysis.result.score.factors.D2.score).toBe(2); // the correction is applied on top again
    expect((await call("POST", "/api/requests/nope/reanalyse")).json()).toEqual({ detail: "request not found" });
    expect((await call("GET", "/api/requests/nope")).json()).toEqual({ detail: "request not found" });
  });

  it("stamps finished_at with the clock at the end of the job, not the start", async () => {
    await env.app.close();
    let t = NOW.getTime();
    env = await makeServer({}, { now: () => new Date((t += 1000)), llm: async () => null });
    const id = (await submit(SAMPLE.answers)).id;
    const row = (await detail(id)).analysis;
    expect(row.status).toBe("done");
    expect(Date.parse(row.finished_at)).toBeGreaterThan(Date.parse(row.started_at));
  });

  it("a submission without a statement flags it", async () => {
    const rid = (await submit(ANSWERS)).id;
    const result = (await detail(rid)).analysis.result;
    expect(result.flags).toContain("Nenhum extrato anexado.");
    expect(result.score.factors.C1.score).toBe(5); // has a PJ account
    expect(result.score.factors.C2.score).toBeNull(); // no statement: neutral
  });

  it("an inactive CNPJ is flagged", async () => {
    const answers = { ...ANSWERS, cnpj: "47.281.635/0001-78", full_name: "Roberto Alves Nunes", cpf: "861.427.395-91" };
    const result = (await detail((await submit(answers)).id)).analysis.result;
    expect(result.flags.some((f: string) => f.includes("INAPTA"))).toBe(true);
    expect(result.score.factors.B3.score).toBe(0);
  });

  it("an unknown CNPJ is stored as a flag, not an error", async () => {
    const result = (await detail((await submit({ ...ANSWERS, cnpj: "11.222.333/0001-81" })).id)).analysis.result;
    expect(result.cnpj).toBeNull();
    expect(result.cnpj_error).toBe("CNPJ não encontrado na base da Receita.");
    expect(result.flags).toContain("CNPJ não encontrado na base da Receita.");
  });

  it("the Instagram profile feeds D2 and the form", async () => {
    // The demo fixture stands in for Apify: the form's lookup and the analysis use the same data.
    const answers = { ...ANSWERS, sales_instagram_where: "@sabordagracinha.demo" };
    const body = await submit(answers);
    expect(body.score.pending).not.toContain("D2"); // known at submit time (no statement here, so C2 is pending)
    const factors = (await detail(body.id)).analysis.result.score.factors;
    expect([factors.D2.score, factors.D1.score]).toEqual([2, 4]);
  });

  it("a failing job stores the error for the analyst instead of throwing", async () => {
    const id = (await submit(SAMPLE.answers)).id;
    const db = (await import("../src/db/database.ts")).getConnection(env.config.dbPath);
    db.prepare("UPDATE requests SET answers_json = '[' WHERE id = ?").run(id);
    db.close();
    await call("POST", `/api/requests/${id}/reanalyse`);
    await env.app.analysesIdle();
    const db2 = (await import("../src/db/database.ts")).getConnection(env.config.dbPath);
    const row = db2.prepare("SELECT status, error, result_json FROM analyses WHERE request_id = ?").get(id) as { status: string; error: string; result_json: null };
    db2.close();
    expect(row).toMatchObject({ status: "error", result_json: null });
    expect(row.error).toMatch(/^SyntaxError: /);
  });

  it("marks files uploaded for the draft as the request's", async () => {
    const draft = "draft-flow-0002";
    await upload(env.app, draft, "banca.jpg", "x", "sales");
    const rid = (await submit(ANSWERS, draft)).id;
    expect((await detail(rid)).uploads).toHaveLength(1);
    expect((await call("GET", `/api/uploads/coverage?draft_id=${draft}`, undefined, applicant)).json().files).toEqual([]);
  });
});

describe("a language model that can't be built", () => {
  it("a job whose client fails ends in error, never stuck on running", async () => {
    const id = (await submit(SAMPLE.answers)).id;
    await run(env.config.dbPath, id, { llm: async () => { throw new Error("LLM_PROVIDER desconhecido: x"); }, now: () => NOW });
    const db = getConnection(env.config.dbPath);
    const row = models.getAnalysis(db, id)!;
    db.close();
    expect(row).toMatchObject({ status: "error", error: "Error: LLM_PROVIDER desconhecido: x", result: null });
    expect(row.finished_at).not.toBeNull();
  });

  it("with an unknown LLM_PROVIDER, uploads, /llm/status and the analysis carry on rules-only", async () => {
    await env.app.close();
    vi.stubEnv("LLM_DISABLED", "");
    vi.stubEnv("LLM_PROVIDER", "nope");
    env = await makeServer({}, {}); // the real client factory
    const sent = await upload(env.app, "draft-prov-0001", "e.csv", "Data;Descrição;Valor\n01/09/2026;PIX RECEBIDO;10,00\n");
    expect(sent.statusCode).toBe(200);
    expect((await call("GET", "/api/llm/status")).statusCode).toBe(200);
    const body = await submit(ANSWERS, "draft-prov-0001");
    expect((await detail(body.id)).analysis).toMatchObject({ status: "done", llm_model: null });
  });

  it("a rejecting deps.llm is rules-only too", async () => {
    await env.app.close();
    env = await makeServer({}, { now: () => NOW, llm: async () => { throw new Error("boom"); } });
    expect((await upload(env.app, "draft-prov-0002", "e.csv", "Data;Descrição;Valor\n01/09/2026;PIX RECEBIDO;10,00\n")).statusCode).toBe(200);
    expect((await detail((await submit(ANSWERS)).id)).analysis.status).toBe("done");
  });
});

describe("routing", () => {
  it("lists the allowed method of a path by Python's route order", async () => {
    const put = await call("PUT", "/api/submissions");
    expect([put.statusCode, put.headers.allow]).toEqual([405, "POST"]); // POST /submissions is registered before GET /submissions
    expect((await call("GET", "/api/requests/x/overrides")).headers.allow).toBe("POST");
    expect((await call("PUT", "/api/requests/x/transactions/y")).headers.allow).toBe("PATCH");
    expect((await call("POST", "/api/cnpj/48192736000135")).headers.allow).toBe("GET");
    expect((await call("GET", "/api/social/instagram/")).statusCode).toBe(404);
  });
});
