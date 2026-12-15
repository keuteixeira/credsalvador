// The applicant's uploads and the analyst's download (the routes of backend/api/main.py under
// /uploads). Multipart is read by hand because the Python API's 422 for a bad form has its own shape.

import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { STATEMENT_FIELD, parseToJson, statementCoverage, statementFiles } from "../analysis/stored.ts";
import { summariseFlows } from "../analysis/flows.ts";
import type { Db } from "../db/database.ts";
import type { Row } from "../db/models.ts";
import * as models from "../db/models.ts";
import { SUPPORTED_EXTENSIONS, parseStatement } from "../statements/index.ts";
import { expectedMonths, mergeStatements } from "../statements/merge.ts";
import { transactionToDict } from "../statements/model.ts";
import { digits } from "../cnpj.ts";
import * as storage from "../storage.ts";
import { HttpError, ValidationFailed, pyString, type Detail } from "./compat.ts";
import { localDate, withDb, type ApiContext } from "./context.ts";

/** What the form shows of a stored file: no transactions or balances. */
function publicUpload(upload: Row) {
  const parse = upload.parse as Record<string, unknown> | null;
  const { transactions: _t, balances: _b, ...statement } = parse ?? {};
  return { id: upload.id, filename: upload.filename, size: upload.size, statement: parse ? statement : null };
}

const missing = (name: string): Detail => ({ type: "missing", loc: ["body", name], msg: "Field required", input: null });

interface Form {
  fields: Record<string, string>;
  file?: { filename: string; data: Buffer };
  /** A part called `file` that carries no filename (so no file): the Python API rejects it. */
  fileAsText?: string;
}

async function readForm(request: FastifyRequest): Promise<Form> {
  const form: Form = { fields: {} };
  if (request.isMultipart()) {
    try {
      for await (const part of request.parts()) {
        if (part.type === "field") {
          const value = String(part.value);
          if (part.fieldname === "file") form.fileAsText = value;
          else if (value !== "") form.fields[part.fieldname] = value; // Python API: an empty form value is no value
          continue;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of part.file) chunks.push(chunk as Buffer); // stops at the size limit, with `truncated` set
        const data = Buffer.concat(chunks);
        if (part.fieldname !== "file") continue;
        form.file = { filename: part.filename, data };
      }
    } catch (error) {
      request.log.warn(error);
      const boundary = /boundary=/i.test(request.headers["content-type"] ?? "");
      throw new HttpError(400, boundary ? "Invalid multipart data." : "Missing boundary in multipart.");
    }
  } else if (typeof request.body === "string" && /^application\/x-www-form-urlencoded/i.test(request.headers["content-type"] ?? "")) {
    for (const [name, value] of new URLSearchParams(request.body)) if (value !== "") form.fields[name] = value;
  }
  return form;
}

const basename = (name: string) => name.slice(name.lastIndexOf("/") + 1);
/** python-multipart keeps only the last part of a Windows path ("C:\\fakepath\\x.ofx"), as old browsers sent it. */
const windowsBasename = (name: string) => (/^.:\\|^\\\\/.test(name) ? name.slice(name.lastIndexOf("\\") + 1) : name);
const head = (text: string, n: number) => Array.from(text).slice(0, n).join("");

const PasswordIn = z.object({
  draft_id: z.string(),
  password: pyString({ min: 1, max: 64 }),
});
const DraftQuery = z.object({ draft_id: z.string() });

/** api/main.py's password_candidates: banks often protect statement PDFs with digits of the CNPJ or CPF,
 * so try those first (the PDF parser then also tries each one's digit prefixes). */
export function uploadPasswords(cnpj: string, cpf: string, typed: string): string[] {
  const out = typed ? [typed] : [];
  for (const doc of [digits(cnpj), digits(cpf)]) {
    if (doc) out.push(doc, doc.slice(0, 4), doc.slice(0, 5), doc.slice(0, 6), doc.slice(0, 8), doc.slice(-4), doc.slice(-6));
  }
  return [...new Set(out.filter(Boolean))];
}

export const uploadRoutes: FastifyPluginAsync<ApiContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post("/uploads", async (request) => {
    const form = await readForm(request);
    const errors: Detail[] = [];
    if (form.file === undefined) {
      errors.push(form.fileAsText === undefined ? missing("file")
        : { type: "value_error", loc: ["body", "file"], msg: "Value error, Expected UploadFile, received: <class 'str'>", input: form.fileAsText, ctx: { error: {} } });
    }
    for (const name of ["draft_id", "field_id"]) if (form.fields[name] === undefined) errors.push(missing(name));
    if (errors.length) throw new ValidationFailed(errors);

    const { draft_id: draftId, field_id: fieldId } = form.fields as Record<string, string>;
    const data = form.file!.data;
    const filename = head(basename(windowsBasename(form.file!.filename) || "arquivo"), 200);
    let ext: string;
    try {
      storage.checkDraftId(draftId);
      ext = storage.checkUpload(filename, data.length);
    } catch (error) {
      if (error instanceof storage.UploadRejected) throw new HttpError(400, error.message);
      throw error;
    }

    let parse: ReturnType<typeof parseToJson> | null = null;
    if (fieldId === STATEMENT_FIELD) {
      if (!SUPPORTED_EXTENSIONS.has(ext)) throw new HttpError(400, "Este formato de extrato não é aceito.");
      const { cnpj = "", cpf = "", password = "" } = form.fields as Record<string, string | undefined>;
      parse = parseToJson(await parseStatement(data, filename,
        { passwords: uploadPasswords(cnpj, cpf, password), llm: (await ctx.llm()) ?? undefined }));
      if (parse.status === "unreadable") {
        // Keep nothing we can't read; the message tells the applicant what to try.
        throw new HttpError(422, parse.warnings.join(" ") || "Não conseguimos ler o arquivo.");
      }
    }

    const key = await ctx.fileStore().put(draftId, ext, data);
    const uploadId = ctx.newId();
    return withDb(ctx, (db) => {
      models.createUpload(db, { id: uploadId, draftId, fieldId: head(fieldId, 80), filename, storageKey: key, ext,
        size: data.length, sha256: storage.sha256(data), parse });
      return publicUpload(models.getUpload(db, uploadId)!);
    });
  });

  /** Only files of this (unsent) draft: the draft id is the applicant's proof of ownership. */
  const draftUpload = (db: Db, uploadId: string, draftId: string): Row => {
    const upload = models.getUpload(db, uploadId);
    if (!upload || upload.draft_id !== draftId || upload.request_id !== null) throw new HttpError(404, "Arquivo não encontrado.");
    return upload;
  };

  r.post("/uploads/:upload_id/password", { schema: { body: PasswordIn } }, async (request) => {
    const { upload_id } = request.params as { upload_id: string };
    const upload = withDb(ctx, (db) => draftUpload(db, upload_id, request.body.draft_id));
    const data = await ctx.fileStore().get(upload.storage_key as string);
    // The password is used once, here, and not stored: the statement is kept as read.
    const parse = parseToJson(await parseStatement(data, upload.filename as string,
      { passwords: [request.body.password], llm: (await ctx.llm()) ?? undefined }));
    return withDb(ctx, (db) => {
      models.setUploadParse(db, upload_id, parse);
      return publicUpload(models.getUpload(db, upload_id)!);
    });
  });

  r.delete("/uploads/:upload_id", { schema: { querystring: DraftQuery } }, async (request) => {
    const { upload_id } = request.params as { upload_id: string };
    const upload = withDb(ctx, (db) => draftUpload(db, upload_id, request.query.draft_id));
    await ctx.fileStore().delete(upload.storage_key as string);
    withDb(ctx, (db) => models.deleteUpload(db, upload_id));
    return { status: "ok" };
  });

  // Which of the expected months the draft's statement files cover (the form's chips), and the
  // money in and out by month and week across all its files (the form's summary chart).
  r.get("/uploads/coverage", { schema: { querystring: DraftQuery } }, async (request) => {
    const uploads = withDb(ctx, (db) => models.draftUploads(db, request.query.draft_id, STATEMENT_FIELD));
    const { parsed } = statementFiles(uploads);
    const now = localDate(ctx.now());
    const months = expectedMonths(now, 3);
    const merged = parsed.length ? mergeStatements(parsed).map(transactionToDict) : [];
    const flows = summariseFlows(merged, now);
    return { months: statementCoverage(parsed, months), files: uploads.map(publicUpload), flows };
  });

  // The analyst's download (admin only: see server.ts).
  r.get("/uploads/:upload_id/file", async (request, reply) => {
    const { upload_id } = request.params as { upload_id: string };
    const upload = withDb(ctx, (db) => models.getUpload(db, upload_id));
    if (!upload) throw new HttpError(404, "Arquivo não encontrado.");
    let data: Buffer;
    try {
      data = await ctx.fileStore().get(upload.storage_key as string);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HttpError(404, "Arquivo não encontrado no armazenamento.");
      throw error;
    }
    const safe = Array.from(upload.filename as string, (c) => (/[\p{L}\p{N}]|[._\- ]/u.test(c) ? c : "_")).join("");
    // Starlette sends the header as Latin-1 bytes, which is what Node does for such a name; beyond
    // U+00FF Starlette fails with a 500 and Node would throw, so those names go as an ASCII fallback
    // plus the RFC 5987 UTF-8 form.
    const disposition = /^[\u0000-\u00ff]*$/.test(safe) ? `attachment; filename="${safe}"`
      : `attachment; filename="${safe.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
    return reply.type("application/octet-stream").header("content-disposition", disposition).send(data);
  });
};
