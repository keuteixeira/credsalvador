import { useCallback, useEffect, useMemo, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import Button from "../components/Button.jsx";
import DimensionBars from "../components/DimensionBars.jsx";
import FlowsChart, { growthSentence } from "../components/FlowsChart.jsx";
import MeterTrack from "../components/MeterTrack.jsx";
import { IconAlert, IconBack, IconFile } from "../components/Icons.jsx";
import {
  fileUrl,
  getRequest,
  listRequests,
  llmStatus,
  overrideFactor,
  reanalyse,
  retagTransaction,
} from "../api.js";
import { FIELDS, displayAnswer, isFieldVisible } from "../scoring/fields.js";
import { isoToDate } from "../scoring/intake.js";

// The analyst's view (/?analista; admin login in the container). It shows the
// automatic analysis of each request — CNPJ, statement, the city sheet's
// factors B1–D2 — and lets the analyst correct a factor (with a reason) or
// re-tag a statement line. Corrections are stored apart from the automatic
// values and the score is recomputed. The score informs the conversation
// with the applicant; it never decides on its own.

const brl = (n) =>
  n === null || n === undefined ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const when = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const SOURCE = { cnpj: "CNPJ", extrato: "Extrato", declarado: "Declarado", calculado: "Calculado", analista: "Analista" };
const STATUS = { done: "Concluída", running: "Analisando…", error: "Erro", pendente: "Pendente" };
const FONTE = { regra: "regra", llm: "modelo", "palavra-chave": "palavra-chave", analista: "analista" };

function Card({ title, children, aside }) {
  return (
    <section className="flex flex-col gap-3 rounded-card border border-outline-variant bg-surface p-4 sm:p-5">
      {(title || aside) && (
        <div className="flex items-center justify-between gap-3">
          {title && <h2 className="m-0 text-lg font-medium leading-6 text-ink">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

function Chip({ children, tone = "neutral" }) {
  const tones = {
    neutral: "bg-surface-container text-ink-secondary",
    accent: "bg-accent-container text-on-accent-container",
    error: "bg-error-container text-on-error-container",
  };
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[13px] font-medium ${tones[tone]}`}>{children}</span>;
}

// ---- list -----------------------------------------------------------------

function RequestList({ onOpen }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    listRequests()
      .then((r) => setRows(r.requests))
      .catch((e) => setError(e.message));
  }, []);
  if (error) return <p className="text-error">Não foi possível carregar: {error}</p>;
  if (!rows) return <p className="text-ink-secondary">Carregando…</p>;
  if (rows.length === 0) return <p className="text-ink-secondary">Nenhuma solicitação ainda.</p>;
  return (
    <div className="overflow-x-auto rounded-card border border-outline-variant bg-surface">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="text-[13px] text-ink-secondary">
            {["Recebida", "Nome", "CNPJ", "Valor", "Análise", "Nota", "Alertas"].map((h) => (
              <th key={h} scope="col" className="border-b border-border px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="cursor-pointer hover:bg-surface-hover" onClick={() => onOpen(r.id)}>
              <td className="border-b border-border px-3 py-2.5">{when(r.created_at)}</td>
              <td className="border-b border-border px-3 py-2.5">
                <button type="button" className="text-left font-medium text-accent underline-offset-2 hover:underline" onClick={() => onOpen(r.id)}>
                  {r.name || "—"}
                </button>
              </td>
              <td className="border-b border-border px-3 py-2.5">{r.cnpj || "—"}</td>
              <td className="border-b border-border px-3 py-2.5">{r.loan_amount ? `R$ ${r.loan_amount}` : "—"}</td>
              <td className="border-b border-border px-3 py-2.5">{STATUS[r.status] ?? r.status}</td>
              <td className="border-b border-border px-3 py-2.5 font-medium">
                {r.overall_0_100 ?? "—"}
                {r.overall_0_100 !== null && r.complete === false ? <span className="font-normal text-ink-secondary"> (incompleta)</span> : null}
              </td>
              <td className="border-b border-border px-3 py-2.5">{r.flags ? <Chip tone="error">{r.flags}</Chip> : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---- detail: score and factors ---------------------------------------------

function ScoreCard({ score }) {
  const dims = Object.entries(score.dimensions).map(([key, d]) => ({ key, label: d.label, score: d.score_0_100 }));
  const overall = score.overall_0_100;
  return (
    <Card title="Nota da análise">
      <div className="flex items-end gap-3">
        <span className="text-6xl font-semibold leading-none text-ink">{overall ?? "—"}</span>
        <span className="mb-1 text-lg text-ink-secondary">/ 100</span>
      </div>
      {overall !== null && (
        <div role="meter" aria-valuenow={overall} aria-valuemin={0} aria-valuemax={100} aria-label="Nota da análise">
          <MeterTrack percent={overall} fillColor="var(--accent)" trackColor="var(--accent-container)" height="14px" />
        </div>
      )}
      <p className="m-0 text-sm text-ink-secondary">
        {score.complete
          ? `Calculada com ${Math.round(score.completeness * 100)}% dos fatores.`
          : `Análise incompleta: só ${Math.round(score.completeness * 100)}% dos fatores têm dados.`}{" "}
        Fatores sem dados ficam fora da média. A nota orienta a conversa com a pessoa; não decide o crédito.
      </p>
      <DimensionBars dimensions={dims} />
      {score.reasons.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-[15px] font-medium text-ink">Principais razões</h3>
          <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-sm leading-5 text-ink">
            {score.reasons.map((r) => (
              <li key={r.factor}>
                <strong className="font-medium">
                  {r.factor} {r.label} ({r.score}/5):
                </strong>{" "}
                {r.evidence}
              </li>
            ))}
          </ol>
        </div>
      )}
    </Card>
  );
}

function OverrideForm({ factor, levels, onSave, onCancel }) {
  // D2 is picked from the team's level descriptions; other factors take 0–5.
  const options = levels ?? [0, 1, 2, 3, 4, 5].map((n) => ({ score: n, label: String(n) }));
  const [score, setScore] = useState(
    factor.score === null ? "" : String(options.some((o) => o.score === factor.score) ? factor.score : Math.round(factor.score)),
  );
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave(score === "auto" ? null : Number(score), reason);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 flex flex-col gap-2 rounded-option bg-surface-container p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm" htmlFor={`ov-${factor.key}`}>
          Nota
        </label>
        <select
          id={`ov-${factor.key}`}
          value={score}
          onChange={(e) => setScore(e.target.value)}
          className="min-h-[40px] max-w-full rounded-field border border-outline bg-surface px-2"
        >
          <option value="" disabled>
            Escolha
          </option>
          {options.map((o) => (
            <option key={o.score} value={o.score}>
              {levels ? `${String(o.score).replace(".", ",")} – ${o.label}` : o.label}
            </option>
          ))}
          {factor.override && <option value="auto">Voltar ao automático</option>}
        </select>
      </div>
      <textarea
        aria-label="Motivo da correção"
        placeholder="Motivo (obrigatório): o que você conferiu"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="min-h-[64px] rounded-field border border-outline bg-surface p-2 text-sm"
      />
      {error && <span className="text-[13px] text-error">{error}</span>}
      <div className="flex gap-2">
        <Button variant="tonal" onClick={save} disabled={busy || score === "" || reason.trim().length < 3}>
          Salvar correção
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

function FactorTable({ factors, d2Levels, onOverride }) {
  const [editing, setEditing] = useState(null);
  return (
    <Card title="Fatores (planilha da prefeitura, 0 a 5)">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="text-[13px] text-ink-secondary">
              {["Fator", "Nota", "Fonte", "Evidência", ""].map((h, i) => (
                <th key={i} scope="col" className="border-b border-border px-2 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(factors).map(([key, f]) => (
              <tr key={key} className="align-top">
                <td className="border-b border-border px-2 py-2.5">
                  <strong className="font-medium">{key}</strong> {f.label}
                </td>
                <td className="whitespace-nowrap border-b border-border px-2 py-2.5 font-medium">
                  {f.score === null ? <span className="font-normal text-ink-secondary">sem dado</span> : `${+f.score.toFixed(2)}/5`}
                  {f.override && (
                    <span className="block text-[12px] font-normal text-ink-secondary">
                      automático: {f.automatic_score === null ? "sem dado" : +f.automatic_score.toFixed(2)}
                    </span>
                  )}
                </td>
                <td className="border-b border-border px-2 py-2.5">
                  <Chip tone={f.override ? "accent" : "neutral"}>{f.override ? "Analista" : SOURCE[f.source] ?? f.source}</Chip>
                </td>
                <td className="border-b border-border px-2 py-2.5 leading-5">
                  {f.evidence ?? <span className="text-ink-secondary">{f.missing_reason}</span>}
                  {f.override && <span className="mt-1 block text-ink-secondary">Correção: {f.override.reason}</span>}
                  {editing === key && (
                    <OverrideForm
                      factor={{ ...f, key }}
                      levels={key === "D2" ? d2Levels : null}
                      onCancel={() => setEditing(null)}
                      onSave={async (score, reason) => {
                        await onOverride(key, score, reason);
                        setEditing(null);
                      }}
                    />
                  )}
                </td>
                <td className="border-b border-border px-2 py-2.5">
                  {editing !== key && (
                    <Button variant="secondary" className="min-h-[36px] px-2 text-sm" onClick={() => setEditing(key)}>
                      {key === "D2" && f.score === null ? "Avaliar" : "Corrigir"}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ---- detail: CNPJ and statement ----------------------------------------------

function CnpjCard({ cnpj, error, description }) {
  if (!cnpj) return <Card title="CNPJ">{<p className="m-0 text-sm text-ink-secondary">{error ?? "Não consultado."}</p>}</Card>;
  return (
    <Card title="CNPJ (Receita Federal)" aside={<Chip>{cnpj.fonte === "demo" ? "dados fictícios" : cnpj.fonte}</Chip>}>
      {description?.resumo && (
        <p className="m-0 text-sm leading-5 text-ink">
          {description.resumo}{" "}
          {description.fonte === "llm" && (
            <span className="text-[12px] text-ink-muted">(sugestão automática em 1ª pessoa, a partir das atividades do CNPJ)</span>
          )}
        </p>
      )}
      <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {[
          ["Razão social", cnpj.razao_social],
          ["Nome fantasia", cnpj.nome_fantasia || "—"],
          ["Situação", `${cnpj.situacao}${cnpj.situacao_motivo && cnpj.situacao !== "ATIVA" ? ` (${cnpj.situacao_motivo})` : ""}`],
          ["Início da atividade", isoToDate(cnpj.data_inicio_atividade)],
          ["MEI", cnpj.mei ? "Sim" : "Não"],
          ["Município", `${cnpj.municipio}/${cnpj.uf} · ${cnpj.bairro ?? ""}`],
          ["CNAE principal", `${cnpj.cnae_principal?.codigo} ${cnpj.cnae_principal?.descricao}`],
          ["CNAEs secundários", (cnpj.cnaes_secundarios ?? []).map((c) => c.descricao).join("; ") || "—"],
        ].map(([k, v]) => (
          <div key={k} className="flex flex-col">
            <dt className="text-[13px] text-ink-secondary">{k}</dt>
            <dd className="m-0 text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="m-0 text-[12px] text-ink-muted">Consultado em {when(cnpj.consultado_em)}. Dados abertos da Receita, com até ~30 dias de atraso.</p>
    </Card>
  );
}

// Public online presence, read through Apify (server/src/social.ts): the
// business's Instagram (D2) and its Google Maps place (D1 evidence).
function SocialCard({ social }) {
  if (!social) return null;
  const ig = social.instagram;
  const place = social.place;
  if (!ig && !place && !social.instagram_error && !social.place_error) return null;
  const days = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 86400000));
  return (
    <Card title="Presença online">
      {ig ? (
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <a href={ig.url} target="_blank" rel="noreferrer" className="font-medium text-accent underline-offset-2 hover:underline">
              @{ig.handle}
            </a>
            <span className="text-ink-secondary">
              {ig.full_name ?? ""} {ig.business_account ? "· conta comercial" : ""} {ig.category ? `· ${ig.category}` : ""}
            </span>
            {ig.fonte === "demo" && <Chip>perfil fictício</Chip>}
          </div>
          <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4">
            {[
              ["Seguidores", (ig.followers ?? 0).toLocaleString("pt-BR")],
              ["Posts (total)", (ig.posts_count ?? 0).toLocaleString("pt-BR")],
              ["Posts nas últimas 4 semanas", ig.posts_last_28_days],
              ["Engajamento médio", ig.engagement_pct === null ? "—" : `${String(ig.engagement_pct).replace(".", ",")}%`],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-col">
                <dt className="text-[13px] text-ink-secondary">{k}</dt>
                <dd className="m-0 font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          {ig.posts?.length > 0 && (
            <p className="m-0 text-[13px] text-ink-secondary">
              Últimos posts:{" "}
              {ig.posts.slice(0, 8).map((p, i) => (
                <span key={i}>
                  {i ? " · " : ""}
                  há {days(p.date)} dia(s) ({p.likes ?? "?"} curtidas)
                </span>
              ))}
            </p>
          )}
          <p className="m-0 text-[12px] text-ink-muted">
            Dados públicos do perfil, consultados em {when(ig.consultado_em)}. Engajamento = curtidas + comentários por post ÷
            seguidores; não entra na nota.
          </p>
        </div>
      ) : (
        social.instagram_error && <p className="m-0 text-sm text-ink-secondary">Instagram: {social.instagram_error}</p>
      )}
      {place ? (
        <div className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
          <span>
            <strong className="font-medium">Google Maps:</strong>{" "}
            <a href={place.url} target="_blank" rel="noreferrer" className="text-accent underline-offset-2 hover:underline">
              {place.name}
            </a>{" "}
            <span className="text-ink-secondary">
              {place.category ? `· ${place.category}` : ""} {place.rating ? `· nota ${place.rating} (${place.reviews} avaliações)` : ""}
            </span>
          </span>
          <span className="text-[13px] text-ink-secondary">
            {place.address}
            {place.permanently_closed ? " · fechado definitivamente" : place.temporarily_closed ? " · fechado temporariamente" : ""}
            {place.como === "busca" ? " · encontrado pela busca do nome fantasia, conferir se é o mesmo negócio" : ""}
          </span>
        </div>
      ) : (
        social.place_error && <p className="m-0 text-sm text-ink-secondary">Google Maps: {social.place_error}</p>
      )}
    </Card>
  );
}

function StatementCard({ statement, uploads, categories, onRetag }) {
  const stats = statement.stats ?? {};
  const [filter, setFilter] = useState("despesa_pessoal");
  const txs = statement.transactions ?? [];
  const shown = useMemo(
    () => (filter === "todos" ? txs : txs.filter((t) => t.categoria === filter)),
    [txs, filter],
  );
  const counts = useMemo(() => txs.reduce((acc, t) => ({ ...acc, [t.categoria]: (acc[t.categoria] ?? 0) + 1 }), {}), [txs]);
  const statementUploads = uploads.filter((u) => u.field_id === "bank_statement_files");

  return (
    <Card title="Extrato">
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
        {statement.files.map((f) => {
          const up = statementUploads.find((u) => u.id === f.upload_id);
          return (
            <li key={f.upload_id} className="flex flex-wrap items-center gap-2">
              <IconFile className="text-accent" />
              <a href={fileUrl(f.upload_id)} className="text-accent underline-offset-2 hover:underline">
                {up?.filename ?? f.filename}
              </a>
              <span className="text-ink-secondary">
                {[f.format?.toUpperCase(), f.bank, `${f.n_transactions} lançamentos`, `leitura: ${f.method}`].filter(Boolean).join(" · ")}
              </span>
              {f.status !== "ok" && <Chip tone="error">{f.status}</Chip>}
            </li>
          );
        })}
        {statement.files.length === 0 && <li className="text-ink-secondary">Nenhum extrato anexado.</li>}
      </ul>
      <div className="flex flex-wrap gap-2">
        {statement.coverage.map((c) => (
          <Chip key={c.month} tone={c.covered ? "accent" : "error"}>
            {c.covered ? "✓" : "falta"} {c.label}
          </Chip>
        ))}
      </div>
      {statement.warnings.length > 0 && (
        <p className="m-0 text-[13px] text-ink-secondary">{statement.warnings.join(" ")}</p>
      )}

      {stats.disponivel && (
        <>
          <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
            {[
              ["Vendas/mês (média)", brl(stats.vendas_media_mensal)],
              ["Saídas do negócio/mês", brl(stats.saidas_negocio_media_mensal)],
              ["Sobra/mês", brl(stats.sobra_media_mensal)],
              [`Saldo médio${stats.saldo_medio_fonte ? ` (${stats.saldo_medio_fonte})` : ""}`, brl(stats.saldo_medio)],
              ["Retiradas p/ titular", `${brl(stats.retiradas_total)} em ${stats.meses_com_retirada} mês(es)`],
              ["Gastos pessoais (informativo)", `${stats.despesas_pessoais_por_mes}/mês · ${brl(stats.despesas_pessoais_total)}`],
              ["Semanas sem venda", `${stats.semanas_sem_venda} de ${stats.n_semanas}`],
              ["DAS pagos", `${stats.meses_com_das} de ${stats.meses.length} meses`],
              ["Parcelas de empréstimo", brl(stats.parcelas_emprestimo_total)],
              ["Variação semanal (CV)", stats.cv_semanal_vendas ?? "—"],
              [
                "Meses p/ pagar com folga*",
                stats.meses_pagamento_saudavel ?? "—",
              ],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-col">
                <dt className="text-[13px] text-ink-secondary">{k}</dt>
                <dd className="m-0 font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="m-0 text-[12px] text-ink-muted">
            * Informativo: valor pedido ÷ 30% da sobra média mensal, sem juros. Não é decisão de crédito.
          </p>
          {statement.flows?.disponivel && (
            <div className="flex flex-col gap-1">
              <FlowsChart flows={statement.flows} title="Entradas e saídas (o que a pessoa viu no formulário)" />
              <p className="m-0 text-[13px] text-ink-secondary">{growthSentence(statement.flows)}</p>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-right text-sm">
              <thead>
                <tr className="text-[13px] text-ink-secondary">
                  {["Mês", "Entradas", "Vendas", "Saídas", "Retiradas", "Pessoais (qtd)", "Saldo médio"].map((h, i) => (
                    <th key={h} scope="col" className={`border-b border-border px-2 py-1.5 font-medium ${i === 0 ? "text-left" : ""}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {stats.por_mes.map((m) => (
                  <tr key={m.mes}>
                    <td className="border-b border-border px-2 py-1.5 text-left">{m.rotulo}</td>
                    <td className="border-b border-border px-2 py-1.5">{brl(m.entradas)}</td>
                    <td className="border-b border-border px-2 py-1.5">{brl(m.vendas)}</td>
                    <td className="border-b border-border px-2 py-1.5">{brl(m.saidas)}</td>
                    <td className="border-b border-border px-2 py-1.5">{brl(m.retiradas)}</td>
                    <td className="border-b border-border px-2 py-1.5">{m.despesas_pessoais_qtd}</td>
                    <td className="border-b border-border px-2 py-1.5">{brl(m.saldo_medio)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {txs.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-[15px] font-medium text-ink">Lançamentos</h3>
            <select
              aria-label="Filtrar lançamentos"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="min-h-[36px] rounded-field border border-outline bg-surface px-2 text-sm"
            >
              <option value="todos">Todos ({txs.length})</option>
              {Object.entries(categories).map(([k, label]) => (
                <option key={k} value={k}>
                  {label} ({counts[k] ?? 0})
                </option>
              ))}
            </select>
            <span className="text-[13px] text-ink-secondary">Corrija a categoria de uma linha e a nota é recalculada.</span>
          </div>
          <div className="max-h-[420px] overflow-auto rounded-option border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 bg-surface">
                <tr className="text-[13px] text-ink-secondary">
                  {["Data", "Descrição", "Valor", "Categoria", "Por"].map((h) => (
                    <th key={h} scope="col" className="border-b border-border px-2 py-1.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, 300).map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap border-b border-border px-2 py-1">{isoToDate(t.date)}</td>
                    <td className="border-b border-border px-2 py-1">{t.description}</td>
                    <td className={`whitespace-nowrap border-b border-border px-2 py-1 text-right ${Number(t.amount) < 0 ? "text-ink" : "text-accent"}`}>
                      {brl(Number(t.amount))}
                    </td>
                    <td className="border-b border-border px-2 py-1">
                      <select
                        aria-label={`Categoria de ${t.description}`}
                        value={t.categoria}
                        onChange={(e) => onRetag(t.id, e.target.value)}
                        className="min-h-[32px] max-w-[13rem] rounded border border-outline-variant bg-surface px-1 text-sm"
                      >
                        {Object.entries(categories).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="border-b border-border px-2 py-1 text-[12px] text-ink-secondary">{FONTE[t.fonte] ?? t.fonte}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length > 300 && <p className="m-2 text-[13px] text-ink-secondary">Mostrando 300 de {shown.length}.</p>}
          </div>
        </div>
      )}
    </Card>
  );
}

function AnswersCard({ answers, uploads }) {
  const files = Object.fromEntries(uploads.map((u) => [u.id, u]));
  const rows = FIELDS.filter((f) => f.type !== "data" && isFieldVisible(f, answers) && answers[f.id] !== undefined);
  return (
    <Card title="Respostas">
      <p className="m-0 text-[13px] text-ink-secondary">A seção “Sobre você” serve para identificação e monitoramento de equidade; não entra na nota.</p>
      <table className="w-full border-collapse text-left text-sm">
        <tbody>
          {rows.map((f) => (
            <tr key={f.id} className="align-top">
              <th scope="row" className="w-[34%] border-b border-border py-2 pr-3 font-normal text-ink-secondary">
                {f.reviewLabel ?? f.label}
              </th>
              <td className="whitespace-pre-line break-words border-b border-border py-2 text-ink">
                {f.type === "file" || f.type === "statement"
                  ? (answers[f.id] ?? []).map((x) => (
                      <a key={x.id} href={fileUrl(x.id)} className="block text-accent underline-offset-2 hover:underline">
                        {files[x.id]?.filename ?? x.filename}
                      </a>
                    ))
                  : displayAnswer(f, answers[f.id]) ?? "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

// ---- detail ----------------------------------------------------------------

function RequestDetail({ id, onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => getRequest(id).then(setData).catch((e) => setError(e.message)), [id]);
  useEffect(() => {
    load();
  }, [load]);
  // While the analysis runs (local model), check again every few seconds.
  const running = data?.analysis?.status === "running" || (data && !data.analysis);
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [running, load]);

  if (error) return <p className="text-error">Não foi possível carregar: {error}</p>;
  if (!data) return <p className="text-ink-secondary">Carregando…</p>;
  const a = data.answers;
  const analysis = data.analysis;
  const result = analysis?.result;

  async function onOverride(factor, score, reason) {
    await overrideFactor(id, { factor, score, reason });
    await load();
  }
  async function onRetag(txId, category) {
    await retagTransaction(id, txId, category);
    await load();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" className="-ml-3" onClick={onBack}>
          <IconBack /> Solicitações
        </Button>
        <div className="mr-auto flex flex-col">
          <h1 className="m-0 text-[24px] font-medium leading-8 text-accent">{a.full_name}</h1>
          <span className="text-sm text-ink-secondary">
            CNPJ {a.cnpj} · pede R$ {a.loan_amount} · recebida {when(data.created_at)}
          </span>
        </div>
        <Button
          variant="outlined"
          onClick={async () => {
            await reanalyse(id);
            load();
          }}
          disabled={running}
        >
          {running ? "Analisando…" : "Reanalisar"}
        </Button>
      </div>

      {running && (
        <Card>
          <p className="m-0 text-sm text-ink-secondary">
            Analisando: consulta ao CNPJ, leitura do extrato e classificação dos lançamentos com o modelo local. Pode levar
            um ou dois minutos.
          </p>
        </Card>
      )}
      {analysis?.status === "error" && (
        <Card>
          <p className="m-0 text-sm text-error">A análise falhou: {analysis.error}</p>
        </Card>
      )}

      {result && (
        <>
          {result.flags.length > 0 && (
            <div role="alert" className="flex flex-col gap-1 rounded-card bg-error-container p-4 text-on-error-container">
              {result.flags.map((f) => (
                <span key={f} className="flex items-start gap-2 text-sm">
                  <IconAlert className="mt-0.5 shrink-0 text-error" /> {f}
                </span>
              ))}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <ScoreCard score={result.score} />
            <div className="flex flex-col gap-4">
              {result.summary && (
                <Card title="Leitura do extrato" aside={<Chip>gerado automaticamente · {analysis.llm_model}</Chip>}>
                  <p className="m-0 text-sm leading-6 text-ink">{result.summary.resumo}</p>
                  {result.summary.pontos_de_atencao.length > 0 && (
                    <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm text-ink">
                      {result.summary.pontos_de_atencao.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  )}
                </Card>
              )}
              <CnpjCard cnpj={result.cnpj} error={result.cnpj_error} description={result.cnpj_descricao} />
            </div>
          </div>
          <FactorTable factors={result.score.factors} d2Levels={data.d2_levels} onOverride={onOverride} />
          <SocialCard social={result.social} />
          <StatementCard statement={result.statement} uploads={data.uploads} categories={data.categories} onRetag={onRetag} />
        </>
      )}
      <AnswersCard answers={a} uploads={data.uploads} />
    </div>
  );
}

export default function AnalystScreen() {
  const params = new URLSearchParams(window.location.search);
  const [openId, setOpenId] = useState(params.get("id"));
  const [model, setModel] = useState(null);
  useEffect(() => {
    llmStatus().then(setModel).catch(() => setModel(null));
  }, []);

  function open(id) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("id", id);
    else url.searchParams.delete("id");
    window.history.pushState({}, "", url.pathname + url.search); // no credentials from the URL
    setOpenId(id);
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    const onPop = () => setOpenId(new URLSearchParams(window.location.search).get("id"));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return (
    <AppShell wide>
      <div className="flex flex-col gap-4 px-5 pb-10 pt-6 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-medium uppercase tracking-[.5px] text-ink-secondary">Painel do analista</span>
          {model && (
            <Chip tone={model.available ? "accent" : "neutral"}>
              Modelo local {model.model}: {model.available ? "disponível" : "indisponível (só regras)"}
            </Chip>
          )}
        </div>
        {openId ? <RequestDetail id={openId} onBack={() => open(null)} /> : <RequestList onOpen={open} />}
      </div>
    </AppShell>
  );
}
