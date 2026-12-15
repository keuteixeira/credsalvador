import { fieldError } from "../scoring/fields.js";
import { Help, labelClass } from "./QuestionLabel.jsx";
import { IconAlert } from "./Icons.jsx";
import { formatBRL, parseBRL } from "../scoring/intake.js";

// Read-only sum (B3, from the B4 items). It only shows the cap error once
// there is a value: an empty list is the list's problem, not the total's.
export default function TotalQuestion({ field, value, answers }) {
  const error = fieldError(field, value);
  const n = parseBRL(value);
  const overCap = Boolean(error) && !Number.isNaN(n) && n > 0;
  const labelId = `${field.id}-label`;
  const breakdown = field.breakdown ? field.breakdown(answers ?? {}) : null;
  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className={labelClass(false)}>
        {field.label}
      </span>
      <div
        role="status"
        aria-labelledby={labelId}
        aria-live="polite"
        className={`flex items-center justify-between gap-3 rounded-option p-4 ${
          overCap ? "bg-error-container text-on-error-container" : "bg-accent-container text-on-accent-container"
        }`}
      >
        <span className="text-sm leading-5">{breakdown ? "Valor a pedir" : field.totalLabel}</span>
        <strong className="text-[22px] font-medium leading-7">{formatBRL(Number.isNaN(n) ? 0 : n)}</strong>
      </div>
      {breakdown && (
        <p className="m-0 text-[13px] leading-[18px] text-ink-secondary">
          Itens {formatBRL(breakdown.items)} − recurso próprio {formatBRL(breakdown.own)}
        </p>
      )}
      {overCap ? (
        <p role="alert" className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-error">
          <IconAlert className="mt-px shrink-0" />
          <span>{error}</span>
        </p>
      ) : (
        <Help>{field.help}</Help>
      )}
    </div>
  );
}
