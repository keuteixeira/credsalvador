// Open Finance Brasil account transactions (JSON) (port of backend/statements/openfinance.py).
//
// The raw response of the Accounts API, GET /accounts/v2/accounts/{accountId}/transactions
// (AccountTransactionsData v2.4.2):
// https://github.com/OpenBanking-Brasil/openapi/blob/main/swagger-apis/accounts/2.4.2.yml
// v1 used `transactionDate` (YYYY-MM-DD) and a numeric `amount`, so both shapes are accepted.
// `transactionDateTime` is UTC and converted to Brasília time (UTC-3, no DST since 2019) so a
// sale at 22:00 stays on its own day. Future-dated entries are ignored: they haven't happened.

import { cleanText, digits, finalize, newStatement, newTransaction, unreadable, type ParsedStatement, type Transaction } from "./model.ts";
import { daysInMonth, parseAmount, parseDate } from "./numbers.ts";

const MSG_BAD = "Arquivo JSON não está no formato de transações do Open Finance.";
const BRT_OFFSET_MIN = -180;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function items(obj: unknown): unknown[] | null {
  if (Array.isArray(obj)) return obj;
  if (isObj(obj)) {
    for (const key of ["data", "transactions", "transacoes"]) {
      const v = obj[key];
      if (Array.isArray(v)) return v;
      if (isObj(v)) {
        const inner = items(v);
        if (inner !== null) return inner;
      }
    }
  }
  return null;
}

const ISO_DATE = /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{4})(\d{2})(\d{2}))/;
// Time as Python 3.12's datetime.fromisoformat reads it: HH, HH:MM, HH:MM:SS or the basic forms
// (one separator style throughout), with an optional fraction ("." or ","), then an optional UTC offset
// +HH, +HH:MM, +HHMM, +HH:MM:SS (with fraction). Fractions never change the day, so they are not kept.
const ISO_TIME = /^(\d{2})(?:(:?)(\d{2})(?:\2(\d{2}))?)?(?:[.,]\d*)?$/;
const ISO_OFFSET = /^([+-])(\d{2})(?::?(\d{2})(?::?(\d{2})(?:[.,]\d+)?)?)?$/;

/**
 * Like Python's datetime.fromisoformat(s).astimezone(BRT).date(); a value without an offset keeps its
 * own date. null where Python raises ValueError. Not handled: ISO week dates ("2026-W38-3").
 * The character after the date may be anything but a digit ("T", " ", ...), as in Python.
 */
function isoToBrtDate(s: string): string | null {
  const dm = ISO_DATE.exec(s);
  if (!dm) return null;
  const [y, mo, d] = (dm[1] ? [dm[1], dm[2], dm[3]] : [dm[4], dm[5], dm[6]]).map(Number) as [number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  const date = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const rest = s.slice(dm[0].length);
  if (!rest) return date;
  const tstr = rest.slice(String.fromCodePoint(rest.codePointAt(0)!).length); // drop the separator
  const cut = tstr.search(/[+-]/);
  const tm = ISO_TIME.exec(cut < 0 ? tstr : tstr.slice(0, cut));
  if (!tm) return null;
  const [h, mi, sec] = [tm[1], tm[3], tm[4]].map((g) => (g === undefined ? 0 : Number(g))) as [number, number, number];
  if (h > 23 || mi > 59 || sec > 59) return null;
  if (cut < 0) return date;
  const om = ISO_OFFSET.exec(tstr.slice(cut));
  if (!om) return null;
  const [oh, omin, osec] = [om[2], om[3], om[4]].map((g) => (g === undefined ? 0 : Number(g))) as [number, number, number];
  const offsetMin = (om[1] === "-" ? -1 : 1) * (oh * 60 + omin + osec / 60); // minutes east of UTC; Python does not range-check minutes
  if (Math.abs(offsetMin) >= 24 * 60) return null;
  const utc = Date.UTC(y, mo - 1, d, h, mi, sec) - offsetMin * 60_000;
  return new Date(utc + BRT_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

function itemDate(item: Obj): string | null {
  const dt = item.transactionDateTime;
  if (typeof dt === "string" && dt.trim()) {
    const s = dt.trim().replaceAll("Z", "+00:00");
    return isoToBrtDate(s) ?? parseDate(s);
  }
  return parseDate(item.transactionDate || item.bookingDate);
}

function itemAmount(item: Obj) {
  let raw = "transactionAmount" in item ? item.transactionAmount : item.amount;
  if (isObj(raw)) raw = raw.amount;
  // The API always uses a dot decimal. JSON numbers go through their shortest decimal text.
  return typeof raw === "string" ? parseAmount(raw, ".") : parseAmount(raw);
}

export function parseOpenFinance(data: Uint8Array): ParsedStatement {
  let obj: unknown;
  try {
    obj = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    return unreadable("openfinance", "Arquivo JSON inválido.");
  }
  const list = items(obj);
  if (list === null || (list.length && !list.some((i) => isObj(i) && "creditDebitType" in i))) {
    return unreadable("openfinance", MSG_BAD);
  }
  const txs: Transaction[] = [];
  const st = newStatement({ format: "openfinance", method: "openfinance", status: "ok", transactions: txs });
  let skippedFuture = 0;
  for (const item of list) {
    if (!isObj(item)) continue;
    if (String(item.completedAuthorisedPaymentType ?? "").toUpperCase() === "LANCAMENTO_FUTURO") {
      skippedFuture++;
      continue;
    }
    const date = itemDate(item);
    let amount = itemAmount(item);
    if (date === null || amount === null) continue;
    amount = String(item.creditDebitType ?? "").toUpperCase().startsWith("DEB") ? amount.abs().neg() : amount.abs();
    txs.push(newTransaction({
      date, amount,
      description: cleanText(item.transactionName) || cleanText(item.type),
      fitid: cleanText(item.transactionId) || null,
      counterpartyDoc: digits(item.partieCnpjCpf),
      kind: cleanText(item.type).toUpperCase() || null,
    }));
  }
  if (skippedFuture) st.warnings.push(`${skippedFuture} lançamento(s) futuro(s) ignorado(s).`);
  return finalize(st);
}
