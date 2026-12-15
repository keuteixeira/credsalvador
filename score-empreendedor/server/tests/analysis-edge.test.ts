// Edge inputs (empty statements, a single line, gaps of whole months, a year boundary, weeks split
// across months, negative and zero totals, ties between classification rules). Each expected value
// in fixtures/analysis-edge.json is what the Python backend answers (see fixtures/analysis_edge.py, removed; it is at projectsbyif/cda_5@5b3204e).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Owner, classify, type TxDict } from "../src/analysis/classify.ts";
import { summariseFlows } from "../src/analysis/flows.ts";
import { pyRound } from "../src/analysis/numbers.ts";
import { compute } from "../src/analysis/stats.ts";
import { expectParity } from "./parity.ts";

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/analysis-edge.json"), "utf8"));
const owner = new Owner("Maria das Graças Souza", "527.183.946-09", "48.192.736/0001-35");

describe("stats and flows", () => {
  it.each(Object.entries(fixture.stats_flows))("%s", (_name, c: any) => {
    expectParity(compute(c.txs, { today: c.today, statedBalances: c.stated, loanAmount: c.loan }), c.stats);
    expectParity(summariseFlows(c.txs, c.today), c.flows);
  });

  it("covers the period edges the fixture is meant to hit", () => {
    const f = fixture.stats_flows;
    expect(f.empty.stats).toEqual({ disponivel: false });
    expect(f.year_boundary_and_last_six_months.stats.meses).toHaveLength(6); // the 7th and 8th months are dropped
    expect(f.gap_of_whole_months.stats.meses).toEqual(["2026-06", "2026-09"]);
    expect(f.weeks_split_across_months.flows.semanas.some((w: any) => w.parcial)).toBe(true);
    expect(f.all_zero_sales.stats.mes_mais_forte).toBeNull();
  });
});

describe("impossible calendar dates", () => {
  // Python raises on these; the port drops the line, so it never lands in another month's bucket.
  const bad = (date: string): TxDict => ({ date, amount: "999.00", description: "x", categoria: "venda" });
  const good: TxDict[] = [{ date: "2026-10-05", amount: "10.00", description: "x", categoria: "venda" }];
  it.each(["2026-02-30", "2026-13-01", "2026-04-31", "2025-02-29", "20261005", "x"])("drops %s", (date) => {
    const txs = [...good, bad(date), bad("2026-02-30")];
    const s = compute(txs, { today: "2026-12-02" });
    if (!s.disponivel) throw new Error("expected stats");
    expect([s.meses, s.vendas_media_mensal, s.n_lancamentos]).toEqual([["2026-10"], 10, 1]);
    expect(summariseFlows(txs, "2026-12-02")).toEqual(summariseFlows(good, "2026-12-02"));
  });
  it("ignores a stated balance with an impossible date", () => {
    const s = compute(good, { today: "2026-12-02", statedBalances: [["2026-10-32", "5.00"]] });
    if (!s.disponivel) throw new Error("expected stats");
    expect(s.saldo_medio).toBeNull();
  });
});

describe("classification", () => {
  it.each(Object.entries(fixture.classify))("%s", async (_name, c: any) => {
    const [out, warnings] = await classify(c.txs, { owner });
    expect(out).toStrictEqual(c.classified);
    expect(warnings).toStrictEqual(c.warnings);
  });
});

describe("pyRound", () => {
  it("rounds exact ties to even and everything else to nearest, like Python's round()", () => {
    // Values from Python: round(0.125, 2) == 0.12, round(0.375, 2) == 0.38, round(2.675, 2) == 2.67 (binary 2.67499...),
    // round(1.005, 2) == 1.0, round(0.25, 1) == 0.2, round(-0.125, 2) == -0.12, round(100.125, 2) == 100.12
    expect([0.125, 0.375, 2.675, 1.005, -0.125, 100.125].map((x) => pyRound(x, 2))).toEqual([0.12, 0.38, 2.67, 1, -0.12, 100.12]);
    expect([0.25, 0.35, 0.75].map((x) => pyRound(x, 1))).toEqual([0.2, 0.3, 0.8]);
    expect(Object.is(pyRound(-0, 2), -0)).toBe(true);
  });
});

