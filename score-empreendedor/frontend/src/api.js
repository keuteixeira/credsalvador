import { visibleAnswers } from "./scoring/fields.js";

// Absolute URL built from the origin, which never carries credentials. Opening the app as
// https://user:pass@host/ makes the page's base URL include them, and Chrome then refuses
// fetch() on relative URLs ("Request cannot be constructed from a URL that includes credentials").
const BASE = `${window.location.origin}/api`;

async function json(res) {
  if (res.ok) return res.json();
  let detail = null;
  try {
    detail = (await res.json()).detail;
  } catch {
    // not JSON
  }
  const err = new Error(typeof detail === "string" ? detail : `HTTP ${res.status}`);
  err.status = res.status;
  throw err;
}

/**
 * Sends a finished request: the answers the applicant can currently see, and
 * the draft id that ties the files uploaded while filling it. The backend then
 * analyses it in the background (CNPJ, statement, score) for the analyst.
 */
export async function submitRequest({ answers, draftId }) {
  const res = await fetch(`${BASE}/submissions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers: visibleAnswers(answers), draft_id: draftId }),
  });
  if (!res.ok) throw new Error(`submit failed: ${res.status}`);
  return res.json();
}

// ---- applicant ------------------------------------------------------------

/** Public Receita data for a CNPJ. Rejects with err.status 404 (not found) or 503 (lookup down). */
export async function lookupCnpj(cnpj) {
  const digits = String(cnpj).replace(/\D/g, "");
  return json(await fetch(`${BASE}/cnpj/${digits}`));
}

/** What the business is registered to do, in plain words ({ resumo, fonte: "llm" | "cnae" }). */
export async function describeCnpj(cnpj) {
  const digits = String(cnpj).replace(/\D/g, "");
  return json(await fetch(`${BASE}/cnpj/${digits}/descricao`));
}

/** Public data of an Instagram profile ({ followers, posts_last_28_days, private, … }); 404 / 503. */
export async function lookupInstagram(handle) {
  return json(await fetch(`${BASE}/social/instagram/${encodeURIComponent(handle)}`));
}

/**
 * Uploads one file of the draft. For statements the reply says what was read
 * (`statement.status`: ok | needs_password | empty). `hints` (CNPJ, CPF) let
 * the backend try the usual PDF passwords.
 */
export async function uploadFile({ draftId, fieldId, file, hints = {} }) {
  const form = new FormData();
  form.append("file", file);
  form.append("draft_id", draftId);
  form.append("field_id", fieldId);
  if (hints.cnpj) form.append("cnpj", hints.cnpj);
  if (hints.cpf) form.append("cpf", hints.cpf);
  return json(await fetch(`${BASE}/uploads`, { method: "POST", body: form }));
}

export async function unlockUpload({ draftId, uploadId, password }) {
  return json(
    await fetch(`${BASE}/uploads/${uploadId}/password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draft_id: draftId, password }),
    }),
  );
}

export async function deleteUpload({ draftId, uploadId }) {
  return json(await fetch(`${BASE}/uploads/${uploadId}?draft_id=${encodeURIComponent(draftId)}`, { method: "DELETE" }));
}

export async function statementCoverage(draftId) {
  return json(await fetch(`${BASE}/uploads/coverage?draft_id=${encodeURIComponent(draftId)}`));
}

// ---- analyst --------------------------------------------------------------

export const listRequests = async () => json(await fetch(`${BASE}/requests`));
export const getRequest = async (id) => json(await fetch(`${BASE}/requests/${id}`));
export const llmStatus = async () => json(await fetch(`${BASE}/llm/status`));
export const reanalyse = async (id) => json(await fetch(`${BASE}/requests/${id}/reanalyse`, { method: "POST" }));

export async function overrideFactor(id, { factor, score, reason }) {
  return json(
    await fetch(`${BASE}/requests/${id}/overrides`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ factor, score, reason }),
    }),
  );
}

export async function retagTransaction(id, txId, category) {
  return json(
    await fetch(`${BASE}/requests/${id}/transactions/${txId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category }),
    }),
  );
}

export const fileUrl = (uploadId) => `${BASE}/uploads/${uploadId}/file`;
