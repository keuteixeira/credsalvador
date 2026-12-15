// Ports of tests/test_api.py and the upload cases of tests/test_api_flow.py (the ones that need
// neither the score, the CNPJ and Instagram lookups nor the analysis job), and the error bodies:
// The Python API's 422 shape must match exactly, so the expected values below are what the Python app sent.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getConnection, initSchema } from "../src/db/database.ts";
import * as models from "../src/db/models.ts";
import { uploadPasswords } from "../src/api/uploads.ts";
import { admin, applicant, makeServer, monthLines, multipart, ofx, upload, type Env } from "./helpers.ts";

let env: Env;
afterEach(() => env.app.close());

const ID = "0b9a2a8e-6a7c-4a9e-9a55-6c2d7b1f0e11"; // the applicant password only opens upload routes with an id like this
const SAMPLE = { full_name: "Maria da Silva", cnpj: "11.222.333/0001-81", loan_amount: "4.640,00" };

function seed(fn: (db: ReturnType<typeof getConnection>) => void) {
  const db = getConnection(env.config.dbPath);
  initSchema(db);
  fn(db);
  db.close();
}
const asAdmin = (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  env.app.inject({ method: method as "GET", url, payload: payload as string, headers: { ...admin, ...headers } });
const post = (url: string, payload: unknown, headers: Record<string, string> = {}) => asAdmin("POST", url, payload, headers);
const asApplicant = (method: string, url: string, payload?: unknown) => env.app.inject({ method: method as "GET", url, payload: payload as string, headers: applicant });

describe("submissions (tests/test_api.py)", () => {
  it("fetches a submission with its answers decoded", async () => {
    env = await makeServer();
    seed((db) => models.createSubmission(db, "s-1", JSON.stringify(SAMPLE)));
    const r = await asAdmin("GET", "/api/submissions/s-1");
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.answers).toEqual(SAMPLE);
    expect(body).not.toHaveProperty("dimension_scores");
    expect(body).not.toHaveProperty("answers_json");
    expect(body.outcome_12mo_status).toBeNull();
    expect(Object.keys(body)).toEqual(["id", "created_at", "outcome_12mo_status", "outcome_24mo_status", "outcome_recorded_at", "draft_id", "answers"]);
  });

  it("404 for an unknown submission", async () => {
    env = await makeServer();
    const r = await asAdmin("GET", "/api/submissions/does-not-exist");
    expect([r.statusCode, r.json()]).toEqual([404, { detail: "submission not found" }]);
  });

  it("lists submissions, newest first", async () => {
    env = await makeServer();
    seed((db) => {
      models.createSubmission(db, "a", JSON.stringify(SAMPLE));
      models.createSubmission(db, "b", JSON.stringify(SAMPLE));
      db.prepare("UPDATE requests SET created_at = '2020-01-01T00:00:00+00:00' WHERE id = 'a'").run();
    });
    const r = await asAdmin("GET", "/api/submissions");
    expect(r.json().submissions.map((s: { id: string }) => s.id)).toEqual(["b", "a"]);
  });

  it("records an outcome", async () => {
    env = await makeServer();
    seed((db) => models.createSubmission(db, "s-1", JSON.stringify(SAMPLE)));
    expect((await post("/api/submissions/s-1/outcome", { window: "12mo", status: "paid" })).json()).toEqual({ status: "ok" });
    const fetched = (await asAdmin("GET", "/api/submissions/s-1")).json();
    expect(fetched.outcome_12mo_status).toBe("paid");
    expect(fetched.outcome_recorded_at).not.toBeNull();
    await post("/api/submissions/s-1/outcome", { window: "24mo", status: "late", extra: "ignored" });
    expect((await asAdmin("GET", "/api/submissions/s-1")).json().outcome_24mo_status).toBe("late");
  });

  it("rejects a bad window (400) and an unknown submission (404, checked first)", async () => {
    env = await makeServer();
    seed((db) => models.createSubmission(db, "s-1", JSON.stringify(SAMPLE)));
    const bad = await post("/api/submissions/s-1/outcome", { window: "36mo", status: "paid" });
    expect([bad.statusCode, bad.json()]).toEqual([400, { detail: "window must be '12mo' or '24mo'" }]);
    const missing = await post("/api/submissions/nope/outcome", { window: "36mo", status: "paid" });
    expect([missing.statusCode, missing.json()]).toEqual([404, { detail: "submission not found" }]);
  });

  it("answers requests with the analyst's list and 'pendente' until an analysis exists", async () => {
    env = await makeServer();
    seed((db) => {
      models.createSubmission(db, "a", JSON.stringify({ full_name: "Maria", cnpj: "1", loan_amount: "9" }));
      models.createSubmission(db, "b", "{}");
      models.startAnalysis(db, "b");
      models.finishAnalysis(db, "b", { result: { score: { overall_0_100: 71.5, complete: true }, flags: ["x", "y"] }, configVersion: "v", llmModel: null });
      db.prepare("UPDATE requests SET created_at = '2020-01-01T00:00:00+00:00' WHERE id = 'a'").run();
    });
    const rows = (await asAdmin("GET", "/api/requests")).json().requests;
    const by = Object.fromEntries(rows.map((r: { id: string }) => [r.id, r]));
    expect(by.a).toMatchObject({ name: "Maria", cnpj: "1", loan_amount: "9", status: "pendente", overall_0_100: null, complete: null, flags: 0 });
    expect(by.b).toMatchObject({ name: null, cnpj: null, loan_amount: null, status: "done", overall_0_100: 71.5, complete: true, flags: 2 });
    expect(Object.keys(by.a)).toEqual(["id", "created_at", "name", "cnpj", "loan_amount", "status", "overall_0_100", "complete", "flags"]);
  });

  it("reports the model and whether it is reachable", async () => {
    env = await makeServer();
    process.env.LLM_DISABLED = "1";
    try {
      expect((await asAdmin("GET", "/api/llm/status")).json()).toEqual({ model: process.env.LLM_MODEL || "gemma4:12b-mlx", available: false });
    } finally {
      delete process.env.LLM_DISABLED;
    }
  });

});

describe("422 bodies are the Python API's", () => {
  const url = "/api/submissions/s-1/outcome";
  const json = { "content-type": "application/json" };
  const detail = async (r: Promise<{ statusCode: number; json(): { detail: unknown } }>) => {
    const res = await r;
    expect(res.statusCode).toBe(422);
    return res.json().detail;
  };

  it("missing fields echo the body", async () => {
    env = await makeServer();
    expect(await detail(post(url, {}))).toEqual([
      { type: "missing", loc: ["body", "window"], msg: "Field required", input: {} },
      { type: "missing", loc: ["body", "status"], msg: "Field required", input: {} },
    ]);
  });

  it("wrong types", async () => {
    env = await makeServer();
    expect(await detail(post(url, { window: 1, status: null }))).toEqual([
      { type: "string_type", loc: ["body", "window"], msg: "Input should be a valid string", input: 1 },
      { type: "string_type", loc: ["body", "status"], msg: "Input should be a valid string", input: null },
    ]);
  });

  it("a body that is not an object, as text or as another JSON type", async () => {
    env = await makeServer();
    const model = (input: unknown) => [{ type: "model_attributes_type", loc: ["body"], msg: "Input should be a valid dictionary or object to extract fields from", input }];
    expect(await detail(post(url, "[1]", json))).toEqual(model([1]));
    expect(await detail(post(url, '{"window":"12mo","status":"x"}', { "content-type": "text/plain" }))).toEqual(model('{"window":"12mo","status":"x"}'));
    expect(await detail(post(url, '{"window":"12mo","status":"x"}'))).toEqual(model('{"window":"12mo","status":"x"}')); // no content type
  });

  it("no body, an empty one or null is a missing body", async () => {
    env = await makeServer();
    const missing = [{ type: "missing", loc: ["body"], msg: "Field required", input: null }];
    expect(await detail(post(url, undefined))).toEqual(missing);
    expect(await detail(post(url, "", json))).toEqual(missing);
    expect(await detail(post(url, "null", json))).toEqual(missing);
  });

  it("invalid JSON names the position and Python's reason", async () => {
    env = await makeServer();
    const bad = (pos: number, error: string) => [{ type: "json_invalid", loc: ["body", pos], msg: "JSON decode error", input: {}, ctx: { error } }];
    expect(await detail(post(url, '{"a":', json))).toEqual(bad(5, "Expecting value"));
    expect(await detail(post(url, "{'a':1}", json))).toEqual(bad(1, "Expecting property name enclosed in double quotes"));
    expect(await detail(post(url, '{"a" 1}', json))).toEqual(bad(5, "Expecting ':' delimiter"));
    expect(await detail(post(url, '{"a":1 "b":2}', json))).toEqual(bad(7, "Expecting ',' delimiter"));
    expect(await detail(post(url, '{"a":1} x', json))).toEqual(bad(8, "Extra data"));
    expect(await detail(post(url, '"abc', json))).toEqual(bad(0, "Unterminated string starting at"));
    expect(await detail(post(url, '"a\nb"', json))).toEqual(bad(2, "Invalid control character at"));
    expect(await detail(post(url, '"\\x"', json))).toEqual(bad(1, "Invalid \\escape"));
    expect(await detail(post(url, '{"é":😀}', json))).toEqual(bad(5, "Expecting value")); // positions count code points
  });

  it("JSON content types: charset and +json are JSON, urlencoded is not", async () => {
    env = await makeServer();
    seed((db) => models.createSubmission(db, "s-1", "{}"));
    expect((await post(url, '{"window":"12mo","status":"a"}', { "content-type": "application/json; charset=utf-8" })).statusCode).toBe(200);
    expect((await post(url, '{"window":"12mo","status":"b"}', { "content-type": "application/vnd.x+json" })).statusCode).toBe(200);
    expect((await post(url, "window=12mo&status=x", { "content-type": "application/x-www-form-urlencoded" })).statusCode).toBe(422);
  });

  it("form and query fields are missing with a null input", async () => {
    env = await makeServer();
    const miss = (name: string, where = "body") => ({ type: "missing", loc: [where, name], msg: "Field required", input: null });
    expect(await detail(asApplicant("POST", "/api/uploads"))).toEqual([miss("file"), miss("draft_id"), miss("field_id")]);
    const only = multipart([{ name: "draft_id", value: "abcdefgh12" }]);
    expect(await detail(env.app.inject({ method: "POST", url: "/api/uploads", ...only, headers: { ...only.headers, ...applicant } }))).toEqual([miss("file"), miss("field_id")]);
    expect(await detail(asApplicant("DELETE", `/api/uploads/${ID}`))).toEqual([miss("draft_id", "query")]);
    expect(await detail(asApplicant("GET", "/api/uploads/coverage"))).toEqual([miss("draft_id", "query")]);
  });

  it("an empty form value is missing; a file part without a filename is not a file", async () => {
    env = await makeServer();
    const send = (parts: Parameters<typeof multipart>[0]) => {
      const m = multipart(parts);
      return env.app.inject({ method: "POST", url: "/api/uploads", ...m, headers: { ...m.headers, ...applicant } });
    };
    expect(await detail(send([{ name: "draft_id", value: "" }, { name: "field_id", value: "f" }, { name: "file", value: "x", filename: "x.jpg" }])))
      .toEqual([{ type: "missing", loc: ["body", "draft_id"], msg: "Field required", input: null }]);
    expect(await detail(send([{ name: "draft_id", value: "abcdefgh12" }, { name: "field_id", value: "f" }, { name: "file", value: "abc" }])))
      .toEqual([{ type: "value_error", loc: ["body", "file"], msg: "Value error, Expected UploadFile, received: <class 'str'>", input: "abc", ctx: { error: {} } }]);
  });

  it("password length is counted in characters", async () => {
    env = await makeServer();
    const body = (password: string) => ({ draft_id: "d", password });
    const pw = `/api/uploads/${ID}/password`;
    expect(await detail(asApplicant("POST", pw, body("")))).toEqual([{ type: "string_too_short", loc: ["body", "password"], msg: "String should have at least 1 character", input: "", ctx: { min_length: 1 } }]);
    expect(await detail(asApplicant("POST", pw, body("x".repeat(65))))).toEqual([{ type: "string_too_long", loc: ["body", "password"], msg: "String should have at most 64 characters", input: "x".repeat(65), ctx: { max_length: 64 } }]);
    expect((await asApplicant("POST", pw, body("😀".repeat(64)))).statusCode).toBe(404); // 64 characters (128 UTF-16 units): valid, so the upload lookup runs
    expect(await detail(asApplicant("POST", pw, body("😀".repeat(65))))).toHaveLength(1);
    expect(await detail(asApplicant("POST", pw, { draft_id: 5, password: [] }))).toEqual([
      { type: "string_type", loc: ["body", "draft_id"], msg: "Input should be a valid string", input: 5 },
      { type: "string_type", loc: ["body", "password"], msg: "Input should be a valid string", input: [] },
    ]);
  });

  it("a repeated query key means its last value", async () => {
    env = await makeServer();
    const r = await asApplicant("GET", "/api/uploads/coverage?draft_id=nothing&draft_id=other");
    expect(r.statusCode).toBe(200);
  });
});

describe("uploads (tests/test_api_flow.py)", () => {
  it("rejects unknown types and bad drafts, and keeps nothing it can't read", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const rejected = async (r: ReturnType<typeof upload>, status: number, detail: string) => {
      const res = await r;
      expect([res.statusCode, res.json().detail]).toEqual([status, detail]);
    };
    await rejected(upload(env.app, draft, "x.exe", "MZ", "sales"), 400, "Este tipo de arquivo não é aceito.");
    await rejected(upload(env.app, "../../etc", "x.ofx", "x", "sales"), 400, "Identificador de rascunho inválido.");
    await rejected(upload(env.app, "short", "x.jpg", "x", "sales"), 400, "Identificador de rascunho inválido.");
    await rejected(upload(env.app, "a".repeat(65), "x.jpg", "x", "sales"), 400, "Identificador de rascunho inválido.");
    await rejected(upload(env.app, draft, "vazio.csv", ""), 400, "O arquivo está vazio.");
    await rejected(upload(env.app, draft, "README", "x", "sales"), 400, "Este tipo de arquivo não é aceito.");
    await rejected(upload(env.app, draft, "x.jpg", "x"), 400, "Este formato de extrato não é aceito."); // a photo is no statement
    // A statement we can't read isn't kept.
    await rejected(upload(env.app, draft, "lixo.ofx", Buffer.from("\x00\x01garbage")), 422,
      "Arquivo OFX sem extrato de conta reconhecível.");
    const cov = (await asApplicant("GET", `/api/uploads/coverage?draft_id=${draft}`)).json();
    expect(cov.files).toEqual([]);
    expect(existsSync(join(env.dir, "data", "uploads", draft))).toBe(false);
  });

  it("accepts the 15 MB limit and rejects one byte more", async () => {
    env = await makeServer();
    const draft = randomUUID();
    expect((await upload(env.app, draft, "a.jpg", Buffer.alloc(15 * 1024 * 1024, 1), "sales")).statusCode).toBe(200);
    const big = await upload(env.app, draft, "b.jpg", Buffer.alloc(15 * 1024 * 1024 + 1, 1), "sales");
    expect([big.statusCode, big.json().detail]).toEqual([400, "O arquivo passa de 15 MB."]);
    const bigger = await upload(env.app, draft, "c.jpg", Buffer.alloc(20 * 1024 * 1024, 1), "sales");
    expect([bigger.statusCode, bigger.json().detail]).toEqual([400, "O arquivo passa de 15 MB."]);
  });

  it("covers months, lists the files, and only the draft's own browser can delete", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const sep = (await upload(env.app, draft, "setembro.ofx", ofx(monthLines(2026, 9, 1), "20260901", "20260930"))).json();
    expect(sep.statement).toMatchObject({ status: "ok", n_transactions: 32, format: "ofx", bank: "Nubank" });
    expect(Object.keys(sep)).toEqual(["id", "filename", "size", "statement"]);
    expect(sep.statement).not.toHaveProperty("transactions");
    expect(sep.statement).not.toHaveProperty("balances");
    await upload(env.app, draft, "outubro.ofx", ofx(monthLines(2026, 10, 1), "20261001", "20261031"));

    const cov = (await asApplicant("GET", `/api/uploads/coverage?draft_id=${draft}`)).json();
    expect(cov.files).toHaveLength(2);
    expect(Object.keys(cov)).toEqual(["months", "files", "flows"]);
    expect(cov.months).toHaveLength(3);
    expect(cov.months[0]).toEqual({ month: expect.stringMatching(/^\d{4}-\d\d$/), label: expect.any(String), covered: expect.any(Boolean), n_transactions: expect.any(Number) });
    // Two of the expected three months, whatever today is, as long as Sep/Oct 2026 are among them.
    expect(new Set(cov.months.filter((c: { covered: boolean }) => c.covered).map((c: { month: string }) => c.month))).toSatisfy((s: Set<string>) => [...s].every((m) => ["2026-09", "2026-10"].includes(m)));

    const otherDraft = randomUUID();
    expect((await asApplicant("DELETE", `/api/uploads/${sep.id}?draft_id=${otherDraft}`)).json()).toEqual({ detail: "Arquivo não encontrado." });
    expect((await asApplicant("DELETE", `/api/uploads/${sep.id}?draft_id=${draft}`)).json()).toEqual({ status: "ok" });
    expect((await asApplicant("GET", `/api/uploads/coverage?draft_id=${draft}`)).json().files).toHaveLength(1);
    expect((await asApplicant("DELETE", `/api/uploads/${sep.id}?draft_id=${draft}`)).statusCode).toBe(404);
  });

  it("an empty draft has the months uncovered and no flows", async () => {
    env = await makeServer();
    const cov = (await asApplicant("GET", "/api/uploads/coverage?draft_id=nothing")).json();
    expect(cov.files).toEqual([]);
    expect(cov.flows).toEqual({ disponivel: false });
    expect(cov.months.every((m: { covered: boolean; n_transactions: number }) => !m.covered && m.n_transactions === 0)).toBe(true);
    expect(cov.months[0].label).toMatch(/ de \d{4}$/);
  });

  it("stores sales evidence without parsing it", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const body = (await upload(env.app, draft, "banca.jpg", Buffer.from("\xff\xd8\xff fake jpeg", "latin1"), "sales_feiras_evidence")).json();
    expect(body.statement).toBeNull();
    expect(body.filename).toBe("banca.jpg");
    const stored = readdirSync(join(env.dir, "data", "uploads", draft));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(/^[0-9a-f]{32}\.jpg$/); // the key never carries the original name
  });

  it("keeps only the file's own name, 200 characters of it, and 80 of the field id", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const send = async (name: string, field = "sales") => (await upload(env.app, draft, name, "x", field)).json().filename;
    expect(await send("a/b/c.jpg")).toBe("c.jpg");
    expect(await send("C:\\fakepath\\c.jpg")).toBe("c.jpg");
    expect(await send("extrato março.JPG")).toBe("extrato março.JPG");
    expect(await send("é".repeat(100) + "😀".repeat(50) + ".jpg")).toBe("é".repeat(100) + "😀".repeat(50) + ".jpg"); // 154 characters
    const cut = await upload(env.app, draft, "é".repeat(150) + "😀".repeat(80) + ".jpg", "x", "sales");
    expect([cut.statusCode, cut.json().detail]).toEqual([400, "Este tipo de arquivo não é aceito."]); // cut at 200 characters, so no extension left
    await upload(env.app, draft, "x.jpg", "x", "f".repeat(100));
    const db = getConnection(env.config.dbPath);
    expect((db.prepare("SELECT field_id FROM uploads WHERE field_id LIKE 'ffff%'").get() as { field_id: string }).field_id).toHaveLength(80);
    db.close();
  });

  it("a statement is read at upload time and stored as read", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const sent = (await upload(env.app, draft, "extrato.ofx", ofx(monthLines(2026, 9, 0)))).json();
    const db = getConnection(env.config.dbPath);
    const row = models.getUpload(db, sent.id)!;
    db.close();
    const parse = row.parse as { status: string; transactions: { amount: string; upload_id: null }[]; balances: string[][] };
    expect(parse.status).toBe("ok");
    expect(parse.transactions[0]).toMatchObject({ amount: "150.00" });
    expect(parse.balances).toEqual([["2026-11-30", "1500.00"]]);
    expect(row).toMatchObject({ ext: ".ofx", size: sent.size, field_id: "bank_statement_files", request_id: null });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("a password-protected PDF statement opens with the CNPJ/CPF digits, or the password sent later", async () => {
    // Expected list from backend.api.main.password_candidates.
    expect(uploadPasswords("48.192.736/0001-35", "123.456.789-09", "")).toEqual(["48192736000135", "4819", "48192", "481927",
      "48192736", "0135", "000135", "12345678909", "1234", "12345", "123456", "12345678", "8909", "678909"]);
    expect(uploadPasswords("", "", "x")).toEqual(["x"]);
    env = await makeServer();
    const pdf = readFileSync(join(import.meta.dirname, "../../golden/fixtures/maria-extrato-senha-48192.pdf"));
    const opened = (await upload(env.app, randomUUID(), "extrato.pdf", pdf, undefined, { cnpj: "48.192.736/0001-35" })).json();
    expect(opened.statement.status).toBe("ok");
    const draft = randomUUID();
    const locked = (await upload(env.app, draft, "extrato.pdf", pdf)).json();
    expect(locked.statement.status).toBe("needs_password");
    const unlocked = await asApplicant("POST", `/api/uploads/${locked.id}/password`, { draft_id: draft, password: "48192" });
    expect(unlocked.json().statement.status).toBe("ok");
  });

  it("unlocking re-reads the stored file for the draft that sent it", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const sent = (await upload(env.app, draft, "extrato.ofx", ofx(monthLines(2026, 9, 0)))).json();
    const again = await asApplicant("POST", `/api/uploads/${sent.id}/password`, { draft_id: draft, password: "12345" });
    expect(again.json()).toEqual(sent);
    const other = await asApplicant("POST", `/api/uploads/${sent.id}/password`, { draft_id: randomUUID(), password: "12345" });
    expect([other.statusCode, other.json()]).toEqual([404, { detail: "Arquivo não encontrado." }]);
  });

  it("a request's files are not the draft's any more", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const sent = (await upload(env.app, draft, "banca.jpg", "x", "sales")).json();
    seed((db) => models.createSubmission(db, "r-1", "{}", draft));
    expect((await asApplicant("DELETE", `/api/uploads/${sent.id}?draft_id=${draft}`)).statusCode).toBe(404);
    expect((await asApplicant("GET", `/api/uploads/coverage?draft_id=${draft}`)).json().files).toEqual([]);
  });

  it("the analyst downloads the original bytes under a safe name", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
    const sent = (await upload(env.app, draft, 'banca d;e*f?ç.jpg', bytes, "sales")).json();
    const r = await asAdmin("GET", `/api/uploads/${sent.id}/file`);
    expect(r.statusCode).toBe(200);
    expect(r.rawPayload.equals(bytes)).toBe(true);
    expect(r.headers["content-type"]).toBe("application/octet-stream");
    expect(r.headers["content-disposition"]).toBe('attachment; filename="banca d_e_f_ç.jpg"');
    expect((await asAdmin("GET", `/api/uploads/${randomUUID()}/file`)).json()).toEqual({ detail: "Arquivo não encontrado." });
    // The row is there but the file is gone.
    const key = (getConnection(env.config.dbPath).prepare("SELECT storage_key FROM uploads").get() as { storage_key: string }).storage_key;
    await rm(join(env.dir, "data", "uploads", key));
    expect((await asAdmin("GET", `/api/uploads/${sent.id}/file`)).json()).toEqual({ detail: "Arquivo não encontrado no armazenamento." });
  });

  it("downloads files whose names are Latin-1, beyond Latin-1 or CJK", async () => {
    env = await makeServer();
    const draft = randomUUID();
    const get = async (name: string) => {
      const sent = (await upload(env.app, draft, name, "x", "sales")).json();
      const r = await asAdmin("GET", `/api/uploads/${sent.id}/file`);
      expect(r.statusCode, name).toBe(200);
      return r.headers["content-disposition"] as string;
    };
    expect(await get("extrato março.jpg")).toBe('attachment; filename="extrato março.jpg"'); // Latin-1: as Starlette sends it
    expect(await get("extrato_ŕ.jpg")).toBe("attachment; filename=\"extrato__.jpg\"; filename*=UTF-8''extrato_%C5%95.jpg");
    expect(await get("销售 2026.jpg")).toBe("attachment; filename=\"__ 2026.jpg\"; filename*=UTF-8''%E9%94%80%E5%94%AE%202026.jpg");
    expect(await get("a;b*c.jpg")).toBe('attachment; filename="a_b_c.jpg"');
  });

  it("a multipart body it can't read is a 400 like Starlette's", async () => {
    env = await makeServer();
    const bad = (contentType: string) => env.app.inject({ method: "POST", url: "/api/uploads", payload: "garbage", headers: { ...applicant, "content-type": contentType } });
    expect((await bad("multipart/form-data; boundary=xx")).json()).toEqual({ detail: "Invalid multipart data." });
    expect((await bad("multipart/form-data")).json()).toEqual({ detail: "Missing boundary in multipart." });
  });
});
