import { useState } from "react";
import AppShell from "../components/AppShell.jsx";
import Button from "../components/Button.jsx";
import ProgressHeader from "../components/ProgressHeader.jsx";
import { IconAlert, IconBack, IconEdit } from "../components/Icons.jsx";
import { displayAnswer, isFieldVisible, isFieldSatisfied } from "../scoring/fields.js";

// A list answer (purchase items, prices) as a small table: one row per item,
// the columns the field names in `reviewColumns`.
function cellText(column, row) {
  if (column.type === "computed") return column.compute(row) || "—";
  const v = row[column.key];
  if (v === undefined || String(v).trim() === "") return "—";
  if (column.options) return column.options.find((o) => o.value === v)?.label ?? v;
  if (column.prefix) return `${column.prefix} ${v}`;
  if (column.suffix) return `${v}${column.suffix}`;
  return v;
}

function ListTable({ field, rows }) {
  const columns = (field.reviewColumns ?? field.columns.map((c) => c.key))
    .map((key) => field.columns.find((c) => c.key === key))
    .filter(Boolean);
  const filled = rows.filter((r) => Object.values(r ?? {}).some((v) => String(v ?? "").trim() !== ""));
  return (
    <div className="-mx-1 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className="border-b border-border px-1 py-1.5 text-[13px] font-medium text-ink-secondary">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filled.map((row, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c.key} className="max-w-[14rem] break-words border-b border-border px-1 py-1.5 align-top text-ink">
                  {cellText(c, row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Steps with a visible field that isn't answered or fails validation. An edit
// made from here (say C1 switched to "Não", or the items pushed over the cap)
// can leave one; nothing is sent until it's fixed.
export function incompleteSteps(steps, answers) {
  return steps.filter((step) => !step.fields.every((f) => isFieldSatisfied(f, answers)));
}

// One card per questionnaire step, each a two-column table (question, answer)
// with "Editar", then the truthfulness declaration the prototype requires
// before sending.
export default function ReviewScreen({ steps, answers, sending = false, onEdit, onBack, onConfirm }) {
  const [declared, setDeclared] = useState(false);
  const incomplete = incompleteSteps(steps, answers);

  return (
    <AppShell
      progress={<ProgressHeader stepIndex={steps.length} totalSteps={steps.length + 1} label="Revisão" />}
      footer={
        <>
          <Button variant="secondary" className="-ml-4 mr-auto" onClick={onBack}>
            <IconBack />
            Voltar
          </Button>
          <Button onClick={onConfirm} disabled={!declared || incomplete.length > 0 || sending}>
            {sending ? "Enviando…" : "Enviar"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 px-5 pb-8 pt-6 sm:px-8 sm:pt-10">
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 text-[26px] font-medium leading-8 text-accent">Revise suas respostas</h1>
          <p className="m-0 text-[15px] leading-[22px] text-ink-secondary">
            Confira se está tudo certo antes de enviar. Você pode editar qualquer seção.
          </p>
        </div>

        {incomplete.length > 0 && (
          <div role="alert" className="flex items-start gap-2.5 rounded-card bg-error-container p-4 text-on-error-container">
            <IconAlert width="22" height="22" className="mt-px shrink-0 text-error" />
            <p className="m-0 text-sm leading-5">
              Não é possível enviar ainda. Revise{" "}
              {incomplete.length === 1 ? "a seção" : "as seções"}{" "}
              <strong className="font-medium">{incomplete.map((s) => s.label).join(", ")}</strong> e use Editar
              para completar ou corrigir as respostas.
            </p>
          </div>
        )}

        {steps.map((step, index) => {
          const rows = step.fields
            .filter((f) => isFieldVisible(f, answers) && !(f.type === "data" && !answers[f.id]))
            .map((f) => ({ field: f, answer: displayAnswer(f, answers[f.id]) }));
          return (
            <section key={step.key} className="rounded-card border border-outline-variant bg-surface px-4 pb-3 pt-2 sm:px-6">
              <div className="flex items-center justify-between">
                <h2 className="m-0 text-lg font-medium leading-6">{step.label}</h2>
                <Button
                  variant="secondary"
                  className="-mr-3"
                  aria-label={`Editar seção ${step.label}`}
                  onClick={() => onEdit(index)}
                >
                  <IconEdit />
                  Editar
                </Button>
              </div>
              {/* table-fixed: a wide answer (the price table, a long link) scrolls inside its cell instead of
                  widening the page on a phone. */}
              <table className="w-full table-fixed border-collapse text-left">
                <tbody>
                  {rows.map(({ field, answer }) => (
                    <tr key={field.id} className="border-b border-border last:border-b-0">
                      <th
                        scope="row"
                        className="w-[38%] py-3 pr-3 align-top text-[13px] font-normal leading-[18px] text-ink-secondary"
                      >
                        {field.reviewLabel ?? field.label}
                      </th>
                      <td className="py-3 align-top text-base leading-[22px] text-ink">
                        {field.type === "list" && Array.isArray(answers[field.id]) ? (
                          <ListTable field={field} rows={answers[field.id]} />
                        ) : (
                          <span className="whitespace-pre-line [overflow-wrap:anywhere]">{answer ?? "—"}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}

        <label className="flex cursor-pointer items-start gap-3 py-1 text-[15px] leading-[22px]">
          <input
            type="checkbox"
            checked={declared}
            onChange={(e) => setDeclared(e.target.checked)}
            className="m-0 mt-px h-5 w-5 shrink-0 accent-[var(--accent)]"
          />
          <span>Declaro que as informações fornecidas são verdadeiras.</span>
        </label>
      </div>
    </AppShell>
  );
}
