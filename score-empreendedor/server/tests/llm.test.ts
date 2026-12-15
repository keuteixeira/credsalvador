// The AI SDK client with a stubbed model: nothing here reaches the network or a model.
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AiSdkClient, LLMUnavailable, createClient, defaultClient, ollamaAvailable } from "../src/llm.ts";
import { parseStatement } from "../src/statements/index.ts";

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const reply = (text: string) => ({ content: [{ type: "text" as const, text }], finishReason: { unified: "stop" as const, raw: undefined }, usage: USAGE, warnings: [] });
const stub = (text: string) => new MockLanguageModelV4({ doGenerate: async () => reply(text) });
const client = (model: MockLanguageModelV4, timeoutMs?: number) => new AiSdkClient("stub", model, timeoutMs);
const Schema = z.object({ resumo: z.string() });

describe("AiSdkClient.chatJson", () => {
  it("returns the parsed reply and asks for JSON with the schema, temperature 0 and no thinking", async () => {
    const model = stub('{"resumo": "ok"}');
    const ollama = new AiSdkClient("stub", model, 180_000, { ollama: { think: false } }); // what createClient builds for Ollama
    expect(await ollama.chatJson("sys", "usr", Schema)).toEqual({ resumo: "ok" });
    const call = model.doGenerateCalls[0]!;
    expect(call.temperature).toBe(0);
    expect(call.providerOptions).toEqual({ ollama: { think: false } });
    expect(call.responseFormat).toMatchObject({ type: "json", schema: { type: "object", required: ["resumo"] } });
    expect(JSON.stringify(call.prompt)).toContain("usr");
  });

  it("takes a plain JSON schema too (the spreadsheet hook's)", async () => {
    const model = stub('{"date_col": 0}');
    const schema = { type: "object", properties: { date_col: { type: "integer" } }, required: ["date_col"] };
    expect(await client(model).chatJson("s", "u", schema)).toEqual({ date_col: 0 });
    expect(model.doGenerateCalls[0]!.responseFormat).toMatchObject({ schema });
  });

  it.each([
    ["invalid JSON", () => stub("not json at all")],
    ["JSON that breaks the schema", () => stub('{"resumo": 3}')],
    ["a model error", () => new MockLanguageModelV4({ doGenerate: async () => { throw new Error("connect ECONNREFUSED"); } })],
    ["a timeout", () => new MockLanguageModelV4({ doGenerate: (opts) => new Promise((_, reject) => opts.abortSignal?.addEventListener("abort", () => reject(new Error("aborted")))) })],
  ])("throws LLMUnavailable on %s", async (_name, make) => {
    await expect(client(make(), 30).chatJson("s", "u", Schema)).rejects.toBeInstanceOf(LLMUnavailable);
  });

  it("does not retry a failing model", async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => { throw new Error("down"); } });
    await client(model).chatJson("s", "u", Schema).catch(() => {});
    expect(model.doGenerateCalls).toHaveLength(1);
  });
});

describe("provider factory and rules-only switch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("builds the Ollama client from the environment and rejects an unknown provider", () => {
    expect(createClient({ LLM_MODEL: "m1" }).model).toBe("m1");
    expect(createClient({}).model).toBe("gemma4:12b-mlx");
    expect(() => createClient({ LLM_PROVIDER: "nope" })).toThrow(/LLM_PROVIDER/);
  });

  it("sends temperature 0 and think off where Ollama reads them (the /api/chat body), like the Python client", async () => {
    let body: Record<string, unknown> = {};
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return Response.json({
        model: "m1", created_at: "2026-12-02T12:00:00Z", done: true, done_reason: "stop",
        message: { role: "assistant", content: '{"ok": true}' }, prompt_eval_count: 1, eval_count: 1,
      });
    });
    const reply = await createClient({ LLM_MODEL: "m1" }).chatJson("sys", "user", { type: "object" });
    expect(reply).toEqual({ ok: true });
    expect(body.options).toEqual({ temperature: 0 });
    expect(body.think).toBe(false);
  });

  it("LLM_DISABLED=1 forces rules-only without looking for Ollama", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(await defaultClient({ LLM_DISABLED: "1" })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["the model is pulled", { models: [{ name: "gemma4:12b-mlx" }] }, true],
    ["the model is pulled as :latest", { models: [{ name: "gemma4:12b-mlx:latest" }] }, true],
    ["another model is pulled", { models: [{ name: "llama3" }] }, false],
  ])("Ollama answers and %s", async (_name, body, expected) => {
    vi.stubGlobal("fetch", async () => Response.json(body));
    expect(await ollamaAvailable({})).toBe(expected);
    expect((await defaultClient({}))?.model ?? null).toBe(expected ? "gemma4:12b-mlx" : null);
  });

  it("Ollama stopped or answering an error means rules-only, never a throw", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
    expect(await defaultClient({})).toBeNull();
    vi.stubGlobal("fetch", async () => new Response("boom", { status: 500 }));
    expect(await defaultClient({})).toBeNull();
  });
});

describe("the spreadsheet column-mapping hook, served by the client", () => {
  const UNNAMED = new TextEncoder().encode("Quando;O quê;Quanto;Restou\n02/09/2026;VENDA;35,00;135,00\n03/09/2026;GAS;-120,00;15,00\n");
  const mapping = '{"has_header": true, "date_col": 0, "amount_col": 2, "credit_col": null, "debit_col": null, "description_col": 1, "balance_col": 3, "date_format": "dd/mm/yyyy", "decimal_sep": ","}';

  it("maps the columns with the model's answer", async () => {
    const st = await parseStatement(UNNAMED, "x.csv", { llm: client(stub(mapping)) });
    expect([st.method, st.status]).toEqual(["tabular-llm", "ok"]);
    expect(st.transactions.map((t) => t.amount.toFixed(2))).toEqual(["35.00", "-120.00"]);
  });

  it("is unreadable, with a warning, when the model fails", async () => {
    const st = await parseStatement(UNNAMED, "x.csv", { llm: client(stub("nonsense")) });
    expect(st.status).toBe("unreadable");
    expect(st.warnings).not.toHaveLength(0);
  });
});
