// OFX statements: Money 2000 / OFX 1.x SGML and OFX 2.x XML (port of backend/statements/ofx.py).
//
// Brazilian banks are loose with OFX: the header says USASCII/1252 while the bytes are cp1252,
// files may start with a BOM or blank lines, dates carry [-3:BRT] suffixes, amounts sometimes use
// a decimal comma and FITIDs can be repeated or missing. The text is normalised first (decode,
// drop junk before <OFX>, cut every DTxxx to YYYYMMDD so no timezone shift moves a late-evening
// sale to the next day), then read twice over: first the way ofxparse does (below: a stand-in for
// ofxparse + BeautifulSoup that is as strict as they are with fail_fast), and when that raises or
// drops a transaction, with a regex over the <STMTTRN> blocks.
//
// The npm library ofx-data-extractor 1.6.0 was tried for the first reader and dropped: it rewrites
// amounts ("1,234.56" comes out as 1.23456), throws on an empty tag or a missing closing tag, and
// renames STMTTRN to STRTTRN, so it cannot reproduce which files Python reads which way.

import { Decimal } from "decimal.js";
import ENTITY_TABLE from "./html5-entities.json" with { type: "json" };
import {
  PY_SPACE, asciiDigits, bankFromCode, cleanText, finalize, newStatement, newTransaction, pyStrip, unreadable,
  type ParsedStatement, type Transaction,
} from "./model.ts";
import { daysInMonth, parseAmount, parseDate } from "./numbers.ts";

const DEBIT_TYPES = new Set(["DEBIT", "PAYMENT", "CHECK", "FEE", "SRVCHG", "ATM", "CASH", "DIRECTDEBIT"]);

/** UTF-8 only when it is valid UTF-8 and declared so; else cp1252 (undefined bytes become U+FFFD). */
export function decodeOfx(data: Uint8Array): string {
  if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) data = data.subarray(3);
  if (Buffer.from(data.subarray(0, 600)).toString("latin1").toUpperCase().includes("UTF-8")) {
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
    } catch { /* not UTF-8 after all */ }
  }
  // WHATWG windows-1252 maps the five undefined bytes to C1 controls; Python's errors="replace" gives U+FFFD.
  return new TextDecoder("windows-1252").decode(data).replace(/[\x81\x8d\x8f\x90\x9d]/g, "\ufffd");
}

// Python's re is Unicode for str patterns: \w, \d, \s and (?i) reach beyond ASCII. JS needs the u flag and the
// classes spelled out: \w = [\p{L}\p{N}_], \d = \p{Nd}, \s = PY_SPACE. Every regex below that ports a Python one does.
const DT_VALUE = new RegExp(`(<DT[\\p{L}\\p{N}_]+>)${PY_SPACE}*(\\p{Nd}{8})[^<\\r\\n]*`, "giu");

/** Everything from <OFX> on, with every DTxxx value cut to YYYYMMDD. */
function body(text: string): string {
  const i = text.toUpperCase().indexOf("<OFX>");
  return (i >= 0 ? text.slice(i) : text).replace(DT_VALUE, "$1$2");
}

function tag(block: string, name: string): string | null {
  const m = new RegExp(`<${name}>([^<\\r\\n]*)`, "isu").exec(block);
  return m ? pyStrip(m[1]!) : null;
}

function description(name: unknown, memo: unknown): string {
  const n = cleanText(name), m = cleanText(memo);
  if (!m || m === n || n.includes(m)) return n || m;
  if (!n || m.includes(n)) return m;
  return `${n} ${m}`;
}

// ---------------------------------------------------------------- ofxparse + BeautifulSoup stand-in
//
// Python hands the text to ofxparse, which closes every tag that never has a closing tag, feeds the
// result to BeautifulSoup's html.parser and, with fail_fast on, raises on the first oddity (empty
// required tag, bad date, bad amount, missing FITID...). That "everything was clean" outcome is
// what makes method "ofx" instead of "ofx-regex", and its value rules (toDecimal, entities, text
// running across newlines up to the next tag) differ from the regex reader. The library we tried
// instead (ofx-data-extractor) could not stand in for it: see the issue #5 notes in the PR.

interface Tag { name: string; kids: (Tag | string)[] }
class Strict extends Error {} // anything ofxparse would raise on

/** ofxparse.OfxPreprocessedFile: close the tags that have no closing tag anywhere in the file. */
function closeLoneTags(text: string): string {
  const closing = new Set([...text.matchAll(/<\/([a-z0-9_.]+)>/giu)].map((m) => m[1]!.toUpperCase()));
  let last: string | null = null, out = "";
  for (const token of text.split(/(<\/?[a-z0-9_.]+>)/iu)) {
    const isClosing = token.startsWith("</"), isPI = token.startsWith("<?"), isDecl = token.startsWith("<!");
    const isTag = token.startsWith("<") && !isDecl, isOpen = isTag && !isClosing && !isPI;
    if (isTag && last !== null) {
      out += `</${last}>`;
      last = null;
    }
    if (isOpen) {
      const name = /<([a-z0-9_.]+)>/iu.exec(token)?.[1];
      if (name === undefined) throw new Strict("stray <"); // Python: IndexError on findall()[0]
      if (!closing.has(name.toUpperCase())) last = name;
    }
    out += token;
  }
  return out;
}

// The named character references bs4 knows (html.entities.html5 without the ";" in the keys), by exact
// name. Generated by server/scripts/gen-html5-entities.py (removed; it is at projectsbyif/cda_5@5b3204e). bs4 never matches a prefix of a longer name:
// "&ampx;" is the unknown name "ampx" and stays "&ampx", unlike html.unescape.
const ENTITIES = new Map<string, string>(Object.entries(ENTITY_TABLE));

/** bs4's handle_charref for the "233" / "x41" part of &#233; &#x41; (UnicodeDammit.numeric_character_reference). */
function charref(name: string): string {
  const hex = /^[xX]/.test(name);
  if (!hex && name.length > 4300) throw new Strict("int() digit limit"); // Python raises ValueError
  const n = hex ? parseInt(name.slice(1), 16) : parseInt(name, 10);
  if (n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return "�";
  if (n < 256) { // 0x80-0x9f are cp1252 where it defines them; everything else below 256 is itself
    const c = new TextDecoder("windows-1252").decode(Uint8Array.of(n));
    if (!/[\x81\x8d\x8f\x90\x9d]/.test(c)) return c;
  }
  return String.fromCodePoint(n);
}

interface Events {
  data(text: string): void;
  node(text: string): void; // comment, CDATA, declaration, processing instruction: the text of a separate string child
  start(name: string, selfClosing: boolean): void;
  end(name: string): void;
}

// Python's html.parser regexes, in its own order of preference. "\s" is Python's: PY_SPACE.
const AMP_OR_LT = /[&<]/g;
const CHARREF = /&#([0-9]+|[xX][0-9a-fA-F]+)([^0-9a-fA-F])/yu; // the terminator, "&#233g" included, is any non-hex-digit
const ENTITYREF = /&([a-zA-Z][-.a-zA-Z0-9]*)([^a-zA-Z0-9])/yu;
const INCOMPLETE = /&[a-zA-Z#]/y;
const STARTTAG = /<([a-zA-Z][^\t\n\r\f />\x00]*)[^>]*?(\/?)>/y;
const ENDTAG = new RegExp(`</${PY_SPACE}*([a-zA-Z][-.a-zA-Z0-9:_]*)${PY_SPACE}*>`, "y");
const TAGNAME = new RegExp(`([a-zA-Z][^\\t\\n\\r\\f />\\x00]*)(?:${PY_SPACE}|/(?!>))*`, "y");
const COMMENT_CLOSE = new RegExp(`--${PY_SPACE}*>`, "g");
const DECL_NAME = new RegExp(`[a-zA-Z][-_.a-zA-Z0-9]*${PY_SPACE}*`, "y");
const MARKED_CLOSE = new RegExp(`\\]${PY_SPACE}*\\]${PY_SPACE}*>`, "g");
const MS_MARKED_CLOSE = new RegExp(`\\]${PY_SPACE}*>`, "g");

function at(re: RegExp, s: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(s);
}

/**
 * html.parser.HTMLParser.goahead with convert_charrefs=False, as bs4 drives it: feed() runs it with
 * end=false, close() runs it again with end=true on what was left. Returns the unconsumed rest.
 * Not ported: CDATA mode after <script>/<style>, attributes (a start tag is "<name ...>").
 */
function goahead(raw: string, end: boolean, h: Events): string {
  const n = raw.length;
  let i = 0;

  // each parse* returns the index after the construct, or -1 when it is not terminated
  const bogusComment = (i: number): number => {
    const pos = raw.indexOf(">", i + 2);
    if (pos < 0) return -1;
    h.node(raw.slice(i + 2, pos));
    return pos + 1;
  };
  const section = (i: number): number => { // <![CDATA[ ... ]]> and <![if ...]>
    if (i + 3 === n) return -1;
    const name = at(DECL_NAME, raw, i + 3);
    if (!name) throw new Strict("expected name token"); // AssertionError -> bs4 ParserRejectedMarkup
    if (i + 3 + name[0].length === n) return -1;
    const kind = pyStrip(name[0]).toLowerCase();
    let close: RegExp;
    if (["temp", "cdata", "ignore", "include", "rcdata"].includes(kind)) close = MARKED_CLOSE;
    else if (["if", "else", "endif"].includes(kind)) close = MS_MARKED_CLOSE;
    else throw new Strict("unknown status keyword");
    const m = at(close, raw, i + 3);
    if (!m) return -1;
    const data = raw.slice(i + 3, m.index);
    h.node(data.toUpperCase().startsWith("CDATA[") ? data.slice(6) : data);
    return m.index + m[0].length;
  };
  const declaration = (i: number): number => {
    if (raw.startsWith("<![", i)) return section(i);
    if (raw.slice(i, i + 9).toLowerCase() === "<!doctype") {
      const gt = raw.indexOf(">", i + 9);
      if (gt < 0) return -1;
      h.node(raw.slice(i + 2, gt).slice("DOCTYPE ".length));
      return gt + 1;
    }
    return bogusComment(i);
  };
  const endTag = (i: number): number => {
    const gt = raw.indexOf(">", i + 1);
    if (gt < 0) return -1;
    const exact = at(ENDTAG, raw, i);
    if (exact) {
      h.end(exact[1]!.toLowerCase());
      return gt + 1;
    }
    const name = at(TAGNAME, raw, i + 2);
    if (!name) return raw.startsWith("</>", i) ? i + 3 : bogusComment(i);
    h.end(name[1]!.toLowerCase());
    return raw.indexOf(">", i + 2 + name[0].length) + 1; // "</tag junk>": the junk is dropped
  };

  while (i < n) {
    AMP_OR_LT.lastIndex = i;
    const next = AMP_OR_LT.exec(raw);
    const j = next ? next.index : n;
    if (i < j) h.data(raw.slice(i, j));
    i = j;
    if (i === n) break;
    if (raw[i] === "<") {
      let k: number;
      if (/[a-zA-Z]/.test(raw[i + 1] ?? "")) {
        const m = at(STARTTAG, raw, i);
        k = m ? i + m[0].length : -1;
        if (m) h.start(m[1]!.toLowerCase(), m[2] === "/");
      } else if (raw.startsWith("</", i)) k = endTag(i);
      else if (raw.startsWith("<!--", i)) {
        const m = at(COMMENT_CLOSE, raw, i + 4);
        k = m ? m.index + m[0].length : -1;
        if (m) h.node(raw.slice(i + 4, m.index));
      } else if (raw.startsWith("<?", i)) {
        const gt = raw.indexOf(">", i + 2);
        k = gt < 0 ? -1 : gt + 1;
        if (gt >= 0) h.node(raw.slice(i + 2, gt));
      } else if (raw.startsWith("<!", i)) k = declaration(i);
      else if (i + 1 < n) {
        h.data("<");
        k = i + 1;
      } else break;
      if (k < 0) {
        if (!end) break;
        k = raw.indexOf(">", i + 1);
        if (k < 0) {
          k = raw.indexOf("<", i + 1);
          if (k < 0) k = i + 1;
        } else k++;
        h.data(raw.slice(i, k));
      }
      i = k;
    } else if (raw.startsWith("&#", i)) {
      const m = at(CHARREF, raw, i);
      if (m) {
        h.data(charref(m[1]!));
        i += m[0].length - (m[2] === ";" ? 0 : m[2]!.length);
        continue;
      }
      if (raw.indexOf(";", i) >= 0) { // bail by consuming "&#"
        h.data("&#");
        i += 2;
      }
      break;
    } else {
      const m = at(ENTITYREF, raw, i);
      if (m) {
        h.data(ENTITIES.get(m[1]!) ?? "&" + m[1]);
        i += m[0].length - (m[2] === ";" ? 0 : m[2]!.length);
        continue;
      }
      const inc = at(INCOMPLETE, raw, i);
      if (inc) {
        if (end && inc[0] === raw.slice(i)) i++; // html.parser's own quirk: "&x" at the very end loses the "&"
        break;
      }
      if (i + 1 < n) {
        h.data("&");
        i++;
      } else break;
    }
  }
  if (end && i < n) { // whatever is left (after a break) is text, tags and all
    h.data(raw.slice(i));
    i = n;
  }
  return raw.slice(i);
}

/** html.parser + BeautifulSoup's tree: start tags always nest, an end tag pops back to its open tag. */
function soup(markup: string): Tag {
  const root: Tag = { name: "[document]", kids: [] };
  const stack = [root];
  let textBuf = "";
  const top = () => stack[stack.length - 1]!;
  const flush = () => {
    if (textBuf) top().kids.push(textBuf);
    textBuf = "";
  };
  const events: Events = {
    data: (s) => { textBuf += s; },
    node: (s) => { // bs4 ends the running text first and stores the node's text as its own string child, even if empty
      flush();
      top().kids.push(s);
    },
    start: (name, selfClosing) => {
      flush();
      const tag: Tag = { name, kids: [] };
      top().kids.push(tag);
      if (!selfClosing) stack.push(tag);
    },
    end: (name) => {
      flush();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.name === name) {
          stack.length = i;
          break;
        }
      }
    },
  };
  goahead(goahead(markup, false, events), true, events);
  flush();
  return root;
}

function* walk(t: Tag): Generator<Tag> { // document order, with an explicit stack: unclosed tags nest as deep as the file is long
  const todo: (Tag | string)[] = [...t.kids].reverse();
  for (let k = todo.pop(); k !== undefined; k = todo.pop()) {
    if (typeof k === "string") continue;
    yield k;
    for (let i = k.kids.length - 1; i >= 0; i--) todo.push(k.kids[i]!);
  }
}
const findAll = (t: Tag, name: string): Tag[] => [...walk(t)].filter((x) => x.name === name);
const find = (t: Tag, name: string): Tag | null => findAll(t, name)[0] ?? null;

type Head = { text: string } | "empty" | "tag"; // tag.contents[0]: a string, nothing, or a child Tag
function head(t: Tag): Head {
  const k = t.kids[0];
  return k === undefined ? "empty" : typeof k === "string" ? { text: pyStrip(k) } : "tag";
}
/** `tag.contents[0].strip()` where ofxparse raises on a missing or non-text first child. */
function need(t: Tag): string {
  const h = head(t);
  if (h === "empty" || h === "tag") throw new Strict("empty tag " + t.name);
  return h.text;
}

// strptime's %Y%m%d%H%M%S and %Y%m%d: one-digit month/day/hour/minute/second are allowed, and
// Python only keeps the match if it consumes the whole slice and the date exists. Its \d is \p{Nd}.
const D = "\\p{Nd}";
const STRP_DAY = `(${D}{4})(1[0-2]|0[1-9]|[1-9])(3[01]|[12]${D}|0[1-9]|[1-9]| [1-9])`;
const STRP_FULL = new RegExp(`^${STRP_DAY}(2[0-3]|[01]${D}|${D})([0-5]${D}|${D})(6[01]|[0-5]${D}|${D})`, "u");
const STRP_DATE = new RegExp(`^${STRP_DAY}`, "u");
const OFX_TZ = new RegExp(`\\[(?<tz>[-+]?${D}+\\.?${D}*):[\\p{L}\\p{N}_]*\\]$`, "u");

const codePoints = (s: string, n: number) => Array.from(s).slice(0, n).join(""); // Python slices by code point

function strptime(s: string, re: RegExp): number | null {
  const m = re.exec(s);
  if (!m || m[0].length !== s.length) return null;
  const [y, mo, d, h = 0, mi = 0, sec = 0] = m.slice(1).map((g) => Number(asciiDigits(g))) as number[];
  if (y! < 1 || d! > daysInMonth(y!, mo!) || sec! > 59) return null;
  const t = new Date(0);
  t.setUTCFullYear(y!, mo! - 1, d!);
  t.setUTCHours(h, mi, sec);
  return t.getTime();
}

/** ofxparse.parseOfxDateTime, reduced to its date: tz offset and fraction applied, "" for 00000000. */
function ofxDate(raw: string): string {
  const tzm = OFX_TZ.exec(raw);
  const tzMs = tzm ? Number(asciiDigits(tzm.groups!.tz!)) * 3_600_000 : 0;
  const fm = /^[0-9]*\.([0-9]{0,5})/.exec(raw);
  const fracMs = fm ? Number("0." + fm[1]) * 1000 : 0;
  let t = strptime(codePoints(raw, 14), STRP_FULL);
  if (t === null) {
    if (codePoints(raw, 8) === "00000000") return "";
    t = strptime(codePoints(raw, 8), STRP_DATE);
    if (t === null) throw new Strict("bad date " + raw);
  }
  const out = new Date(t - tzMs + fracMs);
  const y = out.getUTCFullYear();
  if (Number.isNaN(y) || y < 1 || y > 9999) throw new Strict("date out of range");
  return `${String(y).padStart(4, "0")}-${String(out.getUTCMonth() + 1).padStart(2, "0")}-${String(out.getUTCDate()).padStart(2, "0")}`;
}

/** Python's int(s) on a string already stripped: sign, Unicode digits, single "_" between digits, at most 4300 digits. */
function pyIntOk(s: string): boolean {
  return new RegExp(`^[+-]?${D}+(?:_${D}+)*$`, "u").test(s) && s.replaceAll("_", "").replace(/^[+-]/, "").length <= 4300;
}

// Decimal(str): after stripping whitespace every "_" is ignored (even "_1", "1_", "1__0") and any Unicode digit is a digit.
const DECIMAL_LITERAL = /^[+-]?(?:(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|inf(?:inity)?|s?nan\d*)$/i;

/**
 * ofxparse.toDecimal, i.e. its comma/dot/space/plus rewrites and then Decimal(). Like Python it accepts
 * NaN and Infinity (decimal.js has both); only text Decimal() rejects throws. `allowNull` is parseTransaction's
 * "null" amount (read as 0).
 */
function toDecimal(raw: string, allowNull = false): Decimal {
  let d = raw;
  if (/\.[^\n]*,/.test(d)) d = d.replaceAll(".", ""); // Python's "." excludes only \n
  if (/,[^\n]*\./.test(d)) d = d.replaceAll(",", "");
  if (!d.includes(".") && d.includes(",")) d = d.replaceAll(",", ".");
  d = d.replaceAll(" ", "").replaceAll("+", "");
  if (allowNull && (raw === "null" || raw === "-null")) return new Decimal(0);
  const lit = asciiDigits(pyStrip(d).replaceAll("_", ""));
  if (!DECIMAL_LITERAL.test(lit)) throw new Strict("bad amount " + raw);
  const v = /nan/i.test(lit) ? new Decimal(NaN) : /inf/i.test(lit) ? new Decimal(lit.startsWith("-") ? -Infinity : Infinity) : new Decimal(lit);
  // ponytail: decimal.js stops at e+9e15 where Python reaches e+1e18; both end up in the fallback (quantize fails there)
  if (!/inf|nan/i.test(lit) && !v.isFinite()) throw new Strict("exponent out of range");
  return v;
}

/** backend.statements.numbers.parse_amount(Decimal): null for NaN/Infinity, else 2 places (cents() throws where quantize raises). */
const money = (d: Decimal): Decimal | null => parseAmount(d);

const NOTHING: Tag = { name: "", kids: [] };
const AGGREGATE_TYPES = [
  "buydebt", "buymf", "buyopt", "buyother", "buystock", "closureopt", "income", "invexpense", "jrnlfund", "jrnlsec",
  "margininterest", "reinvest", "retofcap", "selldebt", "sellmf", "sellopt", "sellother", "sellstock", "split", "transfer",
];

function viaSoup(text: string): ParsedStatement {
  const doc = soup(closeLoneTags(text));
  if (!find(doc, "ofx")) throw new Strict("The ofx file is empty!");
  const sonrs = find(doc, "sonrs");
  if (sonrs) {
    const code = find(sonrs, "code");
    if (!code || !pyIntOk(need(code))) throw new Strict("signon code");
  }
  for (const name of ["stmttrnrs", "ccstmttrnrs"]) {
    const rs = find(doc, name);
    if (!rs) continue;
    const uid = find(rs, "trnuid");
    if (uid) need(uid);
    const status = find(rs, "status");
    if (status) {
      const code = find(status, "code"), severity = find(status, "severity"), message = find(status, "message");
      if (!code || !severity || !pyIntOk(need(code))) throw new Strict("status");
      need(severity);
      if (message) need(message);
    }
  }
  const stmts = [...findAll(doc, "stmtrs"), ...findAll(doc, "ccstmtrs")];
  const invs = findAll(doc, "invstmtrs");
  if (!stmts.length && !invs.length) throw new Strict("no bank, card or investment statement");
  const txs: Transaction[] = [];
  const st = newStatement({ format: "ofx", method: "ofx", status: "ok", transactions: txs });

  const optional = (parent: Tag, name: string) => { // account fields: an empty tag is skipped
    const t = find(parent, name);
    if (!t || head(t) === "empty") return "";
    return need(t);
  };
  const dateOf = (t: Tag | null) => (t ? ofxDate(need(t)) : "");
  // A NaN/Infinity balance (parse_amount gives None) is skipped, as in the backend.
  const balance = (stmt: Tag, name: string, keep: boolean): [string, Decimal] | undefined => {
    const b = find(stmt, name);
    if (!b) return;
    const amt = find(b, "balamt"), asof = find(b, "dtasof");
    const value = amt ? toDecimal(need(amt)) : null;
    const when = asof ? ofxDate(need(asof)) : "";
    if (!keep || !value || !when) return;
    const amount = money(value);
    return amount ? [when, amount] : undefined;
  };
  /** Every statement is checked, not just the first; the first account with an id / a known bank names the file. */
  const account = (id: string, bankId: string) => {
    st.account ||= cleanText(id) || null;
    st.bank ||= bankFromCode(bankId || null);
  };
  const period = (start: string, end: string) => {
    if (start && (st.periodStart === null || start < st.periodStart)) st.periodStart = start;
    if (end && (st.periodEnd === null || end > st.periodEnd)) st.periodEnd = end;
  };
  /** ofxparse.parseTransaction plus the backend's skipping of rows without a finite amount or a date. */
  const transaction = (t: Tag) => {
    const type = find(t, "trntype"), name = find(t, "name"), memo = find(t, "memo"), amt = find(t, "trnamt");
    const posted = find(t, "dtposted"), user = find(t, "dtuser"), id = find(t, "fitid");
    const sic = find(t, "sic"), check = find(t, "checknum");
    const kind = type ? need(type).toLowerCase() : "";
    const payee = name ? need(name) : "";
    const memoHead = memo ? head(memo) : "empty";
    const memoText = typeof memoHead === "object" ? memoHead.text : ""; // an empty memo is fine
    if (!amt) throw new Strict("missing amount");
    const amount = money(toDecimal(need(amt), true));
    if (!posted) throw new Strict("missing date");
    const date = ofxDate(need(posted));
    if (user && head(user) !== "tag") ofxDate(need(user));
    if (!id) throw new Strict("missing FITID");
    const fitid = need(id);
    if (sic) need(sic);
    if (check) need(check);
    if (amount === null || !date) return;
    txs.push(newTransaction({
      date, amount, description: description(payee, memoText),
      fitid: cleanText(fitid) || null, kind: cleanText(kind).toUpperCase() || null,
    }));
  };

  for (const stmt of stmts) {
    account(optional(stmt, "acctid"), optional(stmt, "bankid"));
    optional(stmt, "branchid");
    optional(stmt, "accttype");
    const cur = find(stmt, "curdef");
    if (cur) need(cur);
    const start = dateOf(find(stmt, "dtstart")), end = dateOf(find(stmt, "dtend"));
    const ledger = balance(stmt, "ledgerbal", true);
    balance(stmt, "availbal", false); // read for its errors only
    for (const t of findAll(stmt, "stmttrn")) transaction(t);
    period(start, end);
    if (ledger) st.balances.push(ledger);
  }

  // Investment statements (ofxparse.parseInvstmtrs and parseInvestmentStatement). Nothing is kept from them but
  // the account id, the INVTRANLIST period and bank transactions in INVBANKTRAN: buys, sells, income... have no
  // .amount, so the backend raises on the first one and the file takes the regex reader. Every field ofxparse
  // reads without a guard raises on an empty tag, so a broken one does too.
  for (const inv of invs) {
    const id = find(inv, "acctid"), broker = find(inv, "brokerid");
    if (broker) need(broker);
    account(id ? need(id) : "", "");
    const cur = find(inv, "curdef");
    if (cur) need(cur);
    const list = find(inv, "invtranlist");
    const start = dateOf(list && find(list, "dtstart"));
    const endTag = list && find(list, "dtend");
    const end = endTag && head(endTag) === "empty" ? "" : dateOf(endTag); // an empty DTEND only warns
    for (const kind of ["posmf", "posstock", "posopt", "posother", "posdebt"]) {
      for (const pos of findAll(inv, kind)) {
        const sec = find(pos, "uniqueid"), asof = find(pos, "dtpriceasof");
        if (sec) need(sec);
        if (asof) ofxDate(need(asof));
        for (const n of ["units", "unitprice", "mktval"]) { const t = find(pos, n); if (t) toDecimal(need(t)); }
      }
    }
    if (AGGREGATE_TYPES.some((kind) => find(inv, kind))) throw new Strict("investment transactions");
    for (const bank of findAll(inv, "invbanktran")) for (const t of findAll(bank, "stmttrn")) transaction(t);
    const bal = find(inv, "invbal");
    if (bal) {
      for (const n of ["availcash", "marginbalance", "shortbalance", "buypower"]) { const t = find(bal, n); if (t) toDecimal(need(t)); }
      for (const b of findAll(find(bal, "ballist") ?? NOTHING, "bal")) {
        for (const n of ["name", "desc"]) { const t = find(b, n); if (t) need(t); }
        const v = find(b, "value");
        if (v) toDecimal(need(v));
      }
    }
    period(start, end);
  }
  if (invs.length) {
    for (const info of findAll(find(doc, "seclist") ?? NOTHING, "secinfo")) {
      const uid = find(info, "uniqueid"), name = find(info, "secname");
      if (!uid || !name) continue;
      for (const n of ["ticker", "memo"]) { const t = find(info, n); if (t) need(t); }
      need(uid);
      need(name);
    }
  }
  const fi = find(doc, "fi");
  if (fi) for (const n of ["org", "fid"]) { const t = find(fi, n); if (t) need(t); }
  return st;
}

function viaRegex(text: string): ParsedStatement {
  const txs: Transaction[] = [];
  const st = newStatement({ format: "ofx", method: "ofx-regex", status: "ok", transactions: txs });
  for (const [, b] of text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/giu)) {
    const date = parseDate(tag(b!, "DTPOSTED") || tag(b!, "DTUSER") || ""), amount = parseAmount(tag(b!, "TRNAMT"));
    if (date === null || amount === null) continue;
    txs.push(newTransaction({
      date, amount, description: description(tag(b!, "NAME") || tag(b!, "PAYEE"), tag(b!, "MEMO")),
      fitid: tag(b!, "FITID") || null, kind: (tag(b!, "TRNTYPE") ?? "").toUpperCase() || null,
    }));
  }
  st.periodStart = parseDate(tag(text, "DTSTART") || "");
  st.periodEnd = parseDate(tag(text, "DTEND") || "");
  st.account = tag(text, "ACCTID") || null;
  st.bank = bankFromCode(tag(text, "BANKID")) || tag(text, "ORG") || null;
  const m = /<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|$)/iu.exec(text);
  if (m) {
    const bal = parseAmount(tag(m[1]!, "BALAMT")), when = parseDate(tag(m[1]!, "DTASOF") || "");
    if (bal !== null && when !== null) st.balances.push([when, bal]);
  }
  return st;
}

function fixUp(st: ParsedStatement, text: string): ParsedStatement {
  const txs = st.transactions;
  // Some banks write every TRNAMT positive and rely on TRNTYPE for direction.
  if (txs.length && !txs.some((t) => t.amount.isNegative() && !t.amount.isZero()) && txs.some((t) => DEBIT_TYPES.has(t.kind ?? ""))) {
    for (const t of txs) if (DEBIT_TYPES.has(t.kind ?? "")) t.amount = t.amount.neg();
    st.warnings.push("Valores do OFX sem sinal; saídas identificadas pelo tipo de lançamento.");
  }
  const counts = new Map<string, number>();
  for (const t of txs) if (t.fitid) counts.set(t.fitid, (counts.get(t.fitid) ?? 0) + 1);
  if ([...counts.values()].some((n) => n > 1)) {
    // Repeated FITIDs can't identify a transaction; compare by content instead.
    for (const t of txs) t.fitid = null;
    st.warnings.push("Identificadores repetidos no OFX; duplicidades conferidas por data, valor e descrição.");
  }
  if (!st.bank) st.bank = bankFromCode(tag(text, "BANKID")) || tag(text, "ORG") || null;
  return finalize(st);
}

export function parseOfx(data: Uint8Array): ParsedStatement {
  const text = body(decodeOfx(data));
  const upper = text.toUpperCase();
  if (!upper.includes("STMTTRN") && !upper.includes("STMTRS")) {
    return unreadable("ofx", "Arquivo OFX sem extrato de conta reconhecível.");
  }
  let st: ParsedStatement;
  try {
    st = viaSoup(text);
    if (st.transactions.length < (text.match(/<STMTTRN>/giu) ?? []).length) throw new Strict("ofxparse dropped transactions");
  } catch { // parsing untrusted files must never throw
    st = viaRegex(text);
  }
  return fixUp(st, text);
}
