// PDF statements (port of backend/statements/pdf.py), the one format every bank exports.
//
// Three strategies, cheapest and most trustworthy first:
//   1. "pdf-table": ruled tables (Python used pdfplumber's extract_tables()); rows go through the same column
//      mapping as CSV/XLSX. LiteParse reads the PDF (text items with positions, vector graphics, passwords); the
//      table finder and the cell text, header row included, are ported from pdfplumber, see "ruled tables" below.
//   2. "pdf-text": line-by-line regex over the page text for lines that start with a date and end with one or
//      two Brazilian amounts (value and optional running balance). Unsigned values get their sign from the
//      change in running balance when it is printed.
//   3. "pdf-llm": only when 1 and 2 find nothing in a text PDF. The LLM reads each page and proposes rows, but a
//      row is kept only if its amount string literally appears in that page's text, and the number is parsed by
//      our own parser, so the model can't invent money.
//
// Encrypted PDFs (C6, and banks using CPF/CNPJ digits as password) are opened with the supplied passwords plus
// their digits-only and short-prefix variants.

import type { Decimal } from "decimal.js";
import {
  PY_SPACE, asciiDigits, bankFromText, cleanText, finalize, newStatement, newTransaction, normKey, pyStrip, unreadable,
  type LLMClient, type ParsedStatement,
} from "./model.ts";
import { parseAmount, parseDate } from "./numbers.ts";
import { parseRowsAny, splitLines } from "./tabular.ts";

const MSG_PASSWORD = "PDF protegido por senha. Informe a senha do arquivo (geralmente números do CPF ou CNPJ).";
const MSG_SCANNED = "O PDF parece ser uma imagem digitalizada, sem texto legível. Envie o extrato exportado pelo banco.";
const MSG_NO_ROWS = "Não conseguimos ler os lançamentos deste PDF. Se possível, envie o extrato em OFX ou CSV.";
const MSG_LLM = "Lançamentos lidos automaticamente do PDF; confira os valores.";

// Python's re is Unicode for str patterns: \d is \p{Nd}, \s is PY_SPACE, \w is letters, numbers and "_".
const D = "\\p{Nd}", SP = PY_SPACE, W = "[\\p{L}\\p{N}_]";
const AMT = `\\(?[-+]?${SP}?(?:R\\$${SP}?)?[-+]?${D}{1,3}(?:\\.${D}{3})*,${D}{2}\\)?(?:${SP}?[-+CD](?!${W}))?`;
const LINE = new RegExp(
  `^(?<date>${D}{2}/${D}{2}(?:/${D}{2,4})?)${SP}+(?<desc>.*?)${SP}+(?<a1>${AMT})(?:${SP}+(?<a2>${AMT}))?${SP}*$`, "u");
const PERIOD = new RegExp(`(${D}{2}/${D}{2}/${D}{4})${SP}*(?:a|à|até|ate|-|–)${SP}*(${D}{2}/${D}{2}/${D}{4})`, "iu");
const ACCOUNT = new RegExp(
  `(?<!${W})conta(?:${SP}+corrente)?${SP}*(?:n[ºo°.]*)?${SP}*:?${SP}*(${D}[${D}.\\-/ ]{3,20}${D})`, "iu");

const int = (s: string) => Number(asciiDigits(s));

/** Python's int(str): throws on anything but optional sign, digits (any script) and single underscores between them. */
function pyInt(s: string): number {
  const t = pyStrip(s);
  if (!new RegExp(`^[+-]?${D}+(?:_${D}+)*$`, "u").test(t)) throw new SyntaxError(`invalid literal for int(): ${s}`);
  return Number(asciiDigits(t.replace(/_/g, "")));
}

/** Python's `[:n]` on a str counts code points. */
const head = (s: string, n: number) => Array.from(s).slice(0, n).join("");

/** The passwords to try, in order: "" first, then each given one as typed, digits only, and its first 4, 5 and 6 digits. */
export function passwordCandidates(passwords: readonly string[] = []): string[] {
  const out = [""];
  for (const raw of passwords) {
    const p = pyStrip(raw || "");
    const d = p.replace(/\P{Nd}/gu, "");
    for (const c of [p, d, head(d, 4), head(d, 5), head(d, 6)]) if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

export interface Page {
  text: string;
  tables: string[][][];
}

export type OpenResult = { status: "ok"; pages: Page[] } | { status: "needs_password" | "unreadable"; pages: [] };

// LiteParse's shapes, reduced to what is read here.
interface Rect { x: number; y: number; width: number; height: number }
interface Item { text: string; x: number; y: number; width: number; height: number }
interface VectorLine { x1: number; y1: number; x2: number; y2: number; stroke?: boolean }
interface VectorShape { bbox: Rect }
interface ParsedPage { text: string; textItems: Item[]; vectorGraphics?: { lines: VectorLine[]; shapes: VectorShape[] } }

// ---------------------------------------------------------------- ruled tables
// Python took tables from pdfplumber's extract_tables() with default settings: tables drawn with ruling lines or cell
// rectangles, nothing guessed from text alignment. LiteParse's own table blocks also read borderless tables, and lose
// or misplace rows when a page is unusual (a wrapped description, a short page), so only its text items and vector
// graphics are used here, and the table finder is pdfplumber's "lines" strategy: edges, merged, their intersections,
// the smallest closed cell at each, cells that share a corner grouped into tables. A statement whose table has no
// complete grid goes down the text-lines path, as it did in Python.

const TOL = 3; // pdfplumber's snap, join and intersection tolerance (and its text line tolerance)

interface Edge { at: number; from: number; to: number; id: number } // a horizontal edge at y=at, or a vertical one at x=at

/** Snap edges whose position is within TOL of the next to their cluster's mean, then join collinear edges that touch. */
function mergeEdges(edges: Omit<Edge, "id">[]): Edge[] {
  const sorted = [...edges].sort((a, b) => a.at - b.at);
  const clusters: Omit<Edge, "id">[][] = [];
  for (const e of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && e.at - last[last.length - 1]!.at <= TOL) last.push(e);
    else clusters.push([e]);
  }
  const out: Edge[] = [];
  for (const cluster of clusters) {
    const at = cluster.reduce((n, e) => n + e.at, 0) / cluster.length;
    let current: Edge | null = null;
    for (const e of cluster.sort((a, b) => a.from - b.from)) {
      if (current && e.from <= current.to + TOL) current.to = Math.max(current.to, e.to);
      else out.push((current = { at, from: e.from, to: e.to, id: 0 }));
    }
  }
  return out.filter((e) => e.to - e.from >= TOL).map((e, id) => ({ ...e, id }));
}

type Cell = [x0: number, top: number, x1: number, bottom: number];

function findCells(vg: NonNullable<ParsedPage["vectorGraphics"]>): Cell[] {
  const hs: Omit<Edge, "id">[] = [], vs: Omit<Edge, "id">[] = [];
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    if (Math.abs(y1 - y0) <= 1) hs.push({ at: (y0 + y1) / 2, from: Math.min(x0, x1), to: Math.max(x0, x1) });
    else if (Math.abs(x1 - x0) <= 1) vs.push({ at: (x0 + x1) / 2, from: Math.min(y0, y1), to: Math.max(y0, y1) });
  };
  for (const l of vg.lines) if (l.stroke !== false) add(l.x1, l.y1, l.x2, l.y2);
  for (const { bbox: b } of vg.shapes) { // a rectangle gives its four sides, a thin one (a stroked line) just its middle
    if (Math.min(b.width, b.height) <= TOL) {
      if (b.width >= b.height) add(b.x, b.y + b.height / 2, b.x + b.width, b.y + b.height / 2);
      else add(b.x + b.width / 2, b.y, b.x + b.width / 2, b.y + b.height);
    } else {
      add(b.x, b.y, b.x + b.width, b.y);
      add(b.x, b.y + b.height, b.x + b.width, b.y + b.height);
      add(b.x, b.y, b.x, b.y + b.height);
      add(b.x + b.width, b.y, b.x + b.width, b.y + b.height);
    }
  }
  const H = mergeEdges(hs), V = mergeEdges(vs);
  if (!H.length || !V.length) return [];

  // intersections: a vertical edge crossing a horizontal one (within TOL)
  const at = new Map<string, { x: number; y: number; h: Set<number>; v: Set<number> }>();
  for (const v of V) {
    for (const h of H) {
      if (v.at >= h.from - TOL && v.at <= h.to + TOL && v.from <= h.at + TOL && v.to >= h.at - TOL) {
        const key = `${v.at},${h.at}`;
        const pt = at.get(key) ?? { x: v.at, y: h.at, h: new Set(), v: new Set() };
        pt.h.add(h.id);
        pt.v.add(v.id);
        at.set(key, pt);
      }
    }
  }
  const points = [...at.values()].sort((p, q) => p.x - q.x || p.y - q.y);
  const shares = (a: Set<number>, b: Set<number>) => [...a].some((id) => b.has(id));
  const connected = (p: (typeof points)[0], q: (typeof points)[0]) =>
    (p.x === q.x && shares(p.v, q.v)) || (p.y === q.y && shares(p.h, q.h));

  const cells: Cell[] = [];
  points.forEach((p, i) => {
    const rest = points.slice(i + 1);
    const below = rest.filter((q) => q.x === p.x), right = rest.filter((q) => q.y === p.y);
    for (const b of below) {
      if (!connected(p, b)) continue;
      for (const r of right) {
        if (!connected(p, r)) continue;
        const corner = at.get(`${r.x},${b.y}`);
        if (corner && connected(corner, r) && connected(corner, b)) {
          cells.push([p.x, p.y, r.x, b.y]);
          return; // the smallest cell with this top-left corner
        }
      }
    }
  });
  return cells;
}

/** Cells that share a corner are one table; a lone cell is not a table. Tables come top to bottom, left to right. */
function cellsToTables(cells: Cell[]): Cell[][] {
  const corners = ([x0, t, x1, b]: Cell) => [`${x0},${t}`, `${x1},${t}`, `${x0},${b}`, `${x1},${b}`];
  const tables: Cell[][] = [];
  let remaining = [...cells], current: Cell[] = [], seen = new Set<string>();
  while (remaining.length) {
    const before = current.length;
    const next: Cell[] = [];
    for (const cell of remaining) {
      if (!current.length || corners(cell).some((c) => seen.has(c))) {
        current.push(cell);
        corners(cell).forEach((c) => seen.add(c));
      } else {
        next.push(cell);
      }
    }
    remaining = next;
    if (current.length === before) {
      tables.push(current);
      [current, seen] = [[], new Set()];
    }
  }
  if (current.length) tables.push(current);
  return tables.filter((t) => t.length > 1)
    .sort((a, b) => Math.min(...a.map((c) => c[1])) - Math.min(...b.map((c) => c[1])) || Math.min(...a.map((c) => c[0])) - Math.min(...b.map((c) => c[0])));
}

/** The text items whose centre lies in the cell, lines top to bottom, each line left to right (pdfplumber's chars-in-cell). */
function cellText(cell: Cell, items: { i: Item; cx: number; cy: number }[]): string {
  const [x0, top, x1, bottom] = cell;
  const inside = items.filter(({ cx, cy }) => cx >= x0 && cx < x1 && cy >= top && cy < bottom).sort((p, q) => p.cy - q.cy);
  const lines: (typeof inside)[] = [];
  for (const it of inside) {
    const line = lines[lines.length - 1];
    if (line && it.cy - line[0]!.cy <= TOL) line.push(it);
    else lines.push([it]);
  }
  return lines.map((l) => l.sort((p, q) => p.cx - q.cx).map(({ i }) => i.text).join(" ")).join("\n");
}

function ruledTables(page: ParsedPage): string[][][] {
  if (!page.vectorGraphics) return [];
  const items = page.textItems.map((i) => ({ i, cx: i.x + i.width / 2, cy: i.y + i.height / 2 }));
  return cellsToTables(findCells(page.vectorGraphics)).map((cells) => {
    const xs = [...new Set(cells.map((c) => c[0]))].sort((a, b) => a - b);
    const tops = [...new Set(cells.map((c) => c[1]))].sort((a, b) => a - b);
    return tops.map((top) => xs.map((x) => {
      const cell = cells.find((c) => c[0] === x && c[1] === top);
      return cell ? cellText(cell, items) : "";
    }));
  });
}

/**
 * The page text the way pdfplumber's extract_text() builds it: items whose tops are within TOL of the next one
 * (chained) are one line, left to right, with a space where the gap between two items is more than TOL. Words are
 * single-spaced, lines top to bottom, and there are no blank lines. LiteParse's own `text` is laid out in columns by
 * a heuristic that can reorder lines; this does not.
 */
function pageText(items: Item[]): string {
  const sorted = items.filter((i) => i.text.trim()).sort((p, q) => p.y - q.y);
  const lines: Item[][] = [];
  for (const it of sorted) {
    const line = lines[lines.length - 1];
    if (line && it.y - line[line.length - 1]!.y <= TOL) line.push(it);
    else lines.push([it]);
  }
  return lines.map((line) => {
    let text = "", end = -Infinity;
    for (const it of line.sort((p, q) => p.x - q.x)) {
      const words = pyStrip(it.text).replace(new RegExp(`${SP}+`, "g"), " ");
      text += (text && it.x - end > TOL ? " " : "") + words;
      end = it.x + it.width;
    }
    return text;
  }).join("\n");
}

/** Per-PDF deadline, PDF_PARSE_TIMEOUT_MS (default 30 s). */
const parseTimeoutMs = () => Number(process.env.PDF_PARSE_TIMEOUT_MS) || 30_000;

const PASSWORD_ERROR = /password/i;

/** Exported for scripts/pdf-trial.ts (removed; at projectsbyif/cda_5@5b3204e, see README), which compares these tables with pdfplumber's. */
export async function openPages(data: Uint8Array, passwords: readonly string[]): Promise<OpenResult> {
  // LiteParse converts Office and image files too; only ever hand it something that is a PDF.
  const start = Buffer.from(data.subarray(0, 1024)).indexOf("%PDF");
  if (start < 0) return { status: "unreadable", pages: [] };
  const pdf = Buffer.from(data.subarray(start)); // junk before the header is allowed; offsets in the file count from the header
  const { LiteParse } = await import("@llamaindex/liteparse");
  let needsPassword = false;
  for (const pw of passwordCandidates(passwords)) {
    // Pool mode runs PDFium in a worker process the pool can SIGKILL: a hostile PDF that hangs or crashes it costs
    // this parse, not the server. The password is a per-instance setting, so each candidate gets its own one-worker pool.
    let lp: InstanceType<typeof LiteParse> | undefined;
    try {
      lp = new LiteParse({ ocrEnabled: false, quiet: true, outputFormat: "json", extractVectorGraphics: true, password: pw || undefined,
        poolSize: 1, parseTimeoutMs: parseTimeoutMs() });
      const result = await lp.parse(pdf);
      if (result.pageErrors?.length) return { status: "unreadable", pages: [] }; // pdfplumber raises on a broken page
      const pages = (result.pages as ParsedPage[]).map((p) => ({
        text: pageText(p.textItems),
        tables: ruledTables(p),
      }));
      return { status: "ok", pages };
    } catch (e) { // parsing untrusted files must never throw
      if (PASSWORD_ERROR.test(e instanceof Error ? e.message : String(e))) {
        needsPassword = true;
        continue;
      }
      return { status: "unreadable", pages: [] }; // includes ParseTimeoutError and a worker that died
    } finally {
      lp?.close();
    }
  }
  return { status: needsPassword ? "needs_password" : "unreadable", pages: [] };
}

type Resolve = (ddmm: string) => string | null;

function inferYear(text: string, period: [string, string] | null): Resolve {
  const years = new Map<number, number>();
  for (const m of text.matchAll(new RegExp(`${D}{2}/${D}{2}/(${D}{4})`, "gu"))) years.set(int(m[1]!), (years.get(int(m[1]!)) ?? 0) + 1);
  let common: number | null = null, best = 0;
  for (const [y, n] of years) if (n > best) [common, best] = [y, n]; // Counter.most_common: first seen wins a tie
  return (ddmm) => {
    const chars = Array.from(ddmm);
    const d = pyInt(chars.slice(0, 2).join("")), m = pyInt(chars.slice(3, 5).join(""));
    const two = (n: number) => String(n).padStart(2, "0");
    if (period) {
      for (let y = int(period[0].slice(0, 4)); y <= int(period[1].slice(0, 4)); y++) {
        const cand = parseDate(`${two(d)}/${two(m)}/${y}`);
        if (cand && period[0] <= cand && cand <= period[1]) return cand;
      }
    }
    return common ? parseDate(`${two(d)}/${two(m)}/${common}`) : null;
  };
}

function explicitSign(raw: string): boolean {
  const s = pyStrip(raw);
  return /^[-+(]/.test(s) || /[-+DC)]$/.test(s) || s.includes("R$ -") || s.includes("R$-");
}

function parseText(pages: string[], st: ParsedStatement, period: [string, string] | null): void {
  const text = pages.join("\n");
  const resolve = inferYear(text, period);
  let prevBalance: Decimal | null = null;
  let unsure = 0;
  for (const line of splitLines(text)) {
    const m = LINE.exec(pyStrip(line));
    if (!m) continue;
    const g = m.groups!;
    const rawDate = g.date!;
    const date = Array.from(rawDate).length > 5 ? parseDate(rawDate) : resolve(rawDate);
    let amount = parseAmount(g.a1);
    const balance = g.a2 ? parseAmount(g.a2) : null;
    const desc = cleanText(g.desc);
    if (date === null || amount === null) continue;
    if (normKey(desc).startsWith("saldo") || normKey(desc).startsWith("s a l d o")) {
      const value = balance ?? amount;
      st.balances.push([date, value]);
      prevBalance = value;
      continue;
    }
    if (!explicitSign(g.a1!)) {
      if (balance !== null && prevBalance !== null && balance.minus(prevBalance).abs().eq(amount.abs())) {
        amount = balance.gte(prevBalance) ? amount.abs() : amount.abs().neg();
      } else {
        unsure++;
      }
    }
    st.transactions.push(newTransaction({ date, amount, description: desc, balance }));
    if (balance !== null) prevBalance = balance;
  }
  if (unsure) st.warnings.push(`Sinal de ${unsure} lançamento(s) não identificado no PDF; considerados como entradas.`);
}

const LLM_SYSTEM =
  "Você lê o texto de uma página de extrato bancário brasileiro e lista os lançamentos. " +
  "Copie o valor exatamente como impresso (ex.: '1.234,56'), sem calcular nem arredondar. " +
  "sign é '+' para entradas/créditos e '-' para saídas/débitos. Ignore linhas de saldo.";
const LLM_SCHEMA = {
  type: "object",
  properties: {
    rows: {
      type: "array",
      items: {
        type: "object",
        properties: {
          date: { type: "string", description: "dd/mm/yyyy" },
          description: { type: "string" },
          amount: { type: "string", description: "como impresso" },
          sign: { type: "string", enum: ["+", "-"] },
        },
        required: ["date", "description", "amount", "sign"],
      },
    },
  },
  required: ["rows"],
};

/** Python's `str(x or "")` for the JSON values a model may send. */
const pyStr = (v: unknown): string => (v === null || v === undefined || v === false || v === 0 || v === "" ? "" : String(v));
const isDict = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

async function parseLlm(pages: string[], st: ParsedStatement, llm: LLMClient, period: [string, string] | null): Promise<void> {
  const resolve = inferYear(pages.join("\n"), period);
  const squash = (s: string) => s.replace(new RegExp(`${SP}+`, "g"), " ");
  let dropped = 0;
  for (const pageText of pages) {
    if (!pyStrip(pageText)) continue;
    const answer = await llm.chatJson(LLM_SYSTEM, pageText, LLM_SCHEMA);
    if (!isDict(answer)) throw new TypeError("answer is not an object");
    const flat = squash(pageText);
    const rows = answer.rows;
    for (const row of (Array.isArray(rows) ? rows : [])) {
      if (!isDict(row)) continue;
      const raw = pyStrip(pyStr(row.amount));
      if (!raw || (!pageText.includes(raw) && !flat.includes(squash(raw)))) {
        dropped++;
        continue;
      }
      let amount = parseAmount(raw);
      const rawDate = pyStrip(pyStr(row.date));
      const date = Array.from(rawDate).length > 5 ? parseDate(rawDate) : rawDate ? resolve(rawDate) : null;
      if (amount === null || date === null) {
        dropped++;
        continue;
      }
      if (!explicitSign(raw)) amount = row.sign === "-" ? amount.abs().neg() : amount.abs();
      st.transactions.push(newTransaction({ date, amount, description: cleanText(row.description) }));
    }
  }
  if (dropped) st.warnings.push(`${dropped} linha(s) descartada(s) por não conferirem com o texto do PDF.`);
}

export async function parsePdf(data: Uint8Array, passwords: readonly string[] = [], llm: LLMClient | null = null): Promise<ParsedStatement> {
  const opened = await openPages(data, passwords);
  if (opened.status === "needs_password") {
    return newStatement({ format: "pdf", method: "none", status: "needs_password", warnings: [MSG_PASSWORD] });
  }
  if (opened.status !== "ok") return unreadable("pdf", "Não foi possível abrir o PDF.");
  const texts = opened.pages.map((p) => p.text);
  const full = texts.join("\n");
  if (!pyStrip(full)) return unreadable("pdf", MSG_SCANNED);

  let period: [string, string] | null = null;
  const pm = PERIOD.exec(full);
  if (pm) {
    const a = parseDate(pm[1]), b = parseDate(pm[2]);
    if (a && b && a <= b) period = [a, b];
  }
  const am = ACCOUNT.exec(full);

  const base = (method: string): ParsedStatement => {
    const st = newStatement({ format: "pdf", method, status: "ok", bank: bankFromText(full), account: am ? pyStrip(am[1]!) : null });
    if (period) [st.periodStart, st.periodEnd] = period;
    return st;
  };

  const tableRows = opened.pages.flatMap((p) => p.tables.flat());
  if (tableRows.length) {
    const tab = parseRowsAny(tableRows, "pdf");
    if (tab && tab.transactions.length) {
      const st = base("pdf-table");
      [st.transactions, st.balances, st.warnings] = [tab.transactions, tab.balances, tab.warnings];
      return finalize(st);
    }
  }

  let st = base("pdf-text");
  parseText(texts, st, period);
  if (st.transactions.length) return finalize(st);

  if (!llm) {
    st = base("none");
    st.status = "unreadable";
    st.warnings.push(MSG_NO_ROWS);
    return st;
  }
  st = base("pdf-llm");
  try {
    await parseLlm(texts, st, llm, period);
  } catch { // parsing untrusted files must never throw
    st.transactions = [];
    [st.method, st.status] = ["none", "unreadable"];
    st.warnings.push(MSG_NO_ROWS + " A leitura automática assistida não está disponível.");
    return st;
  }
  if (st.transactions.length) {
    st.warnings.unshift(MSG_LLM);
  } else {
    [st.method, st.status] = ["pdf-llm", "unreadable"];
    st.warnings.push(MSG_NO_ROWS);
  }
  return finalize(st);
}
