// Ported from tests/test_statements.py: the cases for numbers, CSV, spreadsheets, Open Finance, LLM mapping
// and bad input. The cases that built statements with the Python demo generator are covered by golden.test.ts,
// the OFX and QIF ones live in ofx-qif.test.ts, and the PDF ones are in pdf.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { SUPPORTED_EXTENSIONS, parseStatement, type LLMClient } from "../src/statements/index.ts";
import { cleanText, toSummary, transactionToDict } from "../src/statements/model.ts";
import { parseAmount, parseDate } from "../src/statements/numbers.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const amounts = (st: { transactions: { amount: Decimal }[] }) => st.transactions.map((t) => t.amount.toFixed(2));
const GOLDEN_FIXTURES = join(import.meta.dirname, "../../golden/fixtures");

describe("numbers", () => {
  it.each([
    ["1.234,56", "1234.56"], ["-1.234,56", "-1234.56"], ["1.234,56 D", "-1234.56"], ["1.234,56 C", "1234.56"],
    ["(1.234,56)", "-1234.56"], ["R$ 1.234,56", "1234.56"], ["R$ -50,00", "-50.00"], ["- R$ 50,00", "-50.00"],
    ["1234.56", "1234.56"], ["-75.9", "-75.90"], ["1.234", "1234.00"], ["50,00-", "-50.00"],
    ["100.0000", "100.00"], [12.5, "12.50"], ["", null], ["abc", null], [null, null],
  ])("parseAmount(%j)", (raw, expected) => {
    expect(parseAmount(raw)?.toFixed(2) ?? null).toBe(expected);
  });

  it("uses the hint for ambiguous grouping", () => {
    expect(parseAmount("1,234", ".")?.toFixed(2)).toBe("1234.00");
  });

  it("rounds half to even like Decimal.quantize", () => {
    expect(parseAmount("0,125")?.toFixed(2)).toBe("0.12");
    expect(parseAmount("0,135")?.toFixed(2)).toBe("0.14");
  });

  it.each([
    ["15/09/2026", "2026-09-15"], ["15/09/26", "2026-09-15"], ["2026-09-15", "2026-09-15"],
    ["2026-09-15T22:00:00", "2026-09-15"], ["15.09.2026", "2026-09-15"], ["20260915120000[-3:BRT]", "2026-09-15"],
    [new Date(2026, 8, 15, 10), "2026-09-15"], ["31/02/2026", null], ["Data", null],
  ])("parseDate(%j)", (raw, expected) => {
    expect(parseDate(raw)).toBe(expected);
  });

  it("reads US and QIF dates, and a strptime format", () => {
    expect(parseDate("09/15/2026", null, "mdy")).toBe("2026-09-15");
    expect(parseDate("9/16'26", null, "mdy")).toBe("2026-09-16");
    expect(parseDate("15-09-26", "%d-%m-%y")).toBe("2026-09-15");
  });
});

it("supports the same extensions as the Python backend", () => {
  expect(SUPPORTED_EXTENSIONS).toEqual(new Set([".ofx", ".csv", ".txt", ".xlsx", ".xls", ".ods", ".qif", ".json", ".pdf"]));
});

it("sends OFX and QIF content to their parsers whatever the extension", async () => {
  expect((await parseStatement(enc("OFXHEADER:100\n<OFX>"), "x.txt")).format).toBe("ofx");
  expect((await parseStatement(enc("!Type:Bank\nD09/15/2026\nT-75.90\n^\n"), "money.csv")).format).toBe("qif");
});

describe("cleanText", () => {
  it("collapses and strips whitespace the way Python's re \\s and str.strip() do", () => {
    // Expected values from backend.statements.model.clean_text.
    const cases: [string, string][] = [
      ["\ufeffA  B\ufeff", "\ufeffA B\ufeff"],
      ["a\x1cb\x1d c", "a b c"],
      ["\x85x\x85", "x"],
      [" a\u2028b ", "a b"],
      ["a\ufeff b", "a\ufeff b"],
    ];
    for (const [input, expected] of cases) expect(cleanText(input)).toBe(expected);
  });
});

describe("CSV / TXT", () => {
  it("reads a semicolon file with decimal commas, cp1252 and a preamble", async () => {
    const text =
      "Extrato de conta corrente\nPeríodo: 01/09/2026 a 30/09/2026\n\nData;Histórico;Valor;Saldo\n" +
      "01/09/2026;SALDO ANTERIOR;;1.000,00\n02/09/2026;PIX RECEBIDO - ANA B;1.234,56;2.234,56\n" +
      "03/09/2026;COMPRA CARTAO - ATACADAO;-234,56;2.000,00\n";
    // every character is in latin1, so these bytes are also valid cp1252 (not UTF-8)
    const st = await parseStatement(Buffer.from(text, "latin1"), "extrato.csv");
    expect([st.format, st.method, st.status]).toEqual(["csv", "tabular", "ok"]);
    expect(amounts(st)).toEqual(["1234.56", "-234.56"]);
    expect(st.transactions[0]!.description).toBe("PIX RECEBIDO - ANA B");
    expect(st.transactions[1]!.balance?.toFixed(2)).toBe("2000.00");
    expect(st.balances.map(([d, a]) => [d, a.toFixed(2)])).toContainEqual(["2026-09-01", "1000.00"]);
  });

  it("reads a small Nubank-style file", async () => {
    const data = "Data,Valor,Identificador,Descrição\n05/10/2026,-1234.50,abc-1,Pagamento de boleto\n06/10/2026,40,abc-2,Transferência recebida\n";
    expect(amounts(await parseStatement(enc(data), "nu.csv"))).toEqual(["-1234.50", "40.00"]);
  });

  it("reads separate credit and debit columns from a real fixture", async () => {
    const st = await parseStatement(readFileSync(join(GOLDEN_FIXTURES, "organizada-semicolon.csv")), "extrato.txt");
    expect([st.format, st.status]).toEqual(["csv", "ok"]);
    expect(st.balances[0]![0]).toBe(st.transactions[0]!.date); // SALDO ANTERIOR row kept as a balance, not a transaction
  });

  it("applies a D/C column", async () => {
    const st = await parseStatement(enc("Data;Descrição;Valor;D/C\n10/10/2026;TARIFA;12,90;D\n11/10/2026;PIX;50,00;C\n"), "x.csv");
    expect(amounts(st)).toEqual(["-12.90", "50.00"]);
  });

  it("reads mixed line endings and blank lines like csv.reader", async () => {
    const { textRows } = await import("../src/statements/tabular.ts");
    // Python: list(csv.reader(io.StringIO(text), delimiter=";"))
    expect(textRows(enc("Data;Valor\r\n01/10/2026;1,00\n02/10/2026;2,00\n\n03/10/2026;3,00\r\n"))).toStrictEqual([
      ["Data", "Valor"], ["01/10/2026", "1,00"], ["02/10/2026", "2,00"], [], ["03/10/2026", "3,00"],
    ]);
  });

  // Expected values below come from running the Python backend (csv.reader / parse_statement) on the same input.
  it.each([
    ['11/10/2026;"unclosed;2,00\n', [["X", "1.50"]]],
    ['10/10/2026;"PIX "ANA" B";1,50\n', [["X", "1.50"], ['PIX ANA" B"', "1.50"]]],
    ['10/10/2026;"PIX ANA"B;1,50\n', [["X", "1.50"], ["PIX ANAB", "1.50"]]],
  ])("malformed quoting like csv.reader: %j", async (row, want) => {
    const st = await parseStatement(enc("Data;Descrição;Valor\n10/10/2026;X;1,50\n" + row), "x.csv");
    expect(st.status).toBe("ok");
    expect(st.transactions.map((t) => [t.description, t.amount.toFixed(2)])).toEqual(want);
  });

  it("csvRows matches csv.reader on odd input", async () => {
    const { csvRows } = await import("../src/statements/tabular.ts");
    expect(csvRows('a;"b\nc;d\n', ";")).toStrictEqual([["a", "b\nc;d\n"]]);
    expect(csvRows('x;"p ""q"" r";"s"t;u\n', ";")).toStrictEqual([["x", 'p "q" r', "st", "u"]]);
    expect(() => csvRows("a;b\rc;d\n", ";")).toThrow("new-line character seen in unquoted field");
  });

  it("keeps quoted fields with the delimiter inside", async () => {
    const st = await parseStatement(enc('Data;Descrição;Valor\n10/10/2026;"PIX; ANA B";1,50\n'), "x.csv");
    expect(st.transactions[0]!.description).toBe("PIX; ANA B");
  });
});

describe("spreadsheets", () => {
  it.each(["xlsx", "ods"] as const)("reads a %s workbook with a cover sheet", async (ext) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Extrato PJ"]]), "Capa");
    const d = (day: number) => new Date(2026, 9, day);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      [], [],
      ["Data Lançamento", "Descrição", "Valor (R$)", "Saldo (R$)"],
      [d(1), "PIX RECEBIDO - ANA B", 35.5, 1035.5],
      [d(2), "ATACADAO", -210, 825.5],
      [d(3), "REPASSE MAQUININHA", 300.25, 1125.75],
    ]), "Lançamentos");
    const st = await parseStatement(XLSX.write(wb, { type: "buffer", bookType: ext, cellDates: true }), `extrato.${ext}`);
    expect([st.format, st.status]).toEqual([ext, "ok"]);
    expect(amounts(st)).toEqual(["35.50", "-210.00", "300.25"]);
    expect(st.transactions[0]!.date).toBe("2026-10-01");
    expect(st.transactions[2]!.balance?.toFixed(2)).toBe("1125.75");
  });
});

describe("Open Finance", () => {
  const items = [
    { transactionId: "TX1", completedAuthorisedPaymentType: "TRANSACAO_EFETIVADA", creditDebitType: "CREDITO",
      transactionName: "PIX RECEBIDO  ANA", type: "PIX", transactionAmount: { amount: "100.0000", currency: "BRL" },
      transactionDateTime: "2026-09-16T01:30:00.000Z", partieCnpjCpf: "12345678909", partiePersonType: "PESSOA_NATURAL" },
    { transactionId: "TX2", completedAuthorisedPaymentType: "TRANSACAO_EFETIVADA", creditDebitType: "DEBITO",
      transactionName: "TARIFA", type: "TARIFA_SERVICOS_AVULSOS", amount: 12.9, transactionDate: "2026-09-20" },
    { transactionId: "TX3", completedAuthorisedPaymentType: "LANCAMENTO_FUTURO", creditDebitType: "DEBITO",
      transactionName: "BOLETO FUTURO", type: "BOLETO", transactionAmount: { amount: "500.00", currency: "BRL" },
      transactionDateTime: "2026-12-20T12:00:00.000Z" },
  ];

  it.each([["bare", (x: unknown) => x], ["wrapped", (x: unknown) => ({ data: x, links: {}, meta: {} })]])("reads the %s response", async (_, wrap) => {
    const st = await parseStatement(enc(JSON.stringify(wrap(items))), "openfinance.json");
    expect([st.format, st.method, st.status]).toEqual(["openfinance", "openfinance", "ok"]);
    expect(amounts(st)).toEqual(["100.00", "-12.90"]);
    const [a, b] = st.transactions;
    expect(a!.date).toBe("2026-09-15"); // 01:30 UTC is 22:30 the day before in Salvador
    expect([a!.fitid, a!.counterpartyDoc, a!.kind]).toEqual(["TX1", "12345678909", "PIX"]);
    expect(a!.description).toBe("PIX RECEBIDO ANA");
    expect(b!.kind).toBe("TARIFA_SERVICOS_AVULSOS");
    expect(st.warnings.some((w) => w.includes("futuro"))).toBe(true);
  });

  // Expected dates come from running the Python backend's openfinance._date on the same string.
  it.each([
    ["2026-09-17T12:00Z", "2026-09-17"], ["2026-09-16Z", "2026-09-16"], ["2026-09-16+00:00", "2026-09-16"],
    ["2026-09-16T01Z", "2026-09-15"], ["20260916T013000Z", "2026-09-15"], ["2026-09-16T01:30:00+00:00:30", "2026-09-15"],
    ["2026-09-16T01:30:00,5Z", "2026-09-15"], ["2026-09-16 01:30Z", "2026-09-15"], ["2026-09-16T01:30:00+00:60", "2026-09-15"],
    ["2026-09-16T01:30:00+24:00", "2026-09-16"],
  ])("dates like datetime.fromisoformat: %s", async (stamp, day) => {
    const normal = { ...items[1], transactionId: "N" };
    const odd = { transactionId: "O", creditDebitType: "CREDITO", amount: "5.00", transactionDateTime: stamp };
    const st = await parseStatement(enc(JSON.stringify([odd, normal])), "of.json");
    expect(st.status).toBe("ok");
    expect(st.transactions.map((t) => [t.fitid, t.date])).toEqual([["O", day], ["N", "2026-09-20"]]);
  });

  it("rejects JSON that is not Open Finance", async () => {
    const st = await parseStatement(enc('{"foo": 1}'), "x.json");
    expect(st.status).toBe("unreadable");
    expect(st.warnings).not.toHaveLength(0);
  });
});

describe("LLM column mapping hook", () => {
  const UNNAMED = enc("Quando;O quê;Quanto;Restou\n02/09/2026;VENDA;35,00;135,00\n03/09/2026;GAS;-120,00;15,00\n");

  it("uses the mapping the model returns", async () => {
    const calls: string[] = [];
    const llm: LLMClient = {
      async chatJson(_s, user) {
        calls.push(user);
        return { has_header: true, date_col: 0, amount_col: 2, credit_col: null, debit_col: null, description_col: 1,
          balance_col: 3, date_format: "dd/mm/yyyy", decimal_sep: "," };
      },
    };
    const st = await parseStatement(UNNAMED, "x.csv", { llm });
    expect([st.method, st.status]).toEqual(["tabular-llm", "ok"]);
    expect(amounts(st)).toEqual(["35.00", "-120.00"]);
    expect(st.transactions[1]!.balance?.toFixed(2)).toBe("15.00");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("Quando");
  });

  it.each([["no model", undefined], ["a failing model", { chatJson: async () => { throw new Error("LLMUnavailable"); } }]])(
    "is unreadable with %s", async (_, llm) => {
      const st = await parseStatement(UNNAMED, "x.csv", { llm });
      expect(st.status).toBe("unreadable");
      expect(st.warnings).not.toHaveLength(0);
    });
});

describe("bad input", () => {
  const junk = Uint8Array.from({ length: 2048 }, (_, i) => i % 256);
  it.each([
    [junk, "x.xlsx"], [junk, "x.csv"], [enc("PK\x03\x04broken zip"), "x.xlsx"], [new Uint8Array(), "x.ofx"],
    [enc("just some words"), "x.docx"],
  ])("%#: garbage is unreadable", async (data, name) => {
    const st = await parseStatement(data, name);
    expect(st.status).toBe("unreadable");
    expect(st.warnings).not.toHaveLength(0);
    expect(st.transactions).toHaveLength(0);
  });

  it("a header-only file is empty", async () => {
    const st = await parseStatement(enc("Data;Descrição;Valor\n"), "x.csv");
    expect(st.status).toBe("empty");
    expect(st.warnings).not.toHaveLength(0);
  });

  it("serialises to the API shape", async () => {
    const st = await parseStatement(readFileSync(join(GOLDEN_FIXTURES, "organizada-nubank.csv")), "nu.csv");
    const d = transactionToDict(st.transactions[0]!);
    expect(d.date).toBe(st.transactions[0]!.date);
    expect(d.amount).toBe(st.transactions[0]!.amount.toFixed(2));
    expect(typeof d.amount).toBe("string");
    JSON.stringify(d);
    expect(toSummary(st).n_transactions).toBe(st.transactions.length);
  });
});
