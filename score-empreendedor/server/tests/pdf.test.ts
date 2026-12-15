// PDF statements (port of backend/statements/pdf.py, with LiteParse where Python used pdfplumber).
//
// Part 1 ports the PDF cases of tests/test_statements.py. Part 2 runs every case of pdf-python.json: the PDFs
// in fixtures/pdf/ (multi-page and split tables, empty pages, text lines, D/C amounts, passwords, corrupt files,
// LLM fallback) whose expected result is whatever the Python backend returns (see pdf-cases.py, removed; it is at projectsbyif/cda_5@5b3204e). Part 3 is the
// unit tests for what the parser adds to the shared helpers.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStatement, type LLMClient } from "../src/statements/index.ts";
import { toSummary, transactionToDict, type ParsedStatement } from "../src/statements/model.ts";
import { passwordCandidates } from "../src/statements/pdf.ts";
import { expectExact } from "./parity.ts";

const GOLDEN_FIXTURES = join(import.meta.dirname, "../../golden/fixtures");
const golden = (name: string) => readFileSync(join(GOLDEN_FIXTURES, name));
const amounts = (st: ParsedStatement) => st.transactions.map((t) => t.amount.toFixed(2));
const asJson = (st: ParsedStatement) => ({
  ...toSummary(st),
  transactions: st.transactions.map(transactionToDict),
  balances: st.balances.map(([date, amount]) => [date, amount.toFixed(2)]),
});

describe("PDF (ported from tests/test_statements.py)", () => {
  it("reads the ruled table of the demo statement", async () => {
    const st = await parseStatement(golden("organizada.pdf"), "extrato.pdf");
    expect([st.format, st.method, st.status]).toEqual(["pdf", "pdf-table", "ok"]);
    expect(st.transactions.length).toBeGreaterThan(300);
    expect([st.periodStart, st.periodEnd]).toEqual(["2026-09-01", "2026-11-30"]);
  });

  it("needs a password, tries the digit variants, and never throws", async () => {
    const data = golden("inline-c6-senha.pdf");
    const none = await parseStatement(data, "c6.pdf");
    expect([none.status, none.transactions.length]).toEqual(["needs_password", 0]);
    expect(none.warnings).toHaveLength(1);
    expect((await parseStatement(data, "c6.pdf", { passwords: ["999"] })).status).toBe("needs_password");
    const ok = await parseStatement(data, "c6.pdf", { passwords: ["123.456.789-09"] }); // first-5-digits variant
    expect([ok.status, ok.transactions.length]).toEqual(["ok", 10]);
  });

  it("reads text lines when there is no table", async () => {
    const st = await parseStatement(golden("inline-pdf-text-lines.pdf"), "inter.pdf");
    expect([st.method, st.status, st.bank]).toEqual(["pdf-text", "ok", "Inter"]);
    expect(amounts(st)).toEqual(["100.00", "-50.00", "-9.90"]);
    expect(st.transactions[0]!.date).toBe("2026-09-02");
  });

  it("is unreadable for garbage with a .pdf name", async () => {
    for (const data of [Uint8Array.from({ length: 2048 }, (_, i) => i % 256), new TextEncoder().encode("%PDF-1.4 not really")]) {
      const st = await parseStatement(data, "x.pdf");
      expect([st.status, st.transactions.length]).toEqual(["unreadable", 0]);
      expect(st.warnings.length).toBeGreaterThan(0);
    }
  });
});

describe("python-derived PDF cases", () => {
  type Case = { title: string; file: string; passwords: string[]; llm: { answer?: Record<string, unknown>; fail?: boolean } | null; llm_calls: number; python: unknown };
  const cases: Case[] = JSON.parse(readFileSync(join(import.meta.dirname, "pdf-python.json"), "utf8"));

  it("has the edge cases", () => {
    expect(cases.length).toBeGreaterThan(50);
  });

  // Known differences, left in so they fail loudly if LiteParse ever changes: pdfminer rebuilds a PDF with no
  // xref table or a damaged middle (the second silently returns half the rows); PDFium refuses both, so Node says
  // "unreadable" where Python reads (or half-reads) them. Neither is a file a bank produces.
  const KNOWN_GAPS = new Set(["corrupt-no-pages.pdf", "corrupt-zeroed-middle.pdf"]);

  it.each(cases.map((c) => [c.title, c] as const))("%s", async (_title, c) => {
    if (KNOWN_GAPS.has(c.file)) return expectGap(c);
    await expectCase(c);
  });

  const expectGap = async (c: Case) => {
    await expect(expectCase(c)).rejects.toThrow();
  };

  const expectCase = async (c: Case) => {
    let calls = 0;
    const llm: LLMClient | undefined = c.llm ? {
      async chatJson() {
        calls++;
        if (c.llm!.fail) throw new Error("LLMUnavailable");
        return c.llm!.answer ?? {};
      },
    } : undefined;
    const data = readFileSync(join(import.meta.dirname, "fixtures/pdf", c.file));
    const got = await parseStatement(data, c.file, { passwords: c.passwords, llm });
    expectExact(asJson(got), c.python);
    expect(calls).toBe(c.llm_calls);
  };
});

describe("password candidates (password_candidates in the API)", () => {
  it("starts with the empty password, then each given one, its digits and its 4, 5, 6 digit prefixes, once each", () => {
    expect(passwordCandidates()).toEqual([""]);
    expect(passwordCandidates(["123.456.789-09"])).toEqual(["", "123.456.789-09", "12345678909", "1234", "12345", "123456"]);
    expect(passwordCandidates(["12345", " 12345 ", "", "abc"])).toEqual(["", "12345", "1234", "abc"]);
  });
});

describe("hostile or slow PDFs", () => {
  it("answers unreadable when the deadline passes, and the next parse still works", async () => {
    const data = golden("organizada.pdf");
    process.env.PDF_PARSE_TIMEOUT_MS = "1";
    try {
      const st = await parseStatement(data, "x.pdf");
      expect([st.status, st.transactions.length, st.warnings]).toEqual(["unreadable", 0, ["Não foi possível abrir o PDF."]]);
    } finally {
      delete process.env.PDF_PARSE_TIMEOUT_MS;
    }
    expect((await parseStatement(data, "x.pdf")).status).toBe("ok");
  });

  it("answers unreadable when the worker dies, and the next parse still works", async () => {
    const data = golden("organizada.pdf");
    const kill = setInterval(() => { // kill every pdf-worker child as soon as one exists
      for (const pid of workerPids()) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
    }, 5);
    try {
      const st = await parseStatement(data, "x.pdf");
      expect([st.status, st.transactions.length]).toEqual(["unreadable", 0]);
    } finally {
      clearInterval(kill);
    }
    expect((await parseStatement(data, "x.pdf")).status).toBe("ok");
  });
});

function workerPids(): number[] {
  try {
    return execFileSync("pgrep", ["-P", String(process.pid)], { encoding: "utf8" }).trim().split("\n").map(Number);
  } catch {
    return []; // pgrep exits 1 when there is no child
  }
}
