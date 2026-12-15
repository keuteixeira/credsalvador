// Ported from tests/test_analysis.py and tests/test_flows_business.py, plus the LLM paths run
// against a stubbed AI SDK model (valid JSON, invalid JSON, a failing model).
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { describe as describeBusiness } from "../src/analysis/business.ts";
import { Owner, assignIds, classify, type TxDict } from "../src/analysis/classify.ts";
import { summariseFlows } from "../src/analysis/flows.ts";
import { compute } from "../src/analysis/stats.ts";
import { brl, summarise } from "../src/analysis/summary.ts";
import { AiSdkClient } from "../src/llm.ts";

const OWNER = new Owner("Maria das Graças Souza", "527.183.946-09", "48.192.736/0001-35");
const tx = (d: string, amount: number, desc: string, extra: Partial<TxDict> = {}): TxDict => ({ date: d, amount: String(amount), description: desc, ...extra });

/** A model that labels "N: [sign] DESCRIPTION" lines from a map, like FakeLLM in the Python tests. */
function labelling(labels: Record<string, string>) {
  const model = new MockLanguageModelV4({
    doGenerate: async (opts) => {
      const user = JSON.stringify(opts.prompt);
      const lines = [...user.matchAll(/(\d+): \[[+-]\] ([^\\"]*)/g)];
      const itens = lines.map(([, i, desc]) => ({ i: Number(i), categoria: labels[desc!] ?? "outro" }));
      return reply(JSON.stringify({ itens }));
    },
  });
  return { model, llm: new AiSdkClient("fake", model) };
}
const reply = (text: string) => ({
  content: [{ type: "text" as const, text }], finishReason: { unified: "stop" as const, raw: undefined }, warnings: [],
  usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
});
const failing = () => new AiSdkClient("broken", new MockLanguageModelV4({ doGenerate: async () => { throw new Error("down"); } }));

describe("classify", () => {
  it("applies the owner, tax, fee and loan rules", async () => {
    const txs = assignIds([
      tx("2026-09-05", -1500, "PIX ENVIADO - MARIA DAS GRACAS SOUZA"),
      tx("2026-09-06", 200, "PIX RECEBIDO MARIA G SOUZA", { counterparty_doc: "52718394609" }),
      tx("2026-09-20", -75.9, "PAGAMENTO DAS - SIMPLES NACIONAL"),
      tx("2026-09-21", -29.9, "TARIFA PACOTE SERVICOS"),
      tx("2026-09-22", -310, "PARCELA EMPRESTIMO 3/12"),
      tx("2026-09-23", -50, "PIX ENVIADO", { counterparty_doc: "99999999999" }),
    ]);
    const [out] = await classify(txs, { owner: OWNER });
    expect(out.slice(0, 5).map((t) => t.categoria)).toEqual(["retirada", "transferencia_propria", "imposto", "tarifa", "emprestimo_parcela"]);
    expect(out.slice(0, 5).every((t) => t.fonte === "regra")).toBe(true);
    // A different document is not the owner, even without a name in the text.
    expect([out[5]!.categoria, out[5]!.fonte]).toEqual(["despesa_negocio", "palavra-chave"]);
  });

  it("sales rule, and the model is asked one digit-free question per description", async () => {
    const txs = assignIds([
      tx("2026-09-05", 32, "PIX RECEBIDO - ANA S"), tx("2026-09-05", 300, "REPASSE MAQUININHA"),
      tx("2026-09-06", -35, "IFOOD *PEDIDO 8812"), tx("2026-09-07", -41, "IFOOD *PEDIDO 9931"),
    ]);
    const { model, llm } = labelling({ "IFOOD PEDIDO": "despesa_pessoal" });
    const [out] = await classify(txs, { owner: OWNER, llm });
    expect(out.map((t) => [t.categoria, t.fonte])).toEqual([
      ["venda", "regra"], ["venda", "regra"], ["despesa_pessoal", "llm"], ["despesa_pessoal", "llm"]]);
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("falls back to keywords without a model, with a warning", async () => {
    const txs = assignIds([
      tx("2026-09-05", -80, "SALAO BELEZA DIVA"), tx("2026-09-05", -412.3, "ATACADAO SA"),
      tx("2026-09-05", -12, "HORTIFRUTI BETERRABA"), tx("2026-09-05", 32, "PIX RECEBIDO - ANA S"),
    ]);
    const [out, warnings] = await classify(txs, { owner: OWNER });
    expect(out.map((t) => t.categoria)).toEqual(["despesa_pessoal", "despesa_negocio", "despesa_negocio", "venda"]);
    expect(warnings).toHaveLength(1);
  });

  it("labels unique descriptions once and serves the second run from the cache", async () => {
    const txs = assignIds([tx("2026-09-05", -45, "PADARIA PAO QUENTE"), tx("2026-09-06", -45, "PADARIA PAO QUENTE"), tx("2026-09-07", -120, "LOJA DO ZE")]);
    const { model, llm } = labelling({ "PADARIA PAO QUENTE": "despesa_negocio", "LOJA DO ZE": "despesa_pessoal" });
    const cache: Record<string, { categoria: string }> = {};
    const opts = {
      owner: OWNER, llm, modelName: "fake", businessContext: "Lanchonete",
      cacheGet: (keys: string[]) => Object.fromEntries(keys.filter((k) => k in cache).map((k) => [k, cache[k]!])),
      cachePut: (items: typeof cache) => void Object.assign(cache, items),
    };
    const [out] = await classify(txs, opts);
    expect(out.map((t) => t.categoria)).toEqual(["despesa_negocio", "despesa_negocio", "despesa_pessoal"]);
    expect(out.every((t) => t.fonte === "llm")).toBe(true);
    expect([model.doGenerateCalls.length, Object.keys(cache).length]).toEqual([1, 2]);
    await classify(txs, opts);
    expect(model.doGenerateCalls).toHaveLength(1); // served from the cache
  });

  it("ignores a label against the direction of the money", async () => {
    const [out] = await classify(assignIds([tx("2026-09-05", 50, "CREDITO JOAO")]), { owner: OWNER, llm: labelling({ "CREDITO JOAO": "despesa_pessoal" }).llm });
    expect([out[0]!.categoria, out[0]!.fonte]).toEqual(["venda", "palavra-chave"]);
  });

  it.each([
    ["a failing model", failing()],
    ["invalid JSON", new AiSdkClient("bad", new MockLanguageModelV4({ doGenerate: async () => reply("not json") }))],
  ])("falls back to keywords, with a warning and no throw, on %s", async (_name, llm) => {
    const [out, warnings] = await classify(assignIds([tx("2026-09-05", -80, "NETFLIX.COM")]), { owner: OWNER, llm });
    expect([out[0]!.categoria, out[0]!.fonte]).toEqual(["despesa_pessoal", "palavra-chave"]);
    expect(warnings).toEqual(["O modelo local não respondeu; parte dos lançamentos foi classificada por palavras-chave."]);
  });

  it("skips only the bad item of a reply: unknown category, non-integer or out-of-range index, wrong types", async () => {
    const txs = assignIds([tx("2026-09-05", -1, "AAA"), tx("2026-09-05", -1, "NETFLIX"), tx("2026-09-05", -1, "CCC"), tx("2026-09-05", -1, "DDD"), tx("2026-09-05", -1, "EEE")]);
    const items = [{ i: 0, categoria: "inventada" }, { i: 1.5, categoria: "despesa_negocio" }, { i: 2, categoria: "despesa_pessoal" },
      { i: 9, categoria: "despesa_pessoal" }, { i: "3", categoria: "despesa_pessoal" }, null, { i: 4, categoria: 7 }];
    const model = new MockLanguageModelV4({ doGenerate: async () => reply(JSON.stringify({ itens: items })) });
    const [out, warnings] = await classify(txs, { owner: OWNER, llm: new AiSdkClient("m", model) });
    expect(out.map((t) => [t.categoria, t.fonte])).toEqual([
      ["despesa_negocio", "palavra-chave"], ["despesa_pessoal", "palavra-chave"], ["despesa_pessoal", "llm"],
      ["despesa_negocio", "palavra-chave"], ["despesa_negocio", "palavra-chave"]]);
    expect(warnings).toEqual([]);
    // the model is still asked for the strict shape
    expect(JSON.stringify(model.doGenerateCalls[0]!.responseFormat)).toContain('"enum"');
  });

  it("splits the questions in batches and keeps the labels of the batches that worked", async () => {
    const txs = assignIds([tx("2026-09-05", -1, "AAA"), tx("2026-09-05", -1, "BBB"), tx("2026-09-05", -1, "CCC")]);
    let calls = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        if (++calls === 2) throw new Error("down");
        return reply('{"itens":[{"i":0,"categoria":"despesa_pessoal"}]}');
      },
    });
    const [out, warnings] = await classify(txs, { owner: OWNER, llm: new AiSdkClient("m", model), batchSize: 2 });
    expect(out.map((t) => [t.categoria, t.fonte])).toEqual([
      ["despesa_pessoal", "llm"], ["despesa_negocio", "palavra-chave"], ["despesa_negocio", "palavra-chave"]]);
    expect(warnings).toHaveLength(1);
  });

  it("gives stable ids that tell identical lines apart", () => {
    const lines = () => assignIds([tx("2026-09-05", 30, "PIX RECEBIDO"), tx("2026-09-05", 30, "PIX RECEBIDO")]);
    const [a, b] = [lines(), lines()];
    expect(a[0]!.id).not.toBe(a[1]!.id);
    expect(a.map((t) => t.id)).toEqual(b.map((t) => t.id));
  });
});

/** Daily sales of `sales` on days 1-28, one supplier purchase, one withdrawal, `personal` personal outflows. */
function month(year: number, m: number, sales: number, personal = 0, balanceStart = 1000): [TxDict[], number] {
  const out: TxDict[] = [];
  let bal = balanceStart;
  const ym = `${year}-${String(m).padStart(2, "0")}`;
  for (let day = 1; day <= 28; day++) {
    bal += sales;
    out.push(tx(`${ym}-${String(day).padStart(2, "0")}`, sales, "PIX RECEBIDO", { categoria: "venda", balance: String(bal) }));
  }
  const extra: [number, string][] = [[-sales * 10, "despesa_negocio"], [-sales * 8, "retirada"], ...Array.from({ length: personal }, (): [number, string] => [-20, "despesa_pessoal"])];
  for (const [amount, cat] of extra) {
    bal += amount;
    out.push(tx(`${ym}-28`, amount, cat, { categoria: cat, balance: String(bal) }));
  }
  return [out, bal];
}

describe("stats", () => {
  it("monthly sums, balance and weekly regularity", () => {
    let txs: TxDict[] = [];
    let bal = 1000;
    for (const [m, personal] of [[9, 1], [10, 3], [11, 2]] as const) {
      const [part, next] = month(2026, m, 100, personal, bal);
      txs = txs.concat(part);
      bal = next;
    }
    const s = compute(txs, { today: "2026-12-02", loanAmount: 3000 });
    if (!s.disponivel) throw new Error("expected stats");
    expect(s.meses).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(s.vendas_media_mensal).toBeCloseTo(2800);
    expect(s.despesas_pessoais_por_mes).toBeCloseTo(2);
    expect(s.despesas_pessoais_max_mes).toBe(3);
    expect(s.retiradas_total).toBeCloseTo(2400);
    expect(s.meses_com_retirada).toBe(3);
    expect(s.saldo_medio_fonte).toBe("extrato");
    expect(s.saldo_medio!).toBeGreaterThan(1000);
    expect(s.razao_saldo_vendas_pct).toBeCloseTo(100 * s.saldo_medio! / 2800, 1);
    expect(s.semanas_sem_venda).toBe(0);
    // Surplus = sales - business outflows = 2800 - 1000 = 1800 -> 3000 / (0.3 * 1800) -> 6 months.
    expect(s.sobra_media_mensal).toBeCloseTo(1800);
    expect(s.meses_pagamento_saudavel).toBe(6);
  });

  it("ignores the current month and needs an anchor for the balance", () => {
    const s = compute([tx("2026-11-03", 100, "PIX", { categoria: "venda" }), tx("2026-12-01", 100, "PIX", { categoria: "venda" })], { today: "2026-12-02" });
    if (!s.disponivel) throw new Error("expected stats");
    expect(s.meses).toEqual(["2026-11"]);
    expect([s.saldo_medio, s.razao_saldo_vendas_pct]).toEqual([null, null]);
  });

  it("anchors on a stated balance", () => {
    const txs = [tx("2026-11-03", 100, "PIX", { categoria: "venda" }), tx("2026-11-20", -50, "X", { categoria: "despesa_negocio" })];
    const s = compute(txs, { today: "2026-12-02", statedBalances: [["2026-11-30", "550.00"]] });
    if (!s.disponivel) throw new Error("expected stats");
    expect(s.saldo_medio_fonte).toBe("saldo informado");
    // Opening 500 until the 2nd, 600 from the 3rd to the 19th, 550 from the 20th.
    expect(s.saldo_medio).toBeCloseTo((2 * 500 + 17 * 600 + 11 * 550) / 30, 2);
  });

  it("skips a missing month and an early stated balance", () => {
    let txs: TxDict[] = [];
    let bal = 1000;
    for (const m of [9, 11]) { // October missing
      const [part, next] = month(2026, m, 100, 0, bal);
      txs = txs.concat(part);
      bal = next;
    }
    const s = compute(txs, { today: "2026-12-02" });
    if (!s.disponivel) throw new Error("expected stats");
    expect(s.meses).toEqual(["2026-09", "2026-11"]);
    expect(s.semanas_sem_venda).toBe(0); // October's weeks don't count as weeks without sales
    const noBalance = txs.map(({ balance, ...rest }) => rest);
    const s2 = compute(noBalance, { today: "2026-12-02", statedBalances: [["2026-08-31", "999.00"]] });
    if (!s2.disponivel) throw new Error("expected stats");
    expect(s2.saldo_medio).toBeNull();
  });

  it("is unavailable for an empty statement", () => {
    expect(compute([], { today: "2026-12-02" })).toEqual({ disponivel: false });
  });
});

describe("flows", () => {
  const f = (txs: TxDict[]) => summariseFlows(txs, "2026-12-02");

  it("by month and week, with growth", () => {
    const flows = f([tx("2026-09-02", 1000, "x"), tx("2026-09-03", -400, "x"), tx("2026-10-06", 1100, "x"), tx("2026-11-10", 1200, "x"),
      tx("2026-11-11", -300, "x"), tx("2026-12-01", 999, "x")]); // December is the current month: left out
    if (!flows.disponivel) throw new Error("expected flows");
    expect(flows.meses.map((m) => m.periodo)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(flows.meses.map((m) => m.rotulo)).toEqual(["set/26", "out/26", "nov/26"]);
    expect(flows.meses[0]).toEqual({ periodo: "2026-09", rotulo: "set/26", entradas: 1000, saidas: 400, liquido: 600 });
    expect(flows.crescimento).toEqual({ de: "setembro", ate: "novembro", pct: 20 });
    expect([flows.totais.entradas, flows.totais.n_lancamentos]).toEqual([3300, 5]);
    const weeks = flows.semanas;
    // Monday 31/08 to Sunday 06/12 spans the three months; the edge weeks are partial.
    expect([weeks[0]!.periodo, weeks[0]!.parcial]).toEqual(["2026-08-31", true]);
    expect(weeks.at(-1)!.parcial).toBe(true);
    expect(weeks.slice(1, -1).some((w) => w.parcial)).toBe(false);
    expect(weeks.reduce((a, w) => a + w.entradas, 0)).toBeCloseTo(3300);
  });

  it("is unavailable when empty or only the current month", () => {
    expect(f([])).toEqual({ disponivel: false });
    expect(f([tx("2026-12-01", 10, "x")])).toEqual({ disponivel: false });
  });
});

const CNPJ = {
  cnpj: "48192736000135",
  nome_fantasia: "Sabor da Gracinha",
  cnae_principal: { codigo: "5620104", descricao: "Fornecimento de alimentos preparados preponderantemente para consumo domiciliar" },
  cnaes_secundarios: [{ codigo: "5611203", descricao: "Lanchonetes, casas de chá, de sucos e similares" }],
};

describe("business description", () => {
  const modelReturning = (text: string) => {
    const model = new MockLanguageModelV4({ doGenerate: async () => reply(text) });
    return { model, llm: new AiSdkClient("fake", model) };
  };

  it("comes from the model, with whitespace squeezed, and is cached", async () => {
    const { model, llm } = modelReturning('{"resumo": "Vendo comida pronta  para levar para casa e lanches."}');
    const cache: Record<string, any> = {};
    const opts = { cacheGet: (keys: string[]) => Object.fromEntries(keys.filter((k) => k in cache).map((k) => [k, cache[k]])), cachePut: (i: object) => void Object.assign(cache, i) };
    expect(await describeBusiness(CNPJ, llm, opts)).toEqual({ resumo: "Vendo comida pronta para levar para casa e lanches.", fonte: "llm" });
    await describeBusiness(CNPJ, llm, opts);
    expect(model.doGenerateCalls).toHaveLength(1);
    const prompt = JSON.stringify(model.doGenerateCalls[0]!.prompt);
    expect(prompt).toContain("Lanchonetes");
    expect(prompt).not.toContain("Sabor da Gracinha"); // only the CNAE texts go to the model
  });

  it("cuts a reply over 260 characters to 300 instead of rejecting it, and asks for 260", async () => {
    const { model, llm } = modelReturning(JSON.stringify({ resumo: "x".repeat(400) }));
    expect(await describeBusiness(CNPJ, llm)).toEqual({ resumo: "x".repeat(300), fonte: "llm" });
    expect(JSON.stringify(model.doGenerateCalls[0]!.responseFormat)).toContain('"maxLength":260');
  });

  it("is the main CNAE text without a model, with an empty reply, or when the model fails", async () => {
    const want = { resumo: CNPJ.cnae_principal.descricao, fonte: "cnae" };
    expect(await describeBusiness(CNPJ, null)).toEqual(want);
    expect(await describeBusiness(CNPJ, modelReturning('{"resumo": "   "}').llm)).toEqual(want);
    expect(await describeBusiness(CNPJ, modelReturning("garbage").llm)).toEqual(want);
    expect(await describeBusiness(CNPJ, failing())).toEqual(want);
    expect(await describeBusiness({ cnpj: "1" }, modelReturning('{"resumo": "x"}').llm)).toEqual({ resumo: "", fonte: "cnae" });
  });
});

describe("summary", () => {
  const stats = compute(
    [tx("2026-10-05", 1234.5, "PIX", { categoria: "venda" }), tx("2026-10-06", -100, "X", { categoria: "retirada" })],
    { today: "2026-12-02" },
  );

  it("sends the numbers formatted as reais and returns the model's text, at most four points", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => reply(JSON.stringify({ resumo: " Vendas estáveis. ", pontos_de_atencao: ["a", " ", "b"] })),
    });
    expect(await summarise(stats, "Lanchonete", new AiSdkClient("fake", model))).toEqual({ resumo: "Vendas estáveis.", pontos_de_atencao: ["a", "b"] });
    const prompt = JSON.stringify(model.doGenerateCalls[0]!.prompt);
    expect(prompt).toContain("R$ 1.234,50");
    expect(prompt).toContain("Atividade: Lanchonete");
  });

  it("keeps the first four points of a longer list instead of rejecting the reply", async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => reply(JSON.stringify({ resumo: "ok", pontos_de_atencao: ["1", "2", "3", "4", "5", "6"] })) });
    expect(await summarise(stats, "", new AiSdkClient("fake", model))).toEqual({ resumo: "ok", pontos_de_atencao: ["1", "2", "3", "4"] });
    expect(JSON.stringify(model.doGenerateCalls[0]!.responseFormat)).toContain('"maxItems":4');
    // Python: `reply.get("pontos_de_atencao") or []` keeps the resumo when the list is null.
    const nullList = new MockLanguageModelV4({ doGenerate: async () => reply(JSON.stringify({ resumo: "ok", pontos_de_atencao: null })) });
    expect(await summarise(stats, "", new AiSdkClient("fake", nullList))).toEqual({ resumo: "ok", pontos_de_atencao: [] });
  });

  it("is null without a model, without stats, on an empty reply and on any model failure", async () => {
    const ok = (text: string) => new AiSdkClient("m", new MockLanguageModelV4({ doGenerate: async () => reply(text) }));
    expect(await summarise(stats, "", null)).toBeNull();
    expect(await summarise({ disponivel: false }, "", ok("{}"))).toBeNull();
    expect(await summarise(stats, "", ok('{"resumo": "", "pontos_de_atencao": []}'))).toBeNull();
    expect(await summarise(stats, "", ok("garbage"))).toBeNull();
    expect(await summarise(stats, "", failing())).toBeNull();
  });

  it("formats reais like Python's f'{x:,.2f}' with the separators swapped", () => {
    expect([brl(1234.5), brl(0), brl(-1234567.891), brl(0.125), brl(999.999), brl(null)]).toEqual(
      ["R$ 1.234,50", "R$ 0,00", "R$ -1.234.567,89", "R$ 0,12", "R$ 1.000,00", null]);
  });
});
