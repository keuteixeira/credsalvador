// Where applicants' attachments (statements, sales evidence) are kept (port of backend/storage.py).
//
// `FileStore` is the seam: the laptop demo uses `LocalFileStore` under data/uploads/ (git-ignored),
// and a hosted version can swap in an object store (R2/S3) with the same three methods. The store
// only deals in opaque keys; the `uploads` table (db/models.ts) holds who uploaded what.
//
// The original file name is never used on disk: the key is `<draft_id>/<random hex><ext>`, with the
// extension taken from an allow-list. A name like "../../x.ofx" can't escape the folder.

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep, posix } from "node:path";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

// Statements (SUPPORTED_EXTENSIONS in statements/index.ts) plus photos/prints of sales evidence.
export const ALLOWED_EXTENSIONS = new Set([
  ".ofx", ".csv", ".txt", ".xlsx", ".xls", ".ods", ".qif", ".json", ".pdf",
  ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif",
]);

// Python's re.match with `$` also accepts one trailing "\n"; kept so both servers take the same ids.
const DRAFT_ID = /^[A-Za-z0-9-]{8,64}\n?$/;

/** The file can't be stored; the message is shown to the applicant (Portuguese). */
export class UploadRejected extends Error {}

export const extensionOf = (filename: string): string => posix.extname(filename || "").toLowerCase();

/** Returns the file's extension, or throws UploadRejected. */
export function checkUpload(filename: string, size: number): string {
  const ext = extensionOf(filename);
  if (!ALLOWED_EXTENSIONS.has(ext)) throw new UploadRejected("Este tipo de arquivo não é aceito.");
  if (size === 0) throw new UploadRejected("O arquivo está vazio.");
  if (size > MAX_UPLOAD_BYTES) throw new UploadRejected("O arquivo passa de 15 MB.");
  return ext;
}

export function checkDraftId(draftId: string): string {
  if (!DRAFT_ID.test(draftId || "")) throw new UploadRejected("Identificador de rascunho inválido.");
  return draftId;
}

export const sha256 = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

export interface FileStore {
  put(draftId: string, ext: string, data: Uint8Array): Promise<string>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

export class LocalFileStore implements FileStore {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error(`key outside the store: '${key}'`);
    return path;
  }

  async put(draftId: string, ext: string, data: Uint8Array): Promise<string> {
    const key = `${checkDraftId(draftId)}/${randomBytes(16).toString("hex")}${ext}`;
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
    return key;
  }

  get(key: string): Promise<Buffer> {
    return readFile(this.path(key));
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}
