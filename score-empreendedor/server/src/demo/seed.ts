// Seeds the laptop demo with three fictional requests and copies sample statements to try in the form
// (port of backend/demo/seed.py). Everything is synthetic: the statements are golden/fixtures/ (committed, so
// no PDF generator is needed), the answers are answers.json, the CNPJs are cnpj_fixtures.json.
//
//   node src/demo/seed.ts            # uses data/score_empreendedor.db (or DB_PATH)
//   node src/demo/seed.ts --reset    # removes earlier demo requests first
//
// Each request shows a different statement format and situation:
//   - Maria (marmitas): three monthly OFX files, organised finances.
//   - Joana (costura): one Open Finance JSON, many personal expenses paid from the PJ account.
//   - Carla (acarajé): no PJ account, her personal account's statement as a password-protected PDF
//     (unlocked with CNPJ digits), irregular sales, prices set by the market.
// It goes through the same API as the form (upload, submit, analysis), so the analysis runs with the local
// model when Ollama is up and rules-only otherwise. The statements cover Sep-Nov 2026, so "today" is pinned
// to 2026-12-02 (like golden/; DEMO_TODAY overrides it): the coverage and the Instagram fixtures' post dates stay as designed.

import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getConnection, initSchema } from "../db/database.ts";
import * as models from "../db/models.ts";
import { buildServer, loadConfig } from "../server.ts";
import { LocalFileStore } from "../storage.ts";

const FIXTURES = resolve(import.meta.dirname, "../../../golden/fixtures");
// DEMO_TODAY (YYYY-MM-DD) moves the pinned day, e.g. once new fixtures cover later months.
const today = process.env.DEMO_TODAY || "2026-12-02";
const NOW = new Date(`${today}T12:00:00Z`);
if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || NOW.toISOString().slice(0, 10) !== today) {
  throw new Error(`DEMO_TODAY must be a real date as YYYY-MM-DD, got "${today}"`);
}
const PASSWORD = "demo"; // only this process talks to the in-process server

type Answers = Record<string, any>;
const answers: Record<string, Answers> = JSON.parse(readFileSync(join(import.meta.dirname, "answers.json"), "utf8"));
const PEOPLE: { scenario: string; files: [string, string][] }[] = [
  { scenario: "organizada", files: ["setembro", "outubro", "novembro"].map((m) => [`extrato-${m}.ofx`, `seed-organizada-extrato-${m}.ofx`]) },
  { scenario: "mistura", files: [["extrato-openfinance.json", "seed-mistura-extrato-openfinance.json"]] },
  { scenario: "irregular", files: [["extrato-3-meses.pdf", "seed-irregular-extrato-3-meses.pdf"]] }, // opened with the CNPJ's digits
];
const SAMPLES = ["maria-nubank.csv", "maria-banco-tradicional.csv", "maria-extrato.ofx", "maria-extrato-senha-48192.pdf", "maria-openfinance.json"];

const config = { ...loadConfig({ ...process.env, APP_PASSWORD: PASSWORD, ADMIN_PASSWORD: PASSWORD }) };
// Whatever APP_USERNAME the shell has, the in-process server expects it.
const headers = { authorization: "Basic " + Buffer.from(`${config.appUsername}:${PASSWORD}`).toString("base64") };
process.env.CNPJ_OFFLINE ??= "1";
const reset = process.argv.includes("--reset");

mkdirSync(dirname(config.dbPath), { recursive: true });
const db = getConnection(config.dbPath);
initSchema(db);
if (reset) {
  const store = new LocalFileStore(config.uploadsDir);
  const demoCpfs = new Set(Object.values(answers).map((a) => a.cpf));
  for (const row of models.listSubmissions(db)) {
    if (!demoCpfs.has(JSON.parse(row.answers_json as string).cpf)) continue;
    for (const up of models.requestUploads(db, row.id as string)) await store.delete(up.storage_key as string);
    for (const table of ["uploads", "analyses", "factor_overrides", "transaction_overrides"]) db.prepare(`DELETE FROM ${table} WHERE request_id = ?`).run(row.id);
    db.prepare("DELETE FROM requests WHERE id = ?").run(row.id);
  }
}

const app = await buildServer(config, { logger: false }, { now: () => NOW });
for (const { scenario, files } of PEOPLE) {
  const a = answers[scenario]!;
  const draft = `draft-demo-${scenario}-${Date.now()}`;
  for (const [name, fixture] of files) {
    const boundary = "----seed" + Math.random().toString(16).slice(2);
    const field = (k: string, v: string) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`;
    const payload = Buffer.concat([
      Buffer.from(field("draft_id", draft) + field("field_id", "bank_statement_files") + field("cnpj", a.cnpj!) + field("cpf", a.cpf!) +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n\r\n`),
      readFileSync(join(FIXTURES, fixture)), Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const res = await app.inject({ method: "POST", url: "/api/uploads", payload, headers: { ...headers, "content-type": `multipart/form-data; boundary=${boundary}` } });
    if (res.statusCode !== 200) throw new Error(`${name}: ${res.statusCode} ${res.body}`);
    console.log(`  ${a.full_name}: ${name} → ${res.json().statement?.status}`);
  }
  console.log(`Analisando ${a.full_name}…`);
  const sent = await app.inject({ method: "POST", url: "/api/submissions", payload: { answers: a, draft_id: draft }, headers });
  if (sent.statusCode !== 200) throw new Error(`submission: ${sent.statusCode} ${sent.body}`);
  await app.analysesIdle();
  const analysis = models.getAnalysis(db, sent.json().id) as Record<string, any>;
  console.log(`  ${analysis.status}: nota ${analysis.result?.score?.overall_0_100} (modelo: ${analysis.llm_model || "sem LLM"})`);
}
await app.close();
db.close();

// Files to upload by hand in the form, in other formats, for Maria's CNPJ.
const samplesDir = join(dirname(config.dbPath), "demo-arquivos");
mkdirSync(samplesDir, { recursive: true });
for (const name of SAMPLES) copyFileSync(join(FIXTURES, name), join(samplesDir, name));
console.log(`\nArquivos de exemplo para anexar no formulário: ${samplesDir}`);
console.log("CNPJs fictícios: 48.192.736/0001-35 (Maria), 51.937.482/0001-41, 53.728.194/0001-02, 47.281.635/0001-78 (INAPTA)");
