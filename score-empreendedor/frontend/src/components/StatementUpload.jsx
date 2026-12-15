import { useEffect, useState } from "react";
import { deleteUpload, statementCoverage, unlockUpload, uploadFile } from "../api.js";
import { useDraftId } from "../state/draft.js";
import { isoToDate } from "../scoring/intake.js";
import { Help, labelClass } from "./QuestionLabel.jsx";
import { IconAlert, IconClose, IconFile, IconLock, IconUpload } from "./Icons.jsx";
import Button from "./Button.jsx";
import FlowsChart, { growthSentence } from "./FlowsChart.jsx";

// The PJ statement (C1): any number of files, in the formats the backend
// reads (server/src/statements/). Each file is read as soon as it's picked, so the
// applicant sees what we understood (bank, period, number of entries) and
// which of the expected months are still missing, before sending.
//
// The answer is the list of files: { id, filename, status, bank, period_start,
// period_end, n_transactions }. A protected PDF asks for its password here
// (the backend already tried the CNPJ/CPF digits banks often use).

const FORMAT = { ofx: "OFX", csv: "CSV", xlsx: "Excel", xls: "Excel", ods: "Planilha", qif: "QIF", openfinance: "Open Finance", pdf: "PDF" };

function entryFrom(saved) {
  const st = saved.statement ?? {};
  return {
    id: saved.id,
    filename: saved.filename,
    status: st.status,
    format: st.format,
    bank: st.bank,
    period_start: st.period_start,
    period_end: st.period_end,
    n_transactions: st.n_transactions,
    warnings: st.warnings ?? [],
  };
}

const brl = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

function PasswordPrompt({ entry, onUnlock }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function submit() {
    setBusy(true);
    setError(null);
    const ok = await onUnlock(password).catch(() => false);
    setBusy(false);
    if (!ok) setError("Senha incorreta. Confira e tente de novo.");
  }
  const id = `pw-${entry.id}`;
  return (
    <div className="flex flex-col gap-2 pl-7">
      <label htmlFor={id} className="text-[13px] leading-[18px] text-ink-secondary">
        Este PDF tem senha. Qual é? (Muitos bancos usam números do CPF ou do CNPJ.)
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="min-h-[44px] flex-1 rounded-field border border-outline bg-surface px-3 text-base outline-none focus:border-2 focus:border-accent"
        />
        <Button variant="tonal" onClick={submit} disabled={!password || busy}>
          {busy ? "Abrindo…" : "Abrir"}
        </Button>
      </div>
      {error && <span className="text-[13px] text-error">{error}</span>}
    </div>
  );
}

function describe(entry) {
  if (entry.status === "uploading") return "Lendo o arquivo…";
  if (entry.status === "needs_password") return "Protegido por senha";
  if (entry.status === "empty") return "Nenhum lançamento encontrado";
  if (entry.status !== "ok") return "Não conseguimos ler";
  const parts = [FORMAT[entry.format] ?? entry.format];
  if (entry.bank) parts.push(entry.bank);
  if (entry.period_start && entry.period_end) parts.push(`${isoToDate(entry.period_start)} a ${isoToDate(entry.period_end)}`);
  parts.push(`${entry.n_transactions} lançamento${entry.n_transactions === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

export default function StatementUpload({ field, value, onChange, answers }) {
  const draftId = useDraftId();
  const files = Array.isArray(value) ? value : [];
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState(null);
  const [months, setMonths] = useState(null);
  const [flows, setFlows] = useState(null);
  const helpId = `${field.id}-help`;
  const filesKey = files.map((f) => `${f.id}:${f.status}`).join(",");

  // Month coverage across all files, refreshed whenever the list changes.
  useEffect(() => {
    let cancelled = false;
    if (!draftId) return undefined;
    statementCoverage(draftId)
      .then((c) => {
        if (cancelled) return;
        setMonths(c.months);
        setFlows(c.flows);
      })
      .catch(() => {
        if (!cancelled) {
          setMonths(null);
          setFlows(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [draftId, filesKey]);

  async function pick(e) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    setError(null);
    for (const file of picked) {
      setBusy((n) => n + 1);
      // A placeholder while the file is read: it fails the field's validation, so the applicant
      // can't move on (or send) with a statement still on its way.
      const temp = { id: `enviando-${Math.random().toString(36).slice(2)}`, filename: file.name, status: "uploading" };
      onChange((current) => [...(Array.isArray(current) ? current : []), temp]);
      const dropTemp = (list) => (Array.isArray(list) ? list : []).filter((f) => f.id !== temp.id);
      try {
        const saved = await uploadFile({
          draftId,
          fieldId: field.id,
          file,
          hints: { cnpj: answers?.cnpj, cpf: answers?.cpf },
        });
        onChange((current) => [...dropTemp(current), entryFrom(saved)]);
      } catch (err) {
        onChange((current) => {
          const left = dropTemp(current);
          return left.length ? left : undefined;
        });
        setError(`${file.name}: ${err.message || "não foi possível enviar."}`);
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

  async function unlock(entry, password) {
    const saved = await unlockUpload({ draftId, uploadId: entry.id, password });
    const next = entryFrom(saved);
    onChange((current) => (Array.isArray(current) ? current : []).map((f) => (f.id === entry.id ? next : f)));
    return next.status === "ok";
  }

  const missing = (months ?? []).filter((m) => !m.covered);

  return (
    <div className="flex flex-col gap-3">
      <span className={labelClass(true)}>{field.label}</span>
      <Help id={helpId}>{field.help}</Help>
      <Help>{field.hint}</Help>

      {months && (
        <ul aria-label="Meses do extrato" className="m-0 flex list-none flex-wrap gap-2 p-0">
          {months.map((m) => (
            <li
              key={m.month}
              className={`rounded-full px-3 py-1 text-[13px] font-medium ${
                m.covered ? "bg-accent-container text-on-accent-container" : "bg-surface text-ink-secondary ring-1 ring-outline-variant"
              }`}
            >
              {m.covered ? "✓ " : ""}
              {m.label}
            </li>
          ))}
        </ul>
      )}

      {files.map((f) => (
        <div key={f.id} className="flex flex-col gap-2 rounded-lg border border-outline-variant bg-surface py-2 pl-3 pr-1">
          <div className="flex items-center gap-2 text-sm text-ink">
            {f.status === "uploading" ? (
              <IconUpload className="shrink-0 animate-pulse text-ink-secondary" />
            ) : f.status === "needs_password" ? (
              <IconLock className="shrink-0 text-ink-secondary" />
            ) : f.status === "ok" ? (
              <IconFile className="shrink-0 text-accent" />
            ) : (
              <IconAlert className="shrink-0 text-error" />
            )}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{f.filename}</span>
              <span className={`text-[13px] ${f.status === "ok" || f.status === "uploading" ? "text-ink-secondary" : "text-error"}`}>
                {describe(f)}
              </span>
            </span>
            <button
              type="button"
              aria-label={`Remover ${f.filename}`}
              onClick={() => remove(f)}
              disabled={f.status === "uploading"}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-surface-hover"
            >
              <IconClose />
            </button>
          </div>
          {f.status === "needs_password" && <PasswordPrompt entry={f} onUnlock={(pw) => unlock(f, pw)} />}
          {f.status === "ok" && f.warnings?.length > 0 && (
            <span className="pl-7 text-[13px] leading-[18px] text-ink-secondary">{f.warnings.join(" ")}</span>
          )}
        </div>
      ))}

      <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 self-start rounded-full bg-rose-container px-5 text-[15px] font-medium text-on-rose-container hover:bg-rose-container-hover focus-within:outline focus-within:outline-2 focus-within:outline-accent">
        <IconUpload />
        {busy ? "Lendo o arquivo…" : files.length ? "Anexar outro arquivo" : field.buttonLabel}
        {/* No `accept`: iOS maps it to known types and can grey out .ofx/.qif files. */}
        <input type="file" multiple aria-describedby={helpId} className="sr-only" onChange={pick} />
      </label>

      {flows?.disponivel && files.some((f) => f.status === "ok") && (
        <div className="flex flex-col gap-3 rounded-card border border-outline-variant bg-surface p-4">
          <div className="flex flex-col gap-1">
            <strong className="text-[15px] font-medium text-ink">O que vimos no seu extrato</strong>
            <span className="text-[13px] leading-[18px] text-ink-secondary">
              Em média entram {brl(flows.totais.entradas_media_mensal)} e saem {brl(flows.totais.saidas_media_mensal)} por mês.{" "}
              {growthSentence(flows)} Confira se é isso mesmo: se faltar alguma conta ou mês, anexe.
            </span>
          </div>
          <FlowsChart flows={flows} title="Entradas e saídas da conta" compact />
        </div>
      )}

      {files.some((f) => f.status === "ok") && missing.length > 0 && (
        <p role="status" className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-ink-secondary">
          <IconAlert className="mt-px shrink-0" />
          <span>
            Ainda falta{missing.length > 1 ? "m" : ""}: <strong className="font-medium">{missing.map((m) => m.label).join(", ")}</strong>.
            Você pode enviar assim, mas a análise fica mais completa com todos os meses.
          </span>
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-error">
          <IconAlert className="mt-px shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
