// Common result types for every statement parser (port of backend/statements/model.py).
// Amounts are signed decimal.js Decimals (+ money in, - money out), never JS numbers.
// Dates are "YYYY-MM-DD" strings: they sort and compare exactly like Python dates.

import { Decimal } from "decimal.js";

/** Anything with a JSON chat method. Parsers only use it as a fallback for column mappings. */
export interface LLMClient {
  chatJson(system: string, user: string, schema: object): Promise<Record<string, unknown>>;
}

export interface Transaction {
  date: string;
  amount: Decimal;
  description: string;
  fitid: string | null;
  balance: Decimal | null;
  counterpartyDoc: string | null;
  counterpartyName: string | null;
  kind: string | null;
  uploadId: string | null;
}

export function newTransaction(t: Pick<Transaction, "date" | "amount" | "description"> & Partial<Transaction>): Transaction {
  return { fitid: null, balance: null, counterpartyDoc: null, counterpartyName: null, kind: null, uploadId: null, ...t };
}

/** JSON shape the API and the golden files use (snake_case keys, amounts as 2-place strings). */
export function transactionToDict(t: Transaction) {
  return {
    date: t.date,
    amount: t.amount.toFixed(2),
    description: t.description,
    fitid: t.fitid,
    balance: t.balance === null ? null : t.balance.toFixed(2),
    counterparty_doc: t.counterpartyDoc,
    counterparty_name: t.counterpartyName,
    kind: t.kind,
    upload_id: t.uploadId,
  };
}

export type Status = "ok" | "empty" | "needs_password" | "unreadable";

export interface ParsedStatement {
  format: string;
  method: string;
  status: Status;
  transactions: Transaction[];
  bank: string | null;
  account: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  balances: [string, Decimal][];
  warnings: string[];
}

export function newStatement(s: Pick<ParsedStatement, "format" | "method" | "status"> & Partial<ParsedStatement>): ParsedStatement {
  return { transactions: [], bank: null, account: null, periodStart: null, periodEnd: null, balances: [], warnings: [], ...s };
}

export function toSummary(st: ParsedStatement) {
  return {
    format: st.format,
    method: st.method,
    status: st.status,
    bank: st.bank,
    account: st.account,
    period_start: st.periodStart,
    period_end: st.periodEnd,
    n_transactions: st.transactions.length,
    warnings: [...st.warnings],
  };
}

export const MSG_EMPTY = "Nenhum lançamento encontrado no arquivo.";

export function unreadable(fmt: string, warning: string, method = "none"): ParsedStatement {
  return newStatement({ format: fmt, method, status: "unreadable", warnings: [warning] });
}

/** Fill in status and period from the rows when the file didn't state them. */
export function finalize(st: ParsedStatement): ParsedStatement {
  if (st.transactions.length) {
    const dates = st.transactions.map((t) => t.date).sort();
    st.periodStart ||= dates[0]!;
    st.periodEnd ||= dates[dates.length - 1]!;
    if (st.status !== "needs_password" && st.status !== "unreadable") st.status = "ok";
  } else if (st.status === "ok") {
    st.status = "empty";
    if (!st.warnings.includes(MSG_EMPTY)) st.warnings.push(MSG_EMPTY);
  }
  return st;
}

/** Single-spaced, stripped text; '' for null/NaN. */
export function cleanText(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  if (["nan", "none", "nat"].includes(s.toLowerCase())) return "";
  return pyStrip(s.replace(PY_SPACES, " "));
}

// Python's whitespace (re's \s and str.strip()): JS \s and trim() lack \x1c-\x1f and \x85 and wrongly include \ufeff.
export const PY_SPACE = "[\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const PY_SPACES = new RegExp(`${PY_SPACE}+`, "g");
const PY_STRIP = new RegExp(`^${PY_SPACE}+|${PY_SPACE}+$`, "g");
const PY_RSTRIP = new RegExp(`${PY_SPACE}+$`);
export const pyStrip = (s: string): string => s.replace(PY_STRIP, "");
export const pyRstrip = (s: string): string => s.replace(PY_RSTRIP, "");

/** Python's `\d` (and int()/Decimal()) accept every Unicode decimal digit; JS `\d` is ASCII only. Use `\p{Nd}` with the u flag, then this. */
export function asciiDigits(s: string): string {
  return s.replace(/\p{Nd}/gu, (c) => {
    const cp = c.codePointAt(0)!;
    let zero = cp; // Nd characters come in runs of ten starting at a zero
    while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
    return String((cp - zero) % 10);
  });
}

/** Lowercase, accent-free, punctuation-free form used to compare labels. */
export function normKey(value: string): string {
  return (value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function digits(value: unknown): string | null {
  const d = String(value || "").replace(/\D/g, "");
  return d || null;
}

// COMPE codes and names, so OFX BANKID / PDF text can be shown as a bank name.
export const BANKS: Record<string, string> = {
  "001": "Banco do Brasil",
  "033": "Santander",
  "077": "Inter",
  "104": "Caixa",
  "208": "BTG Pactual",
  "212": "Banco Original",
  "237": "Bradesco",
  "260": "Nubank",
  "290": "PagBank",
  "323": "Mercado Pago",
  "336": "C6 Bank",
  "341": "Itaú",
  "380": "PicPay",
  "403": "Cora",
  "748": "Sicredi",
  "756": "Sicoob",
};

const BANK_WORDS: [string, string][] = [
  ["nubank", "Nubank"], ["nu pagamentos", "Nubank"], ["banco do brasil", "Banco do Brasil"],
  ["bradesco", "Bradesco"], ["itau", "Itaú"], ["santander", "Santander"],
  ["caixa economica", "Caixa"], ["banco inter", "Inter"], ["cora scd", "Cora"], ["cora ", "Cora"],
  ["c6 bank", "C6 Bank"], ["mercado pago", "Mercado Pago"], ["pagbank", "PagBank"],
  ["pagseguro", "PagBank"], ["sicoob", "Sicoob"], ["sicredi", "Sicredi"], ["picpay", "PicPay"],
];

export function bankFromCode(code: unknown): string | null {
  const d = digits(code);
  if (!d) return null;
  return BANKS[d.length <= 4 ? d.slice(-3).padStart(3, "0") : d.slice(0, 3).padStart(3, "0")] ?? null;
}

export function bankFromText(text: string): string | null {
  const t = " " + normKey(text.slice(0, 5000)) + " ";
  return BANK_WORDS.find(([word]) => t.includes(word))?.[1] ?? null;
}
