import { useState } from "react";

// Money in and out of the statement, by month or by week (backend
// server/src/analysis/flows.ts), for the applicant after uploading and for the analyst.
//
// Grouped bars, two series with fixed colours (--chart-in / --chart-out,
// validated), a legend, thin rounded bars anchored to the baseline with a gap
// between them, a tooltip per bar on hover/focus, and the same numbers as a
// table under "Ver em tabela". Partial edge weeks are drawn lighter and say so.

const brl = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const SERIES = [
  { key: "entradas", label: "Entradas", color: "var(--chart-in)" },
  { key: "saidas", label: "Saídas", color: "var(--chart-out)" },
];

export function growthSentence(flows) {
  const g = flows?.crescimento;
  if (!g) return null;
  if (Math.abs(g.pct) < 2) return `Suas entradas ficaram estáveis de ${g.de} a ${g.ate}.`;
  const pct = Math.abs(g.pct).toLocaleString("pt-BR", { maximumFractionDigits: 0 });
  return `Suas entradas ${g.pct > 0 ? "cresceram" : "caíram"} ${pct}% de ${g.de} a ${g.ate}.`;
}

export default function FlowsChart({ flows, title = "Entradas e saídas", compact = false }) {
  const [grouping, setGrouping] = useState("meses");
  const [hover, setHover] = useState(null);
  if (!flows?.disponivel) return null;
  const periods = flows[grouping];
  const max = Math.max(1, ...periods.flatMap((p) => [p.entradas, p.saidas]));
  const height = compact ? 120 : 160;

  return (
    <figure className="m-0 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <figcaption className="text-[15px] font-medium text-ink">{title}</figcaption>
        <div role="group" aria-label="Agrupar por" className="flex">
          {[
            ["meses", "Por mês"],
            ["semanas", "Por semana"],
          ].map(([key, label], i) => (
            <button
              key={key}
              type="button"
              aria-pressed={grouping === key}
              onClick={() => {
                setGrouping(key);
                setHover(null);
              }}
              className={`min-h-[36px] border border-outline px-3 text-[13px] font-medium ${
                i === 0 ? "rounded-l-full" : "-ml-px rounded-r-full"
              } ${grouping === key ? "bg-accent-container text-on-accent-container" : "bg-surface text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <ul className="m-0 flex list-none gap-4 p-0 text-[13px] text-ink-secondary">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
            {s.label}
          </li>
        ))}
      </ul>

      <div className="relative">
        <span className="absolute -top-1 right-0 text-[11px] text-ink-muted">{brl(max)}</span>
        <div
          className="flex items-end gap-1.5 border-b border-[color:var(--chart-grid)] pt-4"
          style={{ height: height + 16 }}
          onMouseLeave={() => setHover(null)}
        >
          {periods.map((p) => (
            <div
              key={p.periodo}
              tabIndex={0}
              role="img"
              aria-label={`${p.rotulo}${p.parcial ? " (semana incompleta)" : ""}: entradas ${brl(p.entradas)}, saídas ${brl(p.saidas)}`}
              onMouseEnter={() => setHover(p.periodo)}
              onFocus={() => setHover(p.periodo)}
              onBlur={() => setHover(null)}
              className="relative flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
              style={{ opacity: p.parcial ? 0.45 : 1 }}
            >
              {SERIES.map((s) => (
                <div
                  key={s.key}
                  className="w-full max-w-[28px] rounded-t"
                  style={{ height: `${(100 * p[s.key]) / max}%`, backgroundColor: s.color, minHeight: p[s.key] > 0 ? 2 : 0 }}
                />
              ))}
              {hover === p.periodo && (
                <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-[12px] leading-4 text-white shadow">
                  <strong className="block font-medium">
                    {grouping === "semanas" ? `Semana de ${p.rotulo}` : p.rotulo}
                    {p.parcial ? " (incompleta)" : ""}
                  </strong>
                  Entradas {brl(p.entradas)}
                  <br />
                  Saídas {brl(p.saidas)}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-1.5">
          {periods.map((p, i) => (
            <span key={p.periodo} className="min-w-0 flex-1 truncate text-center text-[11px] text-ink-secondary">
              {/* Weeks: label every other one so they don't collide on a phone. */}
              {grouping === "semanas" && periods.length > 8 && i % 2 ? "" : p.rotulo}
            </span>
          ))}
        </div>
      </div>
      {grouping === "semanas" && periods.some((p) => p.parcial) && (
        <p className="m-0 text-[12px] text-ink-muted">Barras mais claras: semanas incompletas, no começo ou no fim do período.</p>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer text-[13px] font-medium text-accent">Ver em tabela</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full border-collapse text-right text-[13px]">
            <thead>
              <tr className="text-ink-secondary">
                <th scope="col" className="border-b border-border px-1 py-1 text-left font-medium">
                  {grouping === "semanas" ? "Semana" : "Mês"}
                </th>
                <th scope="col" className="border-b border-border px-1 py-1 font-medium">Entradas</th>
                <th scope="col" className="border-b border-border px-1 py-1 font-medium">Saídas</th>
                <th scope="col" className="border-b border-border px-1 py-1 font-medium">Saldo do período</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.periodo}>
                  <td className="border-b border-border px-1 py-1 text-left">
                    {p.rotulo}
                    {p.parcial ? "*" : ""}
                  </td>
                  <td className="border-b border-border px-1 py-1">{brl(p.entradas)}</td>
                  <td className="border-b border-border px-1 py-1">{brl(p.saidas)}</td>
                  <td className="border-b border-border px-1 py-1">{brl(p.liquido)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
