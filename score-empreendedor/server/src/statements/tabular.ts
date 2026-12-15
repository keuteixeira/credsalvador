// CSV / TXT / XLSX / XLS / ODS statements (port of backend/statements/tabular.py).
//
// No Brazilian bank documents its export columns, so we sniff instead of assuming: detect the
// delimiter and encoding, find the header row (banks put account/period preamble lines above
// it), and map columns by name: one signed "Valor" column, or separate "Crédito"/"Débito"
// columns, plus optional "Saldo". Cells are read raw and parsed with our own Brazilian
// number/date parsers. Only when no header is recognised do we ask the LLM, and only for a
// column *mapping*; the values themselves still come from the file.

import { Decimal } from "decimal.js";
import * as XLSX from "xlsx";
import {
  cleanText, finalize, newStatement, newTransaction, normKey, unreadable,
  type LLMClient, type ParsedStatement, type Transaction,
} from "./model.ts";
import { cents, parseAmount, parseDate } from "./numbers.ts";

const DATE_NAMES = ["data", "date", "dt", "data lancamento", "data movimento", "data mov", "data do lancamento",
  "data transacao", "data da transacao", "dia"];
const DESC_NAMES = ["descricao", "historico", "lancamento", "description", "detalhe", "detalhes", "memo",
  "descricao do lancamento", "estabelecimento", "transacao", "complemento"];
const AMOUNT_NAMES = ["valor", "amount", "valor r", "valor rs", "montante", "quantia", "valor brl", "value"];
const CREDIT_NAMES = ["credito", "creditos", "entrada", "entradas", "credit", "credito r", "valor credito"];
const DEBIT_NAMES = ["debito", "debitos", "saida", "saidas", "debit", "debito r", "valor debito"];
const BALANCE_NAMES = ["saldo", "balance", "saldo r", "saldo final", "saldo apos lancamento"];
const FITID_NAMES = ["identificador", "id", "fitid", "id transacao", "codigo transacao"];
const KIND_NAMES = ["tipo", "type", "tipo de transacao", "tipo transacao", "categoria"];
const DC_NAMES = ["d c", "c d", "natureza", "deb cred", "sinal"];

const SALDO_ROW = /^(s ?a ?l ?d ?o)\b|saldo (do dia|anterior|final|inicial|em conta|disponivel)/;

type Row = unknown[];

export interface Mapping {
  headerRow: number | null;
  date: number;
  description: number | null;
  amount: number | null;
  credit: number | null;
  debit: number | null;
  balance: number | null;
  fitid: number | null;
  kind: number | null;
  dc: number | null;
  dateFormat: string | null;
  decimalSep: string | null;
}

// ---------------------------------------------------------------- reading

// cp1252 leaves these bytes undefined; Python then falls back to latin-1, which decodes the
// whole file differently from the WHATWG windows-1252 table.
const CP1252_UNDEFINED = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);

/** Python's str.splitlines(). */
export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function decodeText(data: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data); // drops a leading BOM
  } catch {
    // WHATWG "latin1" is windows-1252 again, so real latin-1 comes from Buffer.
    return data.some((b) => CP1252_UNDEFINED.has(b)) ? Buffer.from(data).toString("latin1") : new TextDecoder("windows-1252").decode(data);
  }
}

function sniffDelimiter(lines: string[]): string {
  let best = ",", bestScore = -1;
  for (const d of [";", "\t", "|", ","]) {
    const counts = lines.filter((ln) => ln.trim()).map((ln) => ln.split(d).length - 1);
    if (!counts.length) continue;
    const freq = new Map<number, number>(); // insertion order = first seen, like Counter.most_common
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    let mode = 0, modeFreq = 0;
    for (const [c, f] of freq) if (f > modeFreq) [mode, modeFreq] = [c, f];
    if (mode === 0) continue;
    const score = modeFreq / counts.length + (d === ";" ? 0.01 : 0);
    if (score > bestScore) [best, bestScore] = [d, score];
  }
  return best;
}

/**
 * Python's csv.reader (excel dialect, strict=False) as a state machine, because csv-parse differs on
 * malformed quoting: an unclosed quote keeps the rest of the file in one field instead of failing, and
 * stray quotes inside or after a quoted field are dropped. Input is read one "\n"-terminated line at a
 * time, like iterating a StringIO. A bare "\r" inside a line is an error (as in Python), and so is a
 * field over 131072 characters.
 */
export function csvRows(text: string, delimiter: string): string[][] {
  const FIELD_LIMIT = 131072;
  type State = "record" | "field" | "in_field" | "quoted" | "quote_in_quoted" | "eat_crnl";
  const rows: string[][] = [];
  let fields: string[] = [];
  let field = "";
  let state: State = "record";
  const save = () => {
    fields.push(field);
    field = "";
  };
  const add = (c: string) => {
    if (field.length >= FIELD_LIMIT) throw new Error("field larger than field limit");
    field += c;
  };
  const EOL = "";
  const step = (c: string) => {
    const nl = c === "\n" || c === "\r" || c === EOL;
    switch (state) {
      case "record":
        if (c === EOL) return;
        if (nl) { state = "eat_crnl"; return; }
        state = "field";
      // fall through
      case "field":
        if (nl) { save(); state = c === EOL ? "record" : "eat_crnl"; }
        else if (c === '"') state = "quoted";
        else if (c === delimiter) save();
        else { add(c); state = "in_field"; }
        return;
      case "in_field":
        if (nl) { save(); state = c === EOL ? "record" : "eat_crnl"; }
        else if (c === delimiter) { save(); state = "field"; }
        else add(c);
        return;
      case "quoted":
        if (c === '"') state = "quote_in_quoted";
        else if (c !== EOL) add(c);
        return;
      case "quote_in_quoted":
        if (c === '"') { add(c); state = "quoted"; }
        else if (c === delimiter) { save(); state = "field"; }
        else if (nl) { save(); state = c === EOL ? "record" : "eat_crnl"; }
        else { add(c); state = "in_field"; }
        return;
      case "eat_crnl":
        if (c === EOL) state = "record";
        else if (c !== "\n" && c !== "\r") throw new Error("new-line character seen in unquoted field");
    }
  };
  for (const line of text.split(/(?<=\n)/)) {
    if (!line) continue;
    for (const c of line) step(c);
    step(EOL);
    if (state === "record") {
      rows.push(fields);
      fields = [];
    }
  }
  if (field || (state as State) === "quoted") { // end of input inside a quoted field: keep what was read
    save();
    rows.push(fields);
  }
  return rows;
}

export function textRows(data: Uint8Array): Row[] {
  const text = decodeText(data);
  const lines = splitLines(text);
  return csvRows(text, sniffDelimiter(lines.slice(0, 40)));
}

const MAGIC = { xlsx: [0x50, 0x4b, 0x03, 0x04], ods: [0x50, 0x4b, 0x03, 0x04], xls: [0xd0, 0xcf, 0x11, 0xe0] };

/** Every sheet of a workbook as lists of raw cell values (dates as Date objects). */
export function sheetRows(data: Uint8Array, ext: string): Row[][] {
  const magic = MAGIC[ext.slice(1) as keyof typeof MAGIC];
  // SheetJS would read any other bytes as CSV text; a mislabelled file must stay unreadable.
  if (!magic || !magic.every((b, i) => data[i] === b)) throw new Error("not a workbook");
  const wb = XLSX.read(data, { type: "buffer", cellDates: true });
  return wb.SheetNames.map((name) =>
    XLSX.utils.sheet_to_json<Row>(wb.Sheets[name]!, { header: 1, raw: true, defval: null }));
}

// ---------------------------------------------------------------- mapping

function find(header: string[], names: string[], taken: Set<number>): number | null {
  for (let i = 0; i < header.length; i++) if (!taken.has(i) && names.includes(header[i]!)) return i; // exact first
  for (let i = 0; i < header.length; i++) { // then prefix ("valor (r$)", "data lançamento")
    const h = header[i]!;
    if (!taken.has(i) && h && names.some((n) => n.length > 2 && h.startsWith(n + " "))) return i;
  }
  return null;
}

export function guessMapping(rows: Row[], maxScan = 30): Mapping | null {
  for (let r = 0; r < Math.min(rows.length, maxScan); r++) {
    const header = rows[r]!.map((c) => normKey(cleanText(c)));
    const taken = new Set<number>();
    const date = find(header, DATE_NAMES, taken);
    if (date === null) continue;
    taken.add(date);
    let amount = find(header, AMOUNT_NAMES, taken);
    if (amount !== null) taken.add(amount);
    const credit = find(header, CREDIT_NAMES, taken);
    if (credit !== null) taken.add(credit);
    const debit = find(header, DEBIT_NAMES, taken);
    if (debit !== null) taken.add(debit);
    if (amount === null && (credit === null || debit === null)) continue;
    if (amount !== null && credit !== null && debit !== null) amount = null; // explicit split columns win over a generic "valor"
    const m: Mapping = { headerRow: r, date, description: null, amount, credit, debit, balance: null, fitid: null,
      kind: null, dc: null, dateFormat: null, decimalSep: null };
    for (const [attr, names] of [["balance", BALANCE_NAMES], ["description", DESC_NAMES], ["fitid", FITID_NAMES],
      ["kind", KIND_NAMES], ["dc", DC_NAMES]] as const) {
      const i = find(header, names, taken);
      if (i !== null) {
        taken.add(i);
        m[attr] = i;
      }
    }
    if (m.description === null) m.description = widestTextCol(rows.slice(r + 1, r + 30), taken); // widest remaining text column
    return m;
  }
  return null;
}

function widestTextCol(rows: Row[], taken: Set<number>): number | null {
  let best: number | null = null, bestLen = 0;
  const width = Math.max(0, ...rows.map((r) => r.length));
  for (let i = 0; i < width; i++) {
    if (taken.has(i)) continue;
    const texts = rows.filter((r) => i < r.length).map((r) => cleanText(r[i]))
      .filter((v) => v && parseAmount(v) === null && parseDate(v) === null);
    const total = texts.reduce((n, v) => n + v.length, 0);
    if (total > bestLen) [best, bestLen] = [i, total];
  }
  return best;
}

function guessDecimalSep(rows: Row[], cols: (number | null)[]): string | null {
  let commas = 0, dots = 0;
  for (const row of rows.slice(0, 200)) {
    for (const c of cols) {
      if (c === null || c >= row.length || typeof row[c] !== "string") continue;
      const v = (row[c] as string).trim();
      if (/,\d{1,2}\s*[CD-]?$/.test(v)) commas++;
      else if (/\.\d{1,2}\s*[CD-]?$/.test(v)) dots++;
    }
  }
  return commas || dots ? (commas >= dots ? "," : ".") : null;
}

// ---------------------------------------------------------------- applying

const cell = (row: Row, i: number | null): unknown => (i !== null && i < row.length ? row[i] : null);

export function applyMapping(rows: Row[], m: Mapping, fmt: string, method: string): ParsedStatement {
  const body = rows.slice(m.headerRow !== null ? m.headerRow + 1 : 0);
  const sep = m.decimalSep ?? guessDecimalSep(body, [m.amount, m.credit, m.debit, m.balance]);
  const txs: Transaction[] = [];
  const st = newStatement({ format: fmt, method, status: "ok", transactions: txs });
  for (const row of body) {
    const date = parseDate(cell(row, m.date), m.dateFormat);
    if (date === null) continue;
    const desc = cleanText(cell(row, m.description));
    const balance = parseAmount(cell(row, m.balance), sep);
    let amount: Decimal | null;
    if (m.amount !== null) {
      amount = parseAmount(cell(row, m.amount), sep);
    } else {
      const cr = parseAmount(cell(row, m.credit), sep), db = parseAmount(cell(row, m.debit), sep);
      amount = cr === null && db === null ? null : cents((cr ?? new Decimal(0)).abs().minus((db ?? new Decimal(0)).abs()));
    }
    if (SALDO_ROW.test(normKey(desc))) {
      const value = balance ?? amount;
      if (value !== null) st.balances.push([date, value]);
      continue;
    }
    if (amount === null || (amount.isZero() && m.amount === null)) continue;
    const dc = normKey(cleanText(cell(row, m.dc)));
    if (["d", "debito", "deb"].includes(dc) && amount.gt(0)) amount = amount.neg();
    txs.push(newTransaction({
      date, amount, description: desc, balance,
      fitid: cleanText(cell(row, m.fitid)) || null,
      kind: cleanText(cell(row, m.kind)) || null,
    }));
  }
  const last = txs[txs.length - 1];
  if (last?.balance) st.balances.push([last.date, last.balance]);
  return st;
}

/** Heuristic-only mapping, for callers (PDF tables) that have their own fallback. */
export function parseRowsAny(rows: Row[], fmt: string): ParsedStatement | null {
  const m = guessMapping(rows);
  return m ? applyMapping(rows, m, fmt, "tabular") : null;
}

// ---------------------------------------------------------------- LLM fallback
// The hook: callers pass an LLMClient (issue 6 of the port connects the real one).

const LLM_SYSTEM =
  "Você recebe as primeiras linhas de um extrato bancário brasileiro exportado como planilha/CSV. " +
  "Identifique quais colunas (índice começando em 0) contêm a data, o valor (ou crédito e débito separados), " +
  "a descrição e o saldo. Não invente valores; responda apenas com o mapeamento de colunas.";
const LLM_SCHEMA = {
  type: "object",
  properties: {
    has_header: { type: "boolean" },
    date_col: { type: "integer" },
    amount_col: { type: ["integer", "null"] },
    credit_col: { type: ["integer", "null"] },
    debit_col: { type: ["integer", "null"] },
    description_col: { type: ["integer", "null"] },
    balance_col: { type: ["integer", "null"] },
    date_format: { type: ["string", "null"], description: "ex.: dd/mm/yyyy" },
    decimal_sep: { type: ["string", "null"], enum: [",", ".", null] },
  },
  required: ["date_col", "description_col"],
};

function strptimeFormat(fmt: unknown): string | null {
  if (typeof fmt !== "string" || !fmt.trim()) return null;
  if (fmt.includes("%")) return fmt;
  const f = fmt.toLowerCase().replace("yyyy", "%Y").replace("yy", "%y").replace("mm", "%m").replace("dd", "%d");
  return f.includes("%") ? f : null;
}

/** The LLM may answer with an index or a header name. */
function llmCol(value: unknown, width: number, header: string[]): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value >= 0 && value < width ? value : null;
  if (typeof value === "string") {
    if (/^\d+$/.test(value.trim())) return llmCol(Number(value.trim()), width, header);
    const i = header.indexOf(normKey(value));
    return i >= 0 ? i : null;
  }
  return null;
}

async function llmMapping(rows: Row[], llm: LLMClient): Promise<Mapping | null> {
  const first = rows.findIndex((r) => r.some((c) => cleanText(c)));
  if (first < 0) return null;
  const sample = rows.slice(first, first + 9); // header candidate + 8 rows
  const width = Math.max(...sample.map((r) => r.length));
  const table = sample.map((r, k) => `linha ${k}: ` + r.map((c, i) => `[${i}] ${cleanText(c)}`).join(" | ")).join("\n");
  const answer = await llm.chatJson(LLM_SYSTEM, table, LLM_SCHEMA);
  const header = rows[first]!.map((c) => normKey(cleanText(c)));
  const date = llmCol(answer.date_col, width, header);
  const amount = llmCol(answer.amount_col, width, header);
  const credit = llmCol(answer.credit_col, width, header);
  const debit = llmCol(answer.debit_col, width, header);
  if (date === null || (amount === null && (credit === null || debit === null))) return null;
  const sep = answer.decimal_sep;
  return {
    headerRow: ("has_header" in answer ? answer.has_header : true) ? first : null,
    date, amount, credit: amount === null ? credit : null, debit: amount === null ? debit : null,
    description: llmCol(answer.description_col, width, header),
    balance: llmCol(answer.balance_col, width, header),
    fitid: null, kind: null, dc: null,
    dateFormat: strptimeFormat(answer.date_format),
    decimalSep: sep === "," || sep === "." ? sep : null,
  };
}

// ---------------------------------------------------------------- entry points

const MSG_NO_COLUMNS = "Não reconhecemos as colunas de data e valor do arquivo.";

async function rowsToStatement(rows: Row[], fmt: string, llm: LLMClient | null): Promise<ParsedStatement> {
  let m = guessMapping(rows);
  if (m) return applyMapping(rows, m, fmt, "tabular");
  if (!llm) return unreadable(fmt, MSG_NO_COLUMNS);
  try {
    m = await llmMapping(rows, llm);
  } catch { // a model failure means the file is unreadable, never an exception
    return unreadable(fmt, MSG_NO_COLUMNS + " A leitura automática assistida não está disponível.");
  }
  if (!m) return unreadable(fmt, MSG_NO_COLUMNS);
  const st = applyMapping(rows, m, fmt, "tabular-llm");
  st.warnings.push("Colunas identificadas automaticamente; confira os valores.");
  return st;
}

export async function parseTextTable(data: Uint8Array, llm: LLMClient | null = null): Promise<ParsedStatement> {
  return finalize(await rowsToStatement(textRows(data), "csv", llm));
}

export async function parseWorkbook(data: Uint8Array, ext: string, llm: LLMClient | null = null): Promise<ParsedStatement> {
  const fmt = ext.slice(1);
  const sheets = sheetRows(data, ext);
  let best: ParsedStatement | null = null;
  for (const rows of sheets) { // heuristics on every sheet before spending an LLM call
    const st = await rowsToStatement(rows, fmt, null);
    if (!best || st.transactions.length > best.transactions.length) best = st;
  }
  if ((!best || !best.transactions.length) && llm && sheets.length) {
    const biggest = sheets.reduce((a, b) => (b.length > a.length ? b : a));
    best = await rowsToStatement(biggest, fmt, llm);
  }
  return finalize(best ?? unreadable(fmt, MSG_NO_COLUMNS));
}
