// The Node database layer: date format and model rules. (Databases made by the old Python backend were checked
// to open and read back in Node, and the schema to match, before the backend was removed.)

import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getConnection, initSchema } from "../src/db/database.ts";
import * as models from "../src/db/models.ts";

describe("a database made by the Python backend", () => {
  // fixtures/python-made.sqlite: fictional rows written by the Python backend at projectsbyif/cda_5@5b3204e (server/tests/python-db.py there).
  it("opens in Node and reads back a submission, an upload and an analysis", () => {
    const path = join(mkdtempSync(join(tmpdir(), "db-")), "score_empreendedor.db");
    copyFileSync(join(import.meta.dirname, "fixtures", "python-made.sqlite"), path);
    const db = getConnection(path);
    initSchema(db); // the Python schema is already there: nothing to create or alter
    expect(models.listSubmissions(db).map((s) => s.id).sort()).toEqual(["r-1", "r-2"]);
    const r1 = models.getSubmission(db, "r-1")!;
    expect(r1).toMatchObject({ draft_id: "draft-aaaa-1111", outcome_12mo_status: "paid" });
    expect(JSON.parse(r1.answers_json as string)).toMatchObject({ full_name: "Maria da Silva", cnpj: "11.222.333/0001-81" });
    const u1 = models.getUpload(db, "u-1")!;
    expect(u1).toMatchObject({ filename: "setembro.ofx", size: 10, request_id: "r-1" });
    expect((u1.parse as { transactions: { description: string }[] }).transactions[0]!.description).toBe("PIX Ç");
    expect(models.getAnalysis(db, "r-1")).toMatchObject({ status: "done", config_version: "v1", result: { score: { overall_0_100: 71.5 }, flags: ["x"] } });
    db.close();
  });
});

describe("isoNow", () => {
  it("writes dates the way Python's datetime.isoformat does", () => {
    expect(models.isoNow(new Date("2026-12-02T10:11:12.345Z"))).toBe("2026-12-02T10:11:12.345000+00:00");
    expect(models.isoNow(new Date("2026-12-02T10:11:12.000Z"))).toBe("2026-12-02T10:11:12+00:00");
    expect(models.isoNow()).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{6})?\+00:00$/);
  });
});

describe("models", () => {
  it("refuses an outcome window that isn't 12mo or 24mo", () => {
    const db = getConnection(":memory:");
    initSchema(db);
    expect(() => models.recordOutcome(db, "r", "36mo; DROP TABLE requests", "x")).toThrow(/window must be one of/);
    expect(() => models.recordOutcome(db, "r", "toString", "x")).toThrow(/window must be one of/);
  });

  it("the analysis survives a restart: start again keeps the row and resets it", () => {
    const db = getConnection(":memory:");
    initSchema(db);
    models.createSubmission(db, "r", "{}");
    models.startAnalysis(db, "r");
    models.finishAnalysis(db, "r", { result: null, configVersion: "v", llmModel: null, error: "Boom: x" });
    expect(models.getAnalysis(db, "r")).toMatchObject({ status: "error", error: "Boom: x", result: null });
    models.startAnalysis(db, "r");
    expect(models.getAnalysis(db, "r")).toMatchObject({ status: "running", error: null, finished_at: null });
  });

  it("enforces the foreign keys, like the Python connection", () => {
    const db = getConnection(":memory:");
    initSchema(db);
    expect(() => models.addFactorOverride(db, "nobody", "f", 1, "x")).toThrow(/FOREIGN KEY/);
  });
});
