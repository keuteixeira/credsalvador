// Every in-scope fixture in golden/fixtures, parsed by the Node port, must equal the Python output
// saved in golden/transactions (strings, dates and amounts exactly). Encrypted PDFs also get their
// "without_password" status checked, and are parsed with the password the golden file recorded.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStatement } from "../src/statements/index.ts";
import { toSummary, transactionToDict, type ParsedStatement } from "../src/statements/model.ts";

const GOLDEN = join(import.meta.dirname, "../../golden");

const cases = readdirSync(join(GOLDEN, "transactions"))
  .map((f) => ({ name: f.replace(/\.json$/, ""), expected: JSON.parse(readFileSync(join(GOLDEN, "transactions", f), "utf8")) }));

const asGolden = (st: ParsedStatement) => ({
  ...toSummary(st),
  transactions: st.transactions.map(transactionToDict),
  balances: st.balances.map(([date, amount]) => [date, amount.toFixed(2)]),
});

describe("golden snapshot", () => {
  it("covers every fixture format", () => {
    const formats = new Set(cases.map((c) => c.expected.format));
    expect(formats).toEqual(new Set(["pdf", "csv", "xlsx", "xls", "ods", "openfinance", "docx", "ofx", "qif"]));
    expect(cases.length).toBeGreaterThan(30);
  });

  it.each(cases)("$name", async ({ name, expected }) => {
    const { fixture, passwords, without_password, ...want } = expected;
    const data = readFileSync(join(GOLDEN, "fixtures", name));
    const got = await parseStatement(data, name, { passwords });
    expect(asGolden(got)).toStrictEqual(want);
    if (without_password !== undefined) expect((await parseStatement(data, name)).status).toBe(without_password);
  });
});
