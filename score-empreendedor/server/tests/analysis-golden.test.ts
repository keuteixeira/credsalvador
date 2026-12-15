// The Node analysis, rules-only, must reproduce golden/analysis/*.json (from the Python backend,
// "today" pinned to 2026-12-02): ids, categories, stats and flows. Strings and integers match
// exactly; floats to 2 decimal places (golden/README.md, "Comparison rule").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Owner, assignIds, classify, type TxDict } from "../src/analysis/classify.ts";
import { summariseFlows } from "../src/analysis/flows.ts";
import { compute } from "../src/analysis/stats.ts";
import { expectParity } from "./parity.ts";

const GOLDEN = join(import.meta.dirname, "../../golden/analysis");

// The seeded applicants (backend/demo/seed.py).
const CASES = [
  { name: "organizada", owner: new Owner("Maria das Graças Souza", "527.183.946-09", "48.192.736/0001-35"), loan: 4640 },
  { name: "mistura", owner: new Owner("Joana Pereira Lima", "638.294.157-37", "51.937.482/0001-41"), loan: 2950 },
  { name: "irregular", owner: new Owner("Carla Santos de Jesus", "749.315.268-37", "53.728.194/0001-02"), loan: 3400 },
];

describe.each(CASES)("golden analysis: $name", ({ name, owner, loan }) => {
  const golden = JSON.parse(readFileSync(join(GOLDEN, `${name}.json`), "utf8"));
  const classified: TxDict[] = golden.statement.transactions;
  const raw = classified.map(({ id, categoria, fonte, ...rest }) => rest);

  it("assigns the same ids and categories rules-only", async () => {
    const [out, warnings] = await classify(assignIds(raw), { owner });
    expect(out).toStrictEqual(classified);
    expect(warnings).toStrictEqual(golden.statement.warnings.filter((w: string) => w.startsWith("Modelo local")));
  });

  it("computes the same stats", () => {
    const stats = compute(classified, { today: golden.today, statedBalances: golden.statement.stated_balances, loanAmount: loan });
    expectParity(stats, golden.statement.stats);
  });

  it("computes the same flows", () => {
    expectParity(summariseFlows(raw, golden.today), golden.statement.flows);
  });
});
