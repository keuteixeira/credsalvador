import { useState } from "react";
import { maskDigits } from "../scoring/intake.js";
import { fieldError } from "../scoring/fields.js";
import { Help, labelClass } from "./QuestionLabel.jsx";
import { IconAlert } from "./Icons.jsx";

// Single-line or multi-line text input with the prototype's optional R$ prefix
// or % suffix, digit masks (CPF, CNPJ, date) and inline validation. Errors show
// after the field loses focus, or while typing for fields that ask for it
// (the loan cap).
export default function TextQuestion({ field, value, onChange, small, answers }) {
  const [touched, setTouched] = useState(false);
  const error = touched || field.showErrorWhileTyping ? fieldError(field, value, answers) : null;
  const suggestion = touched && !error && field.suggest ? field.suggest(value) : null;
  const describedBy = `${field.id}-desc`;

  function handleChange(e) {
    let next = e.target.value;
    if (field.mask) next = maskDigits(next, field.mask);
    if (field.transform) next = field.transform(next);
    onChange(next);
  }

  const inputClass = `w-full rounded-field bg-surface font-sans text-base leading-6 text-ink outline-none transition-colors placeholder:text-ink-muted ${
    error
      ? "border-2 border-error"
      : "border border-outline hover:border-ink focus:border-2 focus:border-accent"
  } ${field.prefix ? "pl-11" : "pl-4"} ${field.suffix ? "pr-10" : "pr-4"} ${
    field.multiline ? `${field.rows === "tall" ? "min-h-[144px]" : "min-h-[112px]"} resize-y py-4` : "min-h-[56px] py-4"
  }`;

  const common = {
    id: field.id,
    className: inputClass,
    value: value ?? "",
    onChange: handleChange,
    onBlur: () => setTouched(true),
    "aria-invalid": Boolean(error),
    "aria-describedby": describedBy,
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={field.id} className={labelClass(small)}>
        {field.label}
      </label>
      <div className="relative">
        {field.prefix && (
          <span aria-hidden="true" className="absolute left-4 top-4 text-base leading-6 text-ink-secondary">
            {field.prefix}
          </span>
        )}
        {field.multiline ? (
          <textarea {...common} />
        ) : (
          <input
            {...common}
            type={field.inputType ?? "text"}
            inputMode={field.inputMode}
            autoComplete={field.autoComplete}
            placeholder={field.placeholder}
          />
        )}
        {field.suffix && (
          <span aria-hidden="true" className="absolute right-4 top-4 text-base leading-6 text-ink-secondary">
            {field.suffix}
          </span>
        )}
      </div>
      <div id={describedBy}>
        {error ? (
          <p role="alert" className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-error">
            <IconAlert className="mt-px shrink-0" />
            <span>{error}</span>
          </p>
        ) : (
          <Help>{field.help ?? (field.optional && !small ? "Opcional" : null)}</Help>
        )}
        {suggestion && (
          <p role="status" className="m-0 flex flex-wrap items-center gap-1 text-[13px] leading-[18px] text-ink-secondary">
            <span>
              Você quis dizer <strong className="font-medium text-ink">{suggestion}</strong>?
            </span>
            <button
              type="button"
              onClick={() => onChange(suggestion)}
              className="min-h-[44px] rounded-full px-3 text-sm font-medium text-accent hover:bg-accent-container/60"
            >
              Corrigir
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
