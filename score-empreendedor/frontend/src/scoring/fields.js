// The form's fields and the rules shared by the questionnaire, the review
// screen and the submission: visibility, validation and how an answer is
// shown. The questions themselves are the CredSalvador request's sections A–C
// (intake.js); the score is computed on the backend, never here.

import { INTAKE_FIELDS } from "./intake.js";

export const FIELDS = INTAKE_FIELDS;

// ---- visibility and completeness, shared by the questionnaire and review ----

export function isFieldVisible(field, answers) {
  return field.showIf ? field.showIf(answers) : true;
}

// The answers that are actually sent: only known fields the applicant can
// currently see. A follow-up they hid by changing an earlier answer (say, a
// NIS typed before switching to "Código familiar") is dropped, not stored.
export function visibleAnswers(answers) {
  return Object.fromEntries(
    FIELDS.filter((f) => f.id in (answers ?? {}) && isFieldVisible(f, answers)).map((f) => [f.id, answers[f.id]]),
  );
}

function isEmpty(value) {
  if (value === undefined || value === null) return true;
  if (Array.isArray(value)) return value.length === 0;
  return String(value).trim() === "";
}

// The validation message for a non-empty value, or null. `answers` lets a rule
// look at other answers (the own-funds amount can't cover every item).
export function fieldError(field, value, answers) {
  if (isEmpty(value) || !field.validate) return null;
  return field.validate(value, answers);
}

// A field with its answer-dependent parts (help text that names the CNAE or
// the statement months) filled in.
export function resolveField(field, answers) {
  return field.dynamic ? { ...field, ...field.dynamic(answers ?? {}) } : field;
}

// A hidden field never blocks; an optional one only blocks with an invalid
// value; any other field needs a value that passes validation.
export function isFieldSatisfied(field, answers) {
  if (!isFieldVisible(field, answers)) return true;
  const value = answers[field.id];
  const optional = typeof field.optional === "function" ? field.optional(answers) : field.optional;
  if (isEmpty(value)) return Boolean(optional);
  return fieldError(field, value, answers) === null;
}

// What the review screen shows for an answer, or null when there is none.
export function displayAnswer(field, value) {
  if (isEmpty(value)) return null;
  if (field.type === "file" || field.type === "statement") {
    return (Array.isArray(value) ? value : [value]).map((f) => f?.filename ?? f).join("\n");
  }
  if (field.type === "multi-select") {
    return value.map((v) => field.options.find((o) => o.value === v)?.label ?? v).join(", ");
  }
  if (field.options) return field.options.find((o) => o.value === value)?.label ?? value;
  if (field.format) return field.format(value);
  return value;
}
