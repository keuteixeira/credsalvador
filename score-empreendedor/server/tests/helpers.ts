// Shared by the API tests: a server on a temp directory, basic-auth headers, and OFX / multipart builders.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { buildServer, loadConfig, type Deps, type ServerConfig } from "../src/server.ts";

export const basic = (user: string, password: string) => ({ authorization: "Basic " + Buffer.from(`${user}:${password}`).toString("base64") });
export const applicant = basic("salvador", "segredo");
export const admin = basic("admin", "chefe");

export interface Env {
  dir: string;
  app: FastifyInstance;
  config: ServerConfig;
}

/** A server over a fresh data directory (database, uploads) and a one-file frontend build. */
export async function makeServer(overrides: Partial<ServerConfig> = {}, deps: Deps = { llm: async () => null }): Promise<Env> {
  const dir = mkdtempSync(join(tmpdir(), "salvador-"));
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist", "index.html"), "<h1>formulario</h1>");
  const config: ServerConfig = {
    ...loadConfig({ APP_PASSWORD: "segredo", ADMIN_PASSWORD: "chefe", DB_PATH: join(dir, "data", "test.db"), FRONTEND_DIST: join(dir, "dist") }),
    ...overrides,
  };
  mkdirSync(join(dir, "data"), { recursive: true });
  return { dir, config, app: await buildServer(config, {}, deps) };
}

export function ofx(lines: [string, string, string][], start = "20260901", end = "20261130", balance = "1500.00"): Buffer {
  const rows = lines.map(([d, a, memo], fid) =>
    `<STMTTRN><TRNTYPE>${Number(a) > 0 ? "CREDIT" : "DEBIT"}<DTPOSTED>${d}120000[-3:BRT]<TRNAMT>${a}<FITID>${fid}<MEMO>${memo}</STMTTRN>\n`).join("");
  return Buffer.from(
    "OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\nENCODING:USASCII\nCHARSET:1252\nCOMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n" +
    "<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL<BANKACCTFROM><BANKID>0260<ACCTID>123456<ACCTTYPE>CHECKING</BANKACCTFROM>" +
    `<BANKTRANLIST><DTSTART>${start}<DTEND>${end}\n${rows}</BANKTRANLIST>` +
    `<LEDGERBAL><BALAMT>${balance}<DTASOF>${end}</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>\n`, "latin1");
}

export function monthLines(y: number, m: number, personal: number): [string, string, string][] {
  const mm = String(m).padStart(2, "0");
  const out: [string, string, string][] = [];
  for (let d = 1; d <= 28; d++) out.push([`${y}${mm}${String(d).padStart(2, "0")}`, "150.00", `PIX RECEBIDO CLIENTE ${d}`]);
  out.push([`${y}${mm}10`, "-900.00", "ATACADAO SA"], [`${y}${mm}20`, "-75.90", "PAGAMENTO DAS SIMPLES NACIONAL"],
    [`${y}${mm}28`, "-1500.00", "PIX ENVIADO MARIA DAS GRACAS SOUZA"]);
  for (let i = 0; i < personal; i++) out.push([`${y}${mm}15`, "-60.00", "SALAO BELEZA DIVA"]);
  return out;
}

export type Part = { name: string; value: string | Buffer; filename?: string };

/** A multipart/form-data body, like the browser's FormData. */
export function multipart(parts: Part[]): { payload: Buffer; headers: { "content-type": string } } {
  const boundary = "----test" + Math.random().toString(16).slice(2);
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const file = p.filename !== undefined ? `; filename="${p.filename}"` : "";
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"${file}\r\n\r\n`), Buffer.from(p.value), Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

/** POST /api/uploads as the applicant. */
export function upload(app: FastifyInstance, draft: string, name: string, data: Buffer | string, field = "bank_statement_files", form: Record<string, string> = {}) {
  const { payload, headers } = multipart([{ name: "draft_id", value: draft }, { name: "field_id", value: field },
    ...Object.entries(form).map(([k, v]) => ({ name: k, value: v })), { name: "file", value: data, filename: name }]);
  return app.inject({ method: "POST", url: "/api/uploads", payload, headers: { ...headers, ...applicant } });
}
