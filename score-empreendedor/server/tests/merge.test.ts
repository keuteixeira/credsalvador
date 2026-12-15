// Ported from tests/test_statements_merge.py. The Python demo-generator cases are replaced by golden fixtures;
// the scenario-shape checks (test_demo_scenarios_*) test the Python generator itself and stay there.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import { parseStatement } from "../src/statements/index.ts";
import { coverage, expectedMonths, mergeStatements, monthLabel } from "../src/statements/merge.ts";
import { newStatement, newTransaction, type ParsedStatement, type Transaction } from "../src/statements/model.ts";

const tx = (day: number, amount: string, description = "PIX RECEBIDO - ANA B", fitid: string | null = null, month = 9): Transaction =>
  newTransaction({ date: `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, amount: new Decimal(amount), description, fitid });

const st = (txs: Transaction[], periodStart: string | null = null, periodEnd: string | null = null): ParsedStatement =>
  newStatement({ format: "csv", method: "tabular", status: "ok", transactions: txs, periodStart, periodEnd });

it("lists the last closed months", () => {
  expect(expectedMonths("2026-12-02")).toEqual([[2026, 9], [2026, 10], [2026, 11]]);
  expect(expectedMonths("2027-01-15")).toEqual([[2026, 10], [2026, 11], [2026, 12]]);
  expect(expectedMonths("2026-03-01", 1)).toEqual([[2026, 2]]);
});

it("labels months in Portuguese", () => {
  expect(monthLabel(2026, 9)).toBe("setembro de 2026");
  expect(monthLabel(2026, 3)).toBe("março de 2026");
});

describe("mergeStatements", () => {
  it("keeps identical sales inside one file", () => {
    expect(mergeStatements([st([tx(2, "25.00"), tx(2, "25.00")])])).toHaveLength(2);
  });

  it("dedupes across files by content", () => {
    const a = st([tx(2, "25.00"), tx(3, "-10.00", "TARIFA")]);
    const b = st([tx(3, "-10.00", "Tarifa "), tx(4, "30.00")]);
    expect(mergeStatements([a, b]).map((t) => [Number(t.date.slice(8)), t.amount.toFixed(2)])).toEqual([[2, "25.00"], [3, "-10.00"], [4, "30.00"]]);
  });

  it("counts each match once", () => {
    const a = st([tx(2, "25.00")]);
    const b = st([tx(2, "25.00"), tx(2, "25.00")]); // b has the second real sale a missed
    expect(mergeStatements([a, b])).toHaveLength(2);
  });

  it("dedupes by FITID and keeps distinct FITIDs", () => {
    const a = st([tx(2, "25.00", "PIX", "X1")]);
    expect(mergeStatements([a, st([tx(2, "25.00", "Pix recebido Ana", "X1")])])).toHaveLength(1);
    expect(mergeStatements([a, st([tx(2, "25.00", "PIX", "X2")])])).toHaveLength(2);
  });

  it("merges the same month from two real-format exports to one copy", async () => {
    const read = (f: string) => parseStatement(readFileSync(join(import.meta.dirname, "../../golden/fixtures", f)), f);
    const [nubank, semicolon] = [await read("organizada-nubank.csv"), await read("organizada-semicolon.csv")];
    const merged = mergeStatements([nubank, semicolon]);
    expect(merged).toHaveLength(nubank.transactions.length);
    expect(merged.map((t) => t.date)).toEqual(merged.map((t) => t.date).sort());
  });
});

describe("coverage", () => {
  it("reports a missing month", () => {
    const sep = st([tx(1, "10.00"), tx(29, "10.00")]); // spans by transactions
    const oct = st([tx(15, "10.00", "PIX", null, 10)], "2026-10-01", "2026-10-31"); // spans by stated period
    const cov = coverage([sep, oct], expectedMonths("2026-12-02"));
    expect(cov.map((c) => c.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(cov.map((c) => c.covered)).toEqual([true, true, false]);
    expect(cov.map((c) => c.n_transactions)).toEqual([2, 1, 0]);
    expect(cov[2]!.label).toBe("novembro de 2026");
  });

  it("does not cover a partial month", () => {
    const [c] = coverage([st([tx(8, "10.00"), tx(29, "10.00")])], [[2026, 9]]);
    expect([c!.covered, c!.n_transactions]).toEqual([false, 2]);
  });

  it("ignores files that are not ok", () => {
    const bad = newStatement({ format: "pdf", method: "none", status: "needs_password", periodStart: "2026-09-01", periodEnd: "2026-09-30" });
    expect(coverage([bad], [[2026, 9]])[0]!.covered).toBe(false);
  });
});
