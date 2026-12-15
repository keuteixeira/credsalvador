import { createContext, useContext } from "react";

// The id of the form being filled: files are uploaded under it before the
// request exists, and the submission links them (backend `uploads.draft_id`).
// Only this browser knows it, which is what lets it remove its own files.
export const DraftContext = createContext(null);
export const useDraftId = () => useContext(DraftContext);

export function newDraftId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
