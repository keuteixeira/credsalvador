import { useState } from "react";
import { fieldError } from "../scoring/fields.js";
import { dateToISO, isoToDate, normalizeTypedDate, todayISO } from "../scoring/intake.js";
import { Help, labelClass } from "./QuestionLabel.jsx";
import { IconAlert, IconCalendar } from "./Icons.jsx";

// Date field: one typed "DD/MM/AAAA" box (numeric keypad, slashes added as
// you type) plus a calendar button that opens the phone's own date picker —
// the iOS wheel, the Android calendar, the browser's on desktop.
//
// The calendar "button" is the real <input type="date">, transparent and laid
// over the icon, so the tap lands on it directly. That works on browsers
// without showPicker() (older iOS Safari, in-app WebViews). There is no
// preset start date: a preset can't be confirmed (choosing it fires no change),
// so the picker opens on the typed date or on today.
export default function DateQuestion({ field, value, onChange, small }) {
  const [touched, setTouched] = useState(false);
  const error = touched ? fieldError(field, value) : null;
  const describedBy = `${field.id}-desc`;
  const iso = dateToISO(value);

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={field.id} className={labelClass(small)}>
        {field.label}
      </label>
      <div className="relative">
        <input
          id={field.id}
          type="text"
          inputMode="numeric"
          autoComplete="bday"
          placeholder="DD/MM/AAAA"
          maxLength={10}
          value={value ?? ""}
          onChange={(e) => onChange(normalizeTypedDate(e.target.value))}
          onBlur={() => setTouched(true)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={`min-h-[56px] w-full rounded-field bg-surface py-4 pl-4 pr-14 font-sans text-base leading-6 text-ink outline-none transition-colors placeholder:text-ink-muted ${
            error ? "border-2 border-error" : "border border-outline hover:border-ink focus:border-2 focus:border-accent"
          }`}
        />
        <span className="absolute right-1 top-1/2 h-12 w-12 -translate-y-1/2 rounded-full text-accent focus-within:ring-2 focus-within:ring-accent hover:bg-accent-container/60">
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <IconCalendar />
          </span>
          <input
            type="date"
            aria-label="Escolher a data no calendário"
            min="1900-01-01"
            max={todayISO()}
            value={iso}
            onClick={(e) => {
              // Chrome and Edge on desktop open the picker only from its own icon.
              try {
                e.currentTarget.showPicker?.();
              } catch {
                /* the browser opens it from the tap itself */
              }
            }}
            onChange={(e) => {
              const picked = isoToDate(e.target.value);
              if (picked) {
                onChange(picked);
                setTouched(true);
              }
            }}
            className="date-overlay absolute inset-0 h-full w-full min-w-0 cursor-pointer appearance-none rounded-full opacity-0"
          />
        </span>
      </div>
      <div id={describedBy}>
        {error ? (
          <p role="alert" className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-error">
            <IconAlert className="mt-px shrink-0" />
            <span>{error}</span>
          </p>
        ) : (
          <Help>{field.help}</Help>
        )}
      </div>
    </div>
  );
}
