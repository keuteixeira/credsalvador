// End to end: the three seeded demo requests go through the Node API (upload the demo statements,
// POST /api/submissions, let the job run) and the stored analysis must match golden/analysis/*.json
// under the golden/README.md rule. The clock is pinned like backend/demo/golden.py pins it: today
// 2026-12-02 (noon UTC), rules-only, CNPJ answers from the fixtures, no social lookups. Nothing here
// touches the network.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/server.ts";
import { admin, applicant, makeServer, upload, type Env } from "./helpers.ts";
import { expectParity } from "./parity.ts";

const GOLDEN = join(import.meta.dirname, "../../golden");
const answers: Record<string, Record<string, unknown>> = JSON.parse(readFileSync(join(import.meta.dirname, "../src/demo/answers.json"), "utf8"));
const NOW = new Date("2026-12-02T12:00:00Z");

let env: Env;
beforeEach(() => {
  vi.stubEnv("LLM_DISABLED", "1");
  vi.stubEnv("CNPJ_FIXTURES", "1");
  vi.stubEnv("CNPJ_OFFLINE", "1");
  vi.stubEnv("SOCIAL_DISABLED", "1");
});
afterEach(async () => {
  await env.app.close();
  vi.unstubAllEnvs();
});

/** uuid.uuid5(NAMESPACE_URL, name): the ids backend/demo/golden.py gives the uploads (line ids are hashed from them). */
function uuid5(name: string): string {
  const h = createHash("sha1").update(Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex")).update(name).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** A server on the pinned clock, rules-only, whose uploads are numbered like the golden script's. */
async function server(scenario: string): Promise<Env> {
  const e = await makeServer();
  await e.app.close();
  let n = 0;
  const newId = () => uuid5(n < 100 ? `golden-upload-${scenario}-${n++}` : "unused");
  return { ...e, app: await buildServer(e.config, {}, { now: () => NOW, llm: async () => null, newId }) };
}

const golden = (name: string) => {
  const { case: _case, ...rest } = JSON.parse(readFileSync(join(GOLDEN, "analysis", `${name}.json`), "utf8"));
  return rest;
};
const fixture = (name: string) => readFileSync(join(GOLDEN, "fixtures", name));

async function submit(draft: string, a: Record<string, unknown>) {
  const sent = await env.app.inject({ method: "POST", url: "/api/submissions", payload: { answers: a, draft_id: draft }, headers: applicant });
  expect(sent.statusCode).toBe(200);
  await env.app.analysesIdle();
  const { id } = sent.json();
  const body = (await env.app.inject({ method: "GET", url: `/api/requests/${id}`, headers: admin })).json();
  expect(body.analysis.status, body.analysis.error).toBe("done");
  return { id, sent: sent.json(), body };
}

describe("the golden analyses through the API", () => {
  it("organizada: three monthly OFX files", async () => {
    env = await server("organizada");
    const draft = "draft-organizada-1";
    for (const month of ["setembro", "outubro", "novembro"]) {
      const name = `extrato-${month}.ofx`;
      expect((await upload(env.app, draft, name, fixture(`seed-organizada-${name}`))).statusCode).toBe(200);
    }
    const { body, sent } = await submit(draft, answers.organizada!);
    const want = golden("organizada");
    expectParity(body.analysis.result, want);
    expect(body.analysis).toMatchObject({ llm_model: null, config_version: want.score.config_version });
    expect(sent.score).toEqual({
      overall_0_100: expect.any(Number), complete: expect.any(Boolean), dimensions: expect.any(Object), pending: expect.any(Array), config_version: want.score.config_version,
    });
    expect(body.uploads).toHaveLength(3);
  });

  it("mistura: one Open Finance JSON", async () => {
    env = await server("mistura");
    const draft = "draft-mistura-1";
    expect((await upload(env.app, draft, "extrato-openfinance.json", fixture("seed-mistura-extrato-openfinance.json"))).statusCode).toBe(200);
    expectParity((await submit(draft, answers.mistura!)).body.analysis.result, golden("mistura"));
  });

  it("irregular: a password-protected PDF, opened with the applicant's CNPJ/CPF digits", async () => {
    env = await server("irregular");
    const draft = "draft-irregular-1";
    const form = { cnpj: "53728194000102", cpf: "74931526837" }; // the seed's applicant, as golden/transactions records
    const sent = await upload(env.app, draft, "extrato-3-meses.pdf", fixture("seed-irregular-extrato-3-meses.pdf"), undefined, form);
    expect([sent.statusCode, sent.json().statement?.status]).toEqual([200, "ok"]);
    expectParity((await submit(draft, answers.irregular!)).body.analysis.result, golden("irregular"));
  });

  it("the preliminary score is the analysis' score before D2 (same rules, no LLM)", async () => {
    env = await server("organizada");
    const draft = "draft-organizada-2";
    for (const month of ["setembro", "outubro", "novembro"]) await upload(env.app, draft, `e-${month}.ofx`, fixture(`seed-organizada-extrato-${month}.ofx`));
    const { sent, body } = await submit(draft, answers.organizada!);
    const full = body.analysis.result.score;
    expect(sent.score.overall_0_100).toBe(full.overall_0_100);
    expect(sent.score.pending).toEqual(full.missing);
    expect(JSON.stringify(sent.score)).not.toContain("evidence");
  });
});
