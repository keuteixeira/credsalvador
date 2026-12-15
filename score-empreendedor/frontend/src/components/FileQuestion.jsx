import { useState } from "react";
import { deleteUpload, uploadFile } from "../api.js";
import { useDraftId } from "../state/draft.js";
import { Help, labelClass } from "./QuestionLabel.jsx";
import { IconAlert, IconClose, IconFile, IconPaperclip, IconUpload } from "./Icons.jsx";

// Attachment picker (sales evidence under each channel, C3). Files are
// uploaded right away under the draft id; the answer is the list of
// { id, filename } the backend stored. `multiple`: more than one file;
// `validateName`: a check on the picked file's name before uploading.
// variant "compact": a text-style "Anexar evidência" link under a follow-up.
export default function FileQuestion({ field, value, onChange }) {
  const draftId = useDraftId();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(0);
  const files = Array.isArray(value) ? value : [];
  const helpId = `${field.id}-help`;
  const compact = field.variant === "compact";

  async function pick(e) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (picked.length === 0) return;
    setError(null);
    for (const file of field.multiple ? picked : picked.slice(0, 1)) {
      const problem = field.validateName ? field.validateName(file.name) : null;
      if (problem) {
        setError(problem);
        continue;
      }
      setBusy((n) => n + 1);
      // Placeholder while uploading: it fails validation (uploadsDone), so nobody sends mid-upload.
      const temp = { id: `enviando-${Math.random().toString(36).slice(2)}`, filename: file.name, uploading: true };
      const others = (list) => (Array.isArray(list) ? list : []).filter((f) => f.id !== temp.id);
      onChange((current) => (field.multiple ? [...others(current), temp] : [temp]));
      try {
        const saved = await uploadFile({ draftId, fieldId: field.id, file });
        const entry = { id: saved.id, filename: saved.filename };
        onChange((current) => (field.multiple ? [...others(current), entry] : [entry]));
      } catch (err) {
        onChange((current) => {
          const left = others(current);
          return left.length ? left : undefined;
        });
        setError(err.message || "Não foi possível enviar o arquivo. Tente de novo.");
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }

  function remove(entry) {
    onChange((current) => {
      const left = (Array.isArray(current) ? current : []).filter((f) => f.id !== entry.id);
      return left.length ? left : undefined;
    });
    deleteUpload({ draftId, uploadId: entry.id }).catch(() => {});
  }

  const input = (
    <input
      type="file"
      accept={field.accept}
      multiple={Boolean(field.multiple)}
      aria-label={compact ? `${field.buttonLabel}: ${field.label}` : undefined}
      aria-describedby={compact ? undefined : helpId}
      className="sr-only"
      onChange={pick}
    />
  );
  const picker = compact ? (
    <label className="-ml-3 inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 self-start rounded-full px-3 text-sm font-medium text-accent hover:bg-accent-container/60 focus-within:outline focus-within:outline-2 focus-within:outline-accent">
      <IconPaperclip />
      {busy ? "Enviando…" : field.buttonLabel}
      {input}
    </label>
  ) : (
    <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 self-start rounded-full bg-rose-container px-5 text-[15px] font-medium text-on-rose-container hover:bg-rose-container-hover focus-within:outline focus-within:outline-2 focus-within:outline-accent">
      <IconUpload />
      {busy ? "Enviando…" : field.buttonLabel}
      {input}
    </label>
  );

  return (
    <div className={`flex flex-col ${compact ? "gap-1" : "gap-3"}`}>
      {!compact && <span className={labelClass(true)}>{field.label}</span>}
      {!compact && <Help id={helpId}>{field.help}</Help>}
      {!compact && <Help>{field.hint}</Help>}
      {files.map((f) => (
        <div
          key={f.id}
          className="flex min-h-[40px] items-center gap-2 rounded-lg border border-outline-variant bg-surface py-1 pl-3 pr-1 text-sm text-ink"
        >
          <IconFile className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate">
            {f.filename}
            {f.uploading ? " (enviando…)" : ""}
          </span>
          <button
            type="button"
            aria-label={`Remover ${f.filename}`}
            disabled={f.uploading}
            onClick={() => remove(f)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-secondary hover:bg-surface-hover"
          >
            <IconClose />
          </button>
        </div>
      ))}
      {(field.multiple || files.length === 0) && picker}
      {error && (
        <p role="alert" className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-error">
          <IconAlert className="mt-px shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
