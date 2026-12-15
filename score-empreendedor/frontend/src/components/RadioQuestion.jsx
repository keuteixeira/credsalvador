import * as RadioGroup from "@radix-ui/react-radio-group";
import { Help, labelClass } from "./QuestionLabel.jsx";

export default function RadioQuestion({ field, value, onChange, small }) {
  const helpId = field.help ? `${field.id}-help` : undefined;

  if (field.variant === "segmented") {
    return (
      <div className="flex flex-col gap-3">
        <span id={`${field.id}-label`} className={labelClass(small)}>
          {field.label}
        </span>
        <Help id={helpId}>{field.help}</Help>
        <div role="group" aria-labelledby={`${field.id}-label`} className="flex">
          {field.options.map((option, i) => {
            const selected = value === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(option.value)}
                className={`min-h-[48px] flex-1 border border-outline px-3 py-2 text-sm font-medium ${
                  i === 0 ? "rounded-l-full" : "-ml-px rounded-r-full"
                } ${selected ? "bg-rose-container text-on-rose-container" : "bg-surface text-ink"}`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Short answers (Sim / Não, gênero, escolaridade…) sit in two columns on
  // wider screens so a selected row never stretches across the whole form;
  // long answers stay one per row.
  const twoColumns = field.options.length >= 2 && field.options.every((o) => o.label.length <= 32);

  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className={labelClass(small)}>{field.label}</legend>
      <Help id={helpId}>{field.help}</Help>
      <RadioGroup.Root
        className={`mt-2 grid grid-cols-1 gap-1 ${twoColumns ? "sm:grid-cols-2 sm:gap-x-3" : ""}`}
        value={value ?? ""}
        onValueChange={onChange}
        aria-label={field.label}
        aria-describedby={helpId}
      >
        {field.options.map((option) => {
          const selected = value === option.value;
          return (
            <label
              key={option.value}
              className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-option px-3 py-1 text-base leading-[22px] transition-colors ${
                selected
                  ? "bg-accent-container font-medium text-on-accent-container"
                  : "text-ink hover:bg-surface-hover"
              }`}
            >
              <RadioGroup.Item
                value={option.value}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-outline data-[state=checked]:border-accent"
              >
                <RadioGroup.Indicator className="block h-2.5 w-2.5 rounded-full bg-accent" />
              </RadioGroup.Item>
              <span className="py-2">{option.label}</span>
            </label>
          );
        })}
      </RadioGroup.Root>
    </fieldset>
  );
}
