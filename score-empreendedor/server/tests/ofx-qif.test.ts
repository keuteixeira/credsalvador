// OFX and QIF parsers (ports of backend/statements/ofx.py and qif.py).
//
// Part 1 ports the OFX/QIF cases of tests/test_statements.py, reading the golden fixtures instead of the
// Python demo generator. Part 2 runs every case of ofx-qif-python.json: malformed and edge inputs whose
// expected result is whatever the Python backend returns (see ofx-qif-cases.py, removed; it is at projectsbyif/cda_5@5b3204e). Part 3 is the unit
// tests for what the parsers add to the shared helpers.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStatement } from "../src/statements/index.ts";
import { toSummary, transactionToDict, type ParsedStatement } from "../src/statements/model.ts";
import { decodeOfx } from "../src/statements/ofx.ts";

const GOLDEN_FIXTURES = join(import.meta.dirname, "../../golden/fixtures");
const fixture = (name: string) => readFileSync(join(GOLDEN_FIXTURES, name));
const enc = (s: string) => new TextEncoder().encode(s);
const amounts = (st: ParsedStatement) => st.transactions.map((t) => t.amount.toFixed(2));
const asJson = (st: ParsedStatement) => ({
  ...toSummary(st),
  transactions: st.transactions.map(transactionToDict),
  balances: st.balances.map(([date, amount]) => [date, amount.toFixed(2)]),
});

describe("OFX (ported from tests/test_statements.py)", () => {
  it("reads cp1252 with a BOM, blank lines and BRT dates", async () => {
    const st = await parseStatement(fixture("inline-ofx-sgml-bom.ofx"), "extrato.ofx");
    expect([st.format, st.method, st.status]).toEqual(["ofx", "ofx", "ok"]);
    expect([st.bank, st.account]).toEqual(["Itaú", "56789-0"]);
    expect([st.periodStart, st.periodEnd]).toEqual(["2026-09-01", "2026-09-30"]);
    expect(st.balances.map(([d, a]) => [d, a.toFixed(2)])).toEqual([["2026-09-30", "1234.56"]]);
    const [first, second] = st.transactions;
    // 22:00 BRT must stay on the 15th, not slide into the 16th (UTC)
    expect([first!.date, first!.amount.toFixed(2)]).toEqual(["2026-09-15", "35.00"]);
    expect([first!.description, first!.fitid]).toEqual(["PIX RECEBIDO - JOÃO S", "A1"]);
    expect([second!.amount.toFixed(2), second!.kind]).toEqual(["-75.90", "DEBIT"]);
  });

  it("falls back to the regex reader on malformed OFX", async () => {
    // decimal comma, ISO date, no </BANKTRANLIST>, and "<<garbage>>" inside STMTRS
    const st = await parseStatement(fixture("inline-ofx-malformed.ofx"), "extrato.ofx");
    expect([st.status, st.method]).toEqual(["ok", "ofx-regex"]);
    expect(amounts(st)).toEqual(["35.00", "-75.90"]);
    expect(st.transactions.map((t) => t.date)).toEqual(["2026-09-15", "2026-09-20"]);
    expect(st.periodEnd).toBe("2026-09-30");
  });

  it("drops duplicate FITIDs (and sniffs OFX in a .txt)", async () => {
    const st = await parseStatement(fixture("inline-ofx-duplicate-fitid.txt"), "extrato.txt");
    expect(st.format).toBe("ofx");
    expect(st.transactions).toHaveLength(2);
    expect(st.transactions.every((t) => t.fitid === null)).toBe(true);
    expect(st.warnings).not.toHaveLength(0);
  });

  it("round-trips a full statement (the Python demo_roundtrip test, on maria-extrato.ofx)", async () => {
    const data = fixture("maria-extrato.ofx");
    const st = await parseStatement(data, "bb.ofx");
    const text = data.toString("latin1");
    expect(st.status).toBe("ok");
    expect(st.bank).toBe("Banco do Brasil");
    expect(st.transactions).toHaveLength(text.match(/<STMTTRN>/g)!.length);
    expect(amounts(st)).toEqual([...text.matchAll(/<TRNAMT>(-?[\d.]+)/g)].map((m) => Number(m[1]).toFixed(2)));
    expect(st.balances.at(-1)![1].toFixed(2)).toBe(/<LEDGERBAL>\s*<BALAMT>(-?[\d.]+)/.exec(text)![1]);
  });

  it.each([
    [enc(""), "x.ofx"], [enc("<OFX>nothing here</OFX>"), "x.ofx"], [enc("OFXHEADER:100\n\n"), "x.ofx"],
    [Uint8Array.from({ length: 2048 }, (_, i) => i % 256), "x.ofx"],
  ])("%#: garbage is unreadable", async (data, name) => {
    const st = await parseStatement(data, name);
    expect(st.status).toBe("unreadable");
    expect(st.warnings).not.toHaveLength(0);
    expect(st.transactions).toHaveLength(0);
  });
});

describe("QIF (ported from tests/test_statements.py)", () => {
  it("reads US dates, the 9/16'26 form and thousands", async () => {
    const data = enc("!Type:Bank\nD09/15/2026\nT-75.90\nPPAGAMENTO DAS\n^\nD9/16'26\nT1,234.56\nPPIX RECEBIDO\nMvenda\n^\n");
    const st = await parseStatement(data, "money.qif");
    expect([st.format, st.method, st.status]).toEqual(["qif", "qif", "ok"]);
    expect(st.transactions.map((t) => t.date)).toEqual(["2026-09-15", "2026-09-16"]);
    expect(amounts(st)).toEqual(["-75.90", "1234.56"]);
    expect(st.transactions[1]!.description).toBe("PIX RECEBIDO venda");
    expect(st.warnings).toEqual([]);
  });

  it("assumes Brazilian dates when nothing decides, and warns", async () => {
    const st = await parseStatement(enc("!Type:Bank\nD05/10/2026\nT-10,00\nPTARIFA\n^\n"), "x.qif");
    expect(st.transactions[0]!.date).toBe("2026-10-05");
    expect(st.warnings).not.toHaveLength(0);
  });

  it("reads the golden QIF fixtures", async () => {
    const us = await parseStatement(fixture("inline-qif-us.qif"), "inline-qif-us.qif");
    expect(us.transactions.map((t) => t.date)).toEqual(["2026-09-15", "2026-09-16"]);
    const br = await parseStatement(fixture("inline-qif-br.qif"), "inline-qif-br.qif");
    expect(br.transactions.map((t) => t.date)).toEqual(["2026-10-05"]);
  });
});

// ---- malformed and edge inputs, expected values from the Python backend

interface PythonCase { kind: string; title: string; filename: string; lines: string[]; eol: string; enc: string; python: ReturnType<typeof asJson> }
const CASES: PythonCase[] = JSON.parse(readFileSync(join(import.meta.dirname, "ofx-qif-python.json"), "utf8"));

/** Same bytes as ofx-qif-cases.py's encode() (at projectsbyif/cda_5@5b3204e). */
function encode(c: PythonCase): Uint8Array {
  const text = c.lines.join(c.eol) + (c.lines.length ? c.eol : "");
  const bom = c.enc === "utf8bom" || c.enc === "bomcp1252" ? [0xef, 0xbb, 0xbf] : [];
  if (c.enc.startsWith("utf8")) return Buffer.concat([Buffer.from(bom), Buffer.from(text, "utf8")]);
  // cp1252 for the characters these cases use: latin-1 plus the few in 0x80-0x9f
  const cp1252: Record<string, number> = { "“": 0x93, "”": 0x94, "€": 0x80, "–": 0x96 };
  return Buffer.concat([Buffer.from(bom), Buffer.from([...text].map((ch) => cp1252[ch] ?? ch.charCodeAt(0)))]);
}

describe("same answer as the Python backend", () => {
  it("has the cases", () => {
    expect(CASES.filter((c) => c.kind === "ofx").length).toBeGreaterThan(50);
    expect(CASES.filter((c) => c.kind === "qif").length).toBeGreaterThan(20);
  });

  it.each(CASES.map((c) => [`${c.kind}: ${c.title}`, c] as const))("%s", async (_title, c) => {
    const got = asJson(await parseStatement(encode(c), c.filename));
    // Known gap: Python keeps the sign of Decimal("-0.00") read by ofxparse; decimal.js prints 0.00.
    const unsign = (a: string) => (a === "-0.00" ? "0.00" : a);
    const want = {
      ...c.python,
      transactions: c.python.transactions.map((t) => ({ ...t, amount: unsign(t.amount) })),
      balances: c.python.balances.map(([d, a]) => [d, unsign(a)]),
    };
    expect(got).toStrictEqual(want);
  });
});

describe("decodeOfx", () => {
  const bytes = (...b: number[]) => Uint8Array.from(b);
  it("strips a BOM, reads cp1252, and maps undefined cp1252 bytes to U+FFFD like Python", () => {
    expect(decodeOfx(bytes(0xef, 0xbb, 0xbf, 0x4a, 0xc3))).toBe("JÃ");
    expect(decodeOfx(bytes(0x93, 0x80, 0x81, 0x8d, 0x8f, 0x90, 0x9d))).toBe("“€�����");
  });
  it("uses UTF-8 only when the header says so and the bytes are valid", () => {
    const utf8 = new TextEncoder().encode("ENCODING:UTF-8\nJOÃO");
    expect(decodeOfx(utf8)).toBe("ENCODING:UTF-8\nJOÃO");
    expect(decodeOfx(new TextEncoder().encode("ENCODING:USASCII\nJOÃO"))).toBe("ENCODING:USASCII\nJOÃƒO".replace("ƒ", "ƒ"));
    expect(decodeOfx(Buffer.from("ENCODING:UTF-8\nJO\xc3O", "latin1"))).toBe("ENCODING:UTF-8\nJOÃO");
  });
});
