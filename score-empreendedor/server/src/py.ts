// Python behaviours the score, CNPJ and social code depend on: truthiness, str() of numbers,
// float() parsing, "%.2f" formatting, 3.12's compensated sum(), date.fromisoformat and
// datetime.fromisoformat. JS differs from Python in every one of them in small ways.

import { asciiDigits, pyStrip } from "./statements/model.ts";
import { daysInMonth } from "./statements/numbers.ts";
import { pyRound } from "./analysis/numbers.ts";

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** dict.get on something that may not be a dict (Python would raise; the port answers undefined). */
export const get = (o: unknown, k: string): unknown => (isObj(o) ? o[k] : undefined);
export const has = (o: object, k: unknown): k is string => typeof k === "string" && Object.hasOwn(o, k);

/** bool(v): empty lists and dicts are false (JS: true), NaN is true (JS: false). */
export function truthy(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string" || Array.isArray(v)) return v.length > 0;
  if (isObj(v)) return Object.keys(v).length > 0;
  return Boolean(v);
}

/** repr(float): "5.0", "1e+16", "1.5e-05", "inf", "nan". */
export function pyFloatStr(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const a = Math.abs(x);
  if (a >= 1e-4 && a < 1e16) {
    const s = String(x);
    return s.includes(".") ? s : `${s}.0`;
  }
  const [m, e] = x.toExponential().split("e") as [string, string];
  return `${m}e${e[0]}${e.slice(1).padStart(2, "0")}`;
}

/** str(n) for a number read from JSON: whole numbers are ints (JS cannot tell 5 from 5.0), the rest floats. */
export function pyNumStr(x: number): string {
  if (Number.isInteger(x)) return Math.abs(x) >= 1e21 ? BigInt(x).toString() : String(x);
  return pyFloatStr(x);
}

/** str(v) for the values a JSON document holds. */
export function pyStr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (typeof v === "string") return v;
  if (typeof v === "number") return pyNumStr(v);
  if (typeof v === "boolean") return v ? "True" : "False";
  return JSON.stringify(v);
}

/** str(v or ""): "" for every false value. */
export const pyStrOrEmpty = (v: unknown): string => (truthy(v) ? pyStr(v) : "");

const D = "\\p{Nd}(?:_?\\p{Nd})*";
const FLOAT = new RegExp(`^[+-]?(?:${D}(?:\\.(?:${D})?)?|\\.${D})(?:[eE][+-]?${D})?$`, "u");
const SPECIAL = /^([+-]?)(inf|infinity|nan)$/i;

/** float(s): null where Python raises ValueError. Accepts "1_000", "nan", "inf", "1e5", " 5 " and non-ASCII digits. */
export function pyFloat(raw: string): number | null {
  const s = pyStrip(raw);
  const sp = SPECIAL.exec(s);
  if (sp) return sp[2]!.toLowerCase() === "nan" ? NaN : sp[1] === "-" ? -Infinity : Infinity;
  return FLOAT.test(s) ? Number(asciiDigits(s.replaceAll("_", ""))) : null;
}

export const commas = (digits: string): string => digits.replace(/\B(?=(\d{3})+$)/g, ",");

/** f"{x:.{nd}f}" and, with `group`, f"{x:,.{nd}f}": exact ties go to even, like Python (toFixed rounds them up). */
export function pyFixed(x: number, nd: number, group = false): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  const neg = x < 0 || Object.is(x, -0);
  const v = Math.abs(pyRound(x, nd));
  const s = v >= 1e21 ? BigInt(v).toString() + (nd ? `.${"0".repeat(nd)}` : "") : v.toFixed(nd);
  const [int, frac] = s.split(".") as [string, string | undefined];
  const body = (group ? commas(int) : int) + (frac === undefined ? "" : `.${frac}`);
  return neg ? `-${body}` : body;
}

/**
 * sum() of floats. Python 3.12 added Neumaier compensation, so a plain loop can differ in the last digit.
 * Call it only where every item is a float (all the score's sums are).
 */
export function pySum(xs: number[]): number {
  let total = 0, c = 0;
  for (const x of xs) {
    const t = total + x;
    c += Math.abs(total) >= Math.abs(x) ? total - t + x : x - t + total;
    total = t;
  }
  return c && Number.isFinite(c) ? total + c : total;
}

// ---- dates (as "YYYY-MM-DD" strings, which compare in calendar order) -----------------------------

export const isLeap = (y: number): boolean => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const p2 = (n: number, w = 2) => String(n).padStart(w, "0");
const ymd = (y: number, m: number, d: number): string | null =>
  y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m) ? `${p2(y, 4)}-${p2(m)}-${p2(d)}` : null;

/**
 * date.fromisoformat (Python 3.11+): YYYY-MM-DD, YYYYMMDD and ISO week dates (2022-W10-3, 2022W103, 2022-W10).
 * Returns the normalised "YYYY-MM-DD", or null where Python raises. Unlike Date.parse, 2026-02-30 is invalid.
 */
export function pyFromIso(s: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s);
  if (m && (s.length === 8 || s[4] === "-" && s[7] === "-" && s.length === 10)) return ymd(+m[1]!, +m[2]!, +m[3]!);
  const w = /^(\d{4})(-?)W(\d{2})(?:\2(\d))?$/.exec(s); // the dash is all or nothing
  if (!w) return null;
  const [y, wk, wd] = [+w[1]!, +w[3]!, w[4] === undefined ? 1 : +w[4]];
  if (y < 1 || wk < 1 || wd < 1 || wd > 7) return null;
  const jan1 = new Date(0);
  jan1.setUTCFullYear(y, 0, 1);
  const dow = jan1.getUTCDay(); // 0 = Sunday
  if (wk > 52 && !(wk === 53 && (dow === 4 || (dow === 3 && isLeap(y))))) return null;
  const day = new Date(0); // week 1 is the one with January 4th; start from its Monday
  day.setUTCFullYear(y, 0, 4);
  day.setUTCDate(4 - ((day.getUTCDay() + 6) % 7) + (wk - 1) * 7 + (wd - 1));
  return ymd(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate());
}

export interface Stamp { iso: string; us: number }

/**
 * datetime.fromisoformat for timestamps with an offset (the form Apify sends): `iso` is its isoformat(),
 * `us` microseconds since the epoch. null for anything else, including naive timestamps (Python parses
 * those, then fails when it subtracts them from an aware "now"). The sign of "Z" is handled by the caller.
 */
export function pyStamp(text: string): Stamp | null {
  const m = /^(\d{4}-\d{2}-\d{2})[\s\S](\d{2})(?::(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?([+-])(\d{2})(?::?(\d{2}))?$/.exec(text);
  if (!m) return null;
  const day = pyFromIso(m[1]!);
  const [h, mi, se] = [+m[2]!, +(m[3] ?? 0), +(m[4] ?? 0)];
  const micro = +((m[5] ?? "").slice(0, 6).padEnd(6, "0"));
  const off = (m[6] === "-" ? -1 : 1) * (+m[7]! * 60 + +(m[8] ?? 0));
  if (!day || h > 23 || mi > 59 || se > 59 || +(m[8] ?? 0) > 59 || Math.abs(off) >= 1440) return null;
  const t = new Date(0);
  t.setUTCFullYear(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
  t.setUTCHours(h, mi, se, 0);
  const sign = off < 0 ? "-" : "+";
  const iso = `${day}T${p2(h)}:${p2(mi)}:${p2(se)}${micro ? `.${p2(micro, 6)}` : ""}${sign}${p2(Math.floor(Math.abs(off) / 60))}:${p2(Math.abs(off) % 60)}`;
  return { iso, us: t.getTime() * 1000 + micro - off * 60_000_000 };
}

/** datetime.isoformat() of an aware UTC datetime: "2026-12-02T12:00:00+00:00", ".123000" when it has milliseconds. */
export function pyIsoUtc(d: Date): string {
  const s = d.toISOString(); // 2026-12-02T12:00:00.000Z
  const ms = s.slice(20, 23);
  return `${s.slice(0, 19)}${ms === "000" ? "" : `.${ms}000`}+00:00`;
}
