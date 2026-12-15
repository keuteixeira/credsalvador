// Brazilian amount and date parsing (port of backend/statements/numbers.py).
//
// Every parser funnels cell values through these two functions. Both return null rather than
// throwing: a single odd cell must never sink a whole statement. Money stays a decimal.js
// Decimal from the first character to the output; numbers from spreadsheets are converted
// through their shortest decimal text, like Python's Decimal(repr(float)).

import { Decimal } from "decimal.js";
import { PY_SPACE, asciiDigits, pyStrip } from "./model.ts";

const HALF_EVEN = Decimal.ROUND_HALF_EVEN; // Python's quantize default

/**
 * Decimal.quantize(Decimal("0.01")). Python's default context has 28 digits, so a result with more than 26
 * integer digits raises InvalidOperation there (parse_statement then answers "unreadable"); it throws here.
 */
export function cents(d: Decimal): Decimal {
  const r = d.toDecimalPlaces(2, HALF_EVEN);
  if (!r.abs().lt(1) && r.e + 1 > 26) throw new RangeError("quantize: too many digits");
  return r;
}

// Python's re is Unicode for str patterns: \d is \p{Nd} (int() and Decimal() read those digits), \s is PY_SPACE and
// "." leaves out only "\n". Values are turned to ASCII digits with asciiDigits before Number() and Decimal().
const D = "\\p{Nd}", SP = PY_SPACE;
const TRAILING_CD = new RegExp(`^([^\\n]*${D})${SP}*([DCdc])$`, "u");
const DMY = new RegExp(`^(${D}{1,2})[/.\\-](${D}{1,2})[/.\\-](${D}{2,4})(?!${D})`, "u");
const YMD = new RegExp(`^(${D}{4})-(${D}{1,2})-(${D}{1,2})(?!${D})`, "u");
const QIF_APOSTROPHE = new RegExp(`^(${D}{1,2})/${SP}*(${D}{1,2})'${SP}*(${D}{2,4})`, "u");
const AMOUNT_SHAPE = new RegExp(`^(?:${D}[${D}.,]*|[.,]${D}+)$`, "u");
const num = (g: string | undefined) => Number(asciiDigits(g!));

/**
 * Parse a money value into a 2-place Decimal, or null if it isn't one.
 * `decimalSep` ("," or ".") is a hint for the ambiguous single-separator case; with no hint a
 * lone "," is decimal and a lone "." followed by exactly three digits is a thousands separator.
 */
export function parseAmount(value: unknown, decimalSep: string | null = null): Decimal | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (Decimal.isDecimal(value)) return value.isFinite() ? cents(value) : null;
  if (typeof value === "number") return Number.isFinite(value) ? cents(new Decimal(String(value))) : null;

  let s = pyStrip(String(value).replace(/\u00a0/g, " "));
  if (!s) return null;
  let neg = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    neg = true;
    s = pyStrip(s.slice(1, -1));
  }
  const m = TRAILING_CD.exec(s);
  if (m) {
    s = m[1]!;
    neg ||= m[2]!.toUpperCase() === "D";
  }
  s = pyStrip(s.replace(/R\$|BRL/gi, ""));
  if (s.endsWith("-")) {
    neg = true;
    s = pyStrip(s.slice(0, -1));
  } else if (s.endsWith("+")) {
    s = pyStrip(s.slice(0, -1));
  }
  while (s[0] === "-" || s[0] === "+") {
    neg ||= s[0] === "-";
    s = pyStrip(s.slice(1));
  }
  s = s.replace(/ /g, "");
  if (!AMOUNT_SHAPE.test(s)) return null;
  s = asciiDigits(s);

  const hasDot = s.includes("."), hasComma = s.includes(",");
  const count = (c: string) => s.split(c).length - 1;
  if (hasDot && hasComma) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replaceAll(".", "").replace(",", ".") : s.replaceAll(",", "");
  } else if (hasComma) {
    const grouped = /^\d{1,3}(,\d{3})+$/.test(s);
    s = count(",") > 1 || (decimalSep === "." && grouped) ? s.replaceAll(",", "") : s.replace(",", ".");
  } else if (hasDot) {
    const grouped = /^\d{1,3}(\.\d{3})+$/.test(s);
    if (count(".") > 1 || (grouped && decimalSep !== ".")) s = s.replaceAll(".", "");
  }
  let d: Decimal;
  try {
    d = new Decimal(s);
  } catch {
    return null;
  }
  return cents(neg ? d.neg() : d); // outside the try, like Python: quantize may raise
}

const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function mkDate(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return iso(y, m, d);
}

/** strptime for the directives bank exports use: %d %m %Y %y and literal text. Whole string must match. */
function strptime(s: string, fmt: string): string | null {
  const order: string[] = [];
  let unsupported = false;
  const pattern = fmt.replace(/%(.)|[.*+?^${}()|[\]\\]/g, (tok, dir?: string) => {
    if (dir === undefined) return "\\" + tok;
    if (dir === "%") return "%";
    if (!"dmYy".includes(dir)) unsupported = true;
    order.push(dir);
    return dir === "Y" ? "(\\d{4})" : dir === "y" ? "(\\d{2})" : "(\\d{1,2})";
  });
  if (unsupported) return null;
  const m = new RegExp(`^${pattern}$`).exec(s);
  if (!m) return null;
  let y = 1900, mo = 1, d = 1;
  order.forEach((dir, i) => {
    const n = Number(m[i + 1]);
    if (dir === "Y") y = n;
    else if (dir === "y") y = n >= 69 ? 1900 + n : 2000 + n;
    else if (dir === "m") mo = n;
    else d = n;
  });
  return mkDate(y, mo, d);
}

/**
 * Parse a statement date to "YYYY-MM-DD", or null.
 * Accepts Date objects (spreadsheet cells), dd/mm/yyyy, dd/mm/yy, dd-mm-yyyy, dd.mm.yyyy,
 * yyyy-mm-dd (with or without a time part), yyyymmdd (OFX) and QIF's `9/15'26`.
 * order="mdy" flips the slash form for Quicken files in US order. `fmt` is a strptime format tried first.
 */
export function parseDate(value: unknown, fmt: string | null = null, order: "dmy" | "mdy" = "dmy"): string | null {
  if (value === null || value === undefined) return null;
  // SheetJS builds cell dates at local midnight, so the local getters give the cell's own day.
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : iso(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === "number" && Number.isNaN(value)) return null;
  const s = pyStrip(String(value).replace(/\u00a0/g, " "));
  if (!s) return null;
  if (fmt) {
    for (const candidate of [s, pyStrip(s).split(new RegExp(`${SP}+`))[0]!]) {
      const r = strptime(candidate, fmt);
      if (r) return r;
    }
  }
  let m = YMD.exec(s);
  if (m) return mkDate(num(m[1]), num(m[2]), num(m[3]));
  m = DMY.exec(s) ?? QIF_APOSTROPHE.exec(s);
  if (m) {
    let a = num(m[1]), b = num(m[2]);
    if (order === "mdy") [a, b] = [b, a];
    return mkDate(num(m[3]), b, a);
  }
  m = new RegExp(`^(${D}{4})(${D}{2})(${D}{2})`, "u").exec(s);
  const chars = Array.from(s); // Python indexes by code point
  if (m && (chars.length === 8 || !/\p{Nd}/u.test(chars[8]!) || chars.length >= 14)) return mkDate(num(m[1]), num(m[2]), num(m[3]));
  return null;
}
