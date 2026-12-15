// QIF (Quicken Interchange Format) statements (port of backend/statements/qif.py, by hand: the
// npm QIF libraries are unmaintained). Records are lines prefixed by a letter (D date, T/U amount,
// P payee, M memo, N number) and end with "^". Dates may be US (mm/dd) or Brazilian (dd/mm): the
// order is decided from the whole file, and Brazilian is assumed (with a warning) when undecided.

import { PY_SPACE, asciiDigits, cleanText, finalize, newStatement, newTransaction, pyRstrip, pyStrip, unreadable, type ParsedStatement, type Transaction } from "./model.ts";
import { parseAmount, parseDate } from "./numbers.ts";
import { decodeText, splitLines } from "./tabular.ts";

// Python's re is Unicode: \s is PY_SPACE and \d is \p{Nd} (int() reads those digits too).
const DATE_START = new RegExp(`^${PY_SPACE}*(\\p{Nd}{1,2})${PY_SPACE}*[/.\\-]${PY_SPACE}*(\\p{Nd}{1,2})`, "u");

function dateOrder(rawDates: string[]): { order: "dmy" | "mdy"; decided: boolean } {
  let dmy = false, mdy = false;
  for (const d of rawDates) {
    const m = DATE_START.exec(d);
    if (!m) continue;
    dmy ||= Number(asciiDigits(m[1]!)) > 12;
    mdy ||= Number(asciiDigits(m[2]!)) > 12;
  }
  return mdy && !dmy ? { order: "mdy", decided: true } : { order: "dmy", decided: dmy };
}

export function parseQif(data: Uint8Array): ParsedStatement {
  const records: Map<string, string>[] = [];
  let current = new Map<string, string>();
  for (const raw of splitLines(decodeText(data))) {
    const line = pyRstrip(raw);
    if (!line || line.startsWith("!")) continue;
    if (line.startsWith("^")) {
      if (current.size) records.push(current);
      current = new Map();
      continue;
    }
    const first = String.fromCodePoint(line.codePointAt(0)!); // Python indexes by code point
    const code = first.toUpperCase(), value = pyStrip(line.slice(first.length));
    if ((code === "M" || code === "P") && current.has(code)) current.set(code, current.get(code) + " " + value);
    else if (!current.has(code)) current.set(code, value);
  }
  if (current.size) records.push(current);
  if (!records.length) return unreadable("qif", "Arquivo QIF sem lançamentos reconhecíveis.");

  const { order, decided } = dateOrder(records.map((r) => r.get("D") ?? ""));
  const txs: Transaction[] = [];
  const st = newStatement({ format: "qif", method: "qif", status: "ok", transactions: txs });
  for (const r of records) {
    const date = parseDate((r.get("D") ?? "").replaceAll(" ", ""), null, order);
    const amount = parseAmount(r.get("T") || r.get("U"));
    if (date === null || amount === null) continue;
    const payee = cleanText(r.get("P")), memo = cleanText(r.get("M"));
    const description = !memo || payee.includes(memo) ? payee : !payee ? memo : `${payee} ${memo}`;
    txs.push(newTransaction({ date, amount, description, kind: cleanText(r.get("N")) || null }));
  }
  if (txs.length && !decided) st.warnings.push("Datas do QIF ambíguas; lidas como dia/mês/ano.");
  return finalize(st);
}
