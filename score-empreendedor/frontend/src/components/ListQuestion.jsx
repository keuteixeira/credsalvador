import { useRef, useState } from "react";
import { fieldError } from "../scoring/fields.js";
import { Help, labelClass } from "./QuestionLabel.jsx";
import TextQuestion from "./TextQuestion.jsx";
import Button from "./Button.jsx";
import { IconAlert, IconPlus, IconTrash } from "./Icons.jsx";

// A repeating card per row (purchase items B4, products in C2): each row is a
// set of inputs from `field.columns` (text by default; `type: "select"` for a
// choice, `type: "computed"` for a value worked out from the row, like the
// margin), with "Adicionar outro…" below (up to `maxRows`) and a remove
// button once there is more than one row.

function SelectCell({ column, id, value, onChange }) {
  const error = value && column.validate ? column.validate(value) : null;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className={labelClass(true)}>
        {column.label}
      </label>
      <select
        id={id}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        className={`min-h-[56px] w-full rounded-field bg-surface px-3 text-base text-ink outline-none ${
          error ? "border-2 border-error" : "border border-outline hover:border-ink focus:border-2 focus:border-accent"
        }`}
      >
        <option value="" disabled>
          {column.placeholder ?? "Escolha"}
        </option>
        {column.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-error">
          <IconAlert className="mt-px shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

function ComputedCell({ column, row }) {
  const shown = column.compute(row);
  return (
    <div className="flex flex-col gap-2">
      <span className={labelClass(true)}>{column.label}</span>
      <div className="flex min-h-[56px] items-center rounded-field bg-accent-container px-4 text-base font-medium text-on-accent-container">
        {shown || <span className="font-normal text-ink-muted">Preencha preço e custo</span>}
      </div>
    </div>
  );
}
export default function ListQuestion({ field, value, onChange }) {
  const rows = value && value.length ? value : [{}];
  const labelId = `${field.id}-label`;
  // Stable React keys per row, kept outside the answers, so removing a middle
  // row doesn't hand its neighbours' touched/error state to the wrong card.
  const nextKey = useRef(0);
  const [keys, setKeys] = useState(() => rows.map(() => nextKey.current++));
  if (keys.length !== rows.length) {
    setKeys(rows.map((_, i) => keys[i] ?? nextKey.current++));
  }
  const [touched, setTouched] = useState(false);
  const error = touched ? fieldError(field, value ?? []) : null;

  const setCell = (index, key, cell) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: cell } : row)));
  const remove = (index) => {
    setKeys(keys.filter((_, i) => i !== index));
    onChange(rows.filter((_, i) => i !== index));
  };
  const add = () => {
    setKeys([...keys, nextKey.current++]);
    onChange([...rows, {}]);
  };

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-3" onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setTouched(true);
      }}>
      <div className="flex flex-col gap-1">
        <span id={labelId} className={labelClass(false)}>
          {field.label}
        </span>
        <Help>{field.help}</Help>
      </div>
      {rows.map((row, index) => {
        const name = `${field.itemLabel} ${index + 1}`;
        return (
          <div key={keys[index] ?? index} className="flex flex-col gap-3 rounded-card border border-outline-variant bg-surface pb-4 pl-4 pr-3 pt-2 sm:pr-4">
            <div className="flex min-h-[44px] items-center justify-between">
              <strong className="text-[15px] font-medium leading-5 text-accent">{name}</strong>
              {rows.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remover ${name.toLowerCase()}`}
                  onClick={() => remove(index)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-secondary hover:bg-surface-hover"
                >
                  <IconTrash />
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {field.columns.map((column) => {
                const id = `${field.id}-${index}-${column.key}`;
                return (
                  <div key={column.key} className={column.width === "half" ? "col-span-1" : "col-span-2"}>
                    {column.type === "select" ? (
                      <SelectCell column={column} id={id} value={row[column.key]} onChange={(cell) => setCell(index, column.key, cell)} />
                    ) : column.type === "computed" ? (
                      <ComputedCell column={column} row={row} />
                    ) : (
                      <TextQuestion
                        field={{ ...column, id, help: column.help ?? (column.optional ? "Opcional" : undefined) }}
                        value={row[column.key]}
                        onChange={(cell) => setCell(index, column.key, cell)}
                        small
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {error && (
        <p role="alert" className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-error">
          <IconAlert className="mt-px shrink-0" />
          <span>{error}</span>
        </p>
      )}
      {(!field.maxRows || rows.length < field.maxRows) && (
        <Button variant="outlined" className="self-start" onClick={add}>
          <IconPlus />
          {field.addLabel}
        </Button>
      )}
    </div>
  );
}
