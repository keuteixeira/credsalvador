// Bank statement ingestion (port of backend/statements/__init__.py).
//
// parseStatement picks a parser from the extension, double-checks by sniffing the bytes (banks
// mislabel files), and always returns a ParsedStatement: bad input becomes status "unreadable"
// with a Portuguese message instead of an exception.

import { posix } from "node:path";
import { unreadable, type LLMClient, type ParsedStatement } from "./model.ts";
import { parseOfx } from "./ofx.ts";
import { parseOpenFinance } from "./openfinance.ts";
import { parsePdf } from "./pdf.ts";
import { parseQif } from "./qif.ts";
import { decodeText, parseTextTable, parseWorkbook } from "./tabular.ts";

export type { LLMClient, ParsedStatement, Transaction } from "./model.ts";

export const SUPPORTED_EXTENSIONS = new Set([".ofx", ".csv", ".txt", ".xlsx", ".xls", ".ods", ".qif", ".json", ".pdf"]);

const FORMAT_BY_EXT: Record<string, string> = { ".ofx": "ofx", ".csv": "csv", ".txt": "csv", ".xlsx": "xlsx", ".xls": "xls",
  ".ods": "ods", ".qif": "qif", ".json": "openfinance", ".pdf": "pdf" };

const startsWith = (data: Uint8Array, magic: number[]) => magic.every((b, i) => data[i] === b);
const latin1 = (data: Uint8Array) => Buffer.from(data).toString("latin1");

function sniff(data: Uint8Array, ext: string): string | null {
  const head = data.subarray(0, 1024);
  let start = 0;
  while (start < head.length && [0xef, 0xbb, 0xbf, 0x0d, 0x0a, 0x09, 0x20].includes(head[start]!)) start++;
  const text = latin1(head);
  if (text.includes("%PDF")) return "pdf";
  if (startsWith(head.subarray(start), [0x50, 0x4b, 0x03, 0x04])) {
    return latin1(data.subarray(0, 200)).includes("opendocument.spreadsheet") || ext === ".ods" ? "ods" : "xlsx";
  }
  if (startsWith(head.subarray(start), [0xd0, 0xcf, 0x11, 0xe0])) return "xls";
  const upper = latin1(data.subarray(0, 4096)).toUpperCase();
  if (upper.includes("OFXHEADER") || upper.includes("<OFX>")) return "ofx";
  if (decodeText(data.subarray(0, 200)).trimStart().toUpperCase().startsWith("!TYPE")) return "qif";
  if ((text[start] === "{" || text[start] === "[") && [".json", ".txt", ""].includes(ext)) return "openfinance";
  return FORMAT_BY_EXT[ext] ?? null;
}

/**
 * `passwords` are the candidates for an encrypted PDF (Python's `passwords=`): what the applicant typed,
 * usually CPF/CNPJ digits. Each is tried as given, digits only, and as its first 4, 5 and 6 digits.
 */
export async function parseStatement(data: Uint8Array, filename: string, opts: { passwords?: readonly string[]; llm?: LLMClient } = {}): Promise<ParsedStatement> {
  const ext = posix.extname(filename || "").toLowerCase();
  const fallbackFmt = FORMAT_BY_EXT[ext] ?? (ext.replace(/^\./, "") || "desconhecido");
  if (!data.length) return unreadable(fallbackFmt, "Arquivo vazio.");
  try {
    const fmt = sniff(data, ext);
    if (fmt === null) return unreadable(fallbackFmt, "Formato de arquivo não suportado. Envie PDF, OFX, CSV ou planilha.");
    if (fmt === "pdf") return await parsePdf(data, opts.passwords, opts.llm);
    if (fmt === "ofx") return parseOfx(data);
    if (fmt === "qif") return parseQif(data);
    if (fmt === "openfinance") return parseOpenFinance(data);
    if (fmt === "xlsx" || fmt === "xls" || fmt === "ods") return await parseWorkbook(data, "." + fmt, opts.llm);
    if (data.subarray(0, 4096).includes(0)) {
      return unreadable(fallbackFmt, "O arquivo não parece ser texto nem um formato de extrato conhecido.");
    }
    return await parseTextTable(data, opts.llm);
  } catch { // parsing untrusted files must never throw
    return unreadable(fallbackFmt, "Não foi possível ler o arquivo. Verifique se é o extrato exportado pelo banco.");
  }
}
