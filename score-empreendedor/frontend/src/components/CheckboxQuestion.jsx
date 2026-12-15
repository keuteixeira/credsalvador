import { Help, labelClass } from "./QuestionLabel.jsx";

// `renderFollowUps(option)`: the follow-up fields shown under a ticked option
// (C3: where you sell, plus an evidence upload). Options with follow-ups stay
// one per row ("stacked") so the indented panel sits under its checkbox.
export default function CheckboxQuestion({ field, value, onChange, small, renderFollowUps }) {
  const selected = value ?? [];
  const helpId = field.help ? `${field.id}-help` : undefined;

  function toggle(optionValue) {
    onChange(
      selected.includes(optionValue)
        ? selected.filter((v) => v !== optionValue)
        : [...selected, optionValue]
    );
  }

  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={helpId}>
      <legend className={labelClass(small)}>{field.label}</legend>
      <Help id={helpId}>{field.help}</Help>
      <div className={`mt-2 grid grid-cols-1 gap-1 ${field.layout === "stacked" ? "" : "sm:grid-cols-2 sm:gap-x-3"}`}>
        {field.options.map((option) => {
          const on = selected.includes(option.value);
          const followUps = on && option.followUps && renderFollowUps ? renderFollowUps(option) : null;
          return (
            <div key={option.value} className="flex flex-col">
              <label
                className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-option px-3 py-1 text-base leading-[22px] transition-colors ${
                  on ? "bg-accent-container font-medium text-on-accent-container" : "text-ink hover:bg-surface-hover"
                }`}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(option.value)}
                  className="m-0 h-5 w-5 shrink-0 accent-[var(--accent)]"
                />
                <span>{option.label}</span>
              </label>
              {followUps && (
                <div className="mb-2 ml-11 mt-1 flex flex-col gap-2 border-l-2 border-outline-variant p-3">{followUps}</div>
              )}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
