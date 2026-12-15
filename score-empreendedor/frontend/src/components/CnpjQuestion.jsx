import { useEffect, useRef, useState } from "react";
import { describeCnpj, lookupCnpj } from "../api.js";
import { cnpjStatusProblem, isValidCNPJ, isoToDate } from "../scoring/intake.js";
import TextQuestion from "./TextQuestion.jsx";
import { IconAlert, IconStore } from "./Icons.jsx";

// B1 with the Receita lookup: once the CNPJ is valid, its public data is
// fetched (backend /cnpj) and kept in `cnpj_info`, shown as a card for the
// applicant to recognise their business. The registered activity (CNAE) then
// feeds the B2 confirmation ("A atividade registrada… é o que você faz?").
// Only once the applicant answers Sim or Em parte is the description
// pre-filled: first with the CNAE text, then with the local model's
// plain-words, first-person version (backend /cnpj/{cnpj}/descricao), unless
// they already edited it. On Não nothing is generated and an untouched
// pre-fill is cleared, so they describe the business themselves.
//
// Lookup down or CNPJ not found: the form carries on (the analyst sees "não
// verificado"); a CNPJ that isn't ATIVA blocks the step (cnpj_info.validate).

const digits = (v) => String(v ?? "").replace(/\D/g, "");

// Official gov.br pages (checked Dec 2026). The CPF isn't a CNPJ: a MEI finds
// their CNPJ by logging in with the CPF (gov.br account), and someone without
// one can open a MEI for free the same way.
const CCMEI_URL = "https://www.gov.br/empresas-e-negocios/pt-br/empreendedor/servicos-para-mei/emissao-de-comprovante-ccmei";
const PORTAL_URL = "https://www.gov.br/empreendedor";

function CnpjHelp({ open = false }) {
  const link = "font-medium text-accent underline underline-offset-2";
  return (
    <details open={open} className="rounded-option bg-surface-container px-4 py-3 text-sm leading-5 text-ink">
      <summary className="cursor-pointer font-medium text-accent">Não sei meu CNPJ / ainda não tenho CNPJ</summary>
      <div className="mt-2 flex flex-col gap-2">
        <p className="m-0">
          <strong className="font-medium">Se você é MEI</strong>, encontre o seu CNPJ usando o seu CPF: entre com a
          sua conta gov.br no{" "}
          <a className={link} href={CCMEI_URL} target="_blank" rel="noreferrer">
            Certificado do MEI (CCMEI)
          </a>{" "}
          ou no app MEI. O número aparece no certificado.
        </p>
        <p className="m-0">
          <strong className="font-medium">Se ainda não tem CNPJ</strong>, dá para abrir um MEI de graça com o seu CPF, no{" "}
          <a className={link} href={PORTAL_URL} target="_blank" rel="noreferrer">
            Portal do Empreendedor
          </a>{" "}
          (opção “Formalize-se”), e depois voltar aqui. O SAC do Empreendedor ajuda nos dois casos.
        </p>
        <p className="m-0 text-[13px] text-ink-secondary">O CPF não serve no lugar do CNPJ: o crédito é para o negócio.</p>
      </div>
    </details>
  );
}

function summary(data) {
  return {
    status: "ok",
    cnpj: data.cnpj,
    razao_social: data.razao_social,
    nome_fantasia: data.nome_fantasia,
    situacao: data.situacao,
    situacao_motivo: data.situacao_motivo,
    situacao_data: data.situacao_data,
    data_inicio_atividade: data.data_inicio_atividade,
    cnae_principal: data.cnae_principal,
    cnaes_secundarios: data.cnaes_secundarios,
    mei: data.mei,
    municipio: data.municipio,
    uf: data.uf,
  };
}

export default function CnpjQuestion({ field, value, onChange, answers, setAnswer }) {
  const [loading, setLoading] = useState(false);
  const info = answers.cnpj_info;
  const cnpj = digits(value);
  const valid = isValidCNPJ(value);

  useEffect(() => {
    if (!valid) {
      if (info) setAnswer("cnpj_info", undefined);
      return undefined;
    }
    if (info?.cnpj === cnpj) return undefined;
    let cancelled = false;
    setLoading(true);
    lookupCnpj(cnpj)
      .then((data) => {
        if (cancelled) return;
        setAnswer("cnpj_info", summary(data));
      })
      .catch((err) => {
        if (!cancelled) setAnswer("cnpj_info", { status: err.status === 404 ? "nao_encontrado" : "indisponivel", cnpj });
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cnpj, valid]);

  // The description follows the B2 answer (see the comment at the top).
  const described = useRef(new Set());
  const match = answers.cnae_match;
  useEffect(() => {
    if (info?.status !== "ok" || info.cnpj !== cnpj || cnpjStatusProblem(info)) return;
    const raw = info.cnae_principal?.descricao;
    const untouched = (current) => !String(current ?? "").trim() || current === raw || current === info.descricao;
    if (match === "nao") {
      setAnswer("products_services", (current) => (untouched(current) ? undefined : current));
      return;
    }
    if (match !== "sim" && match !== "em_parte") return;
    setAnswer("products_services", (current) => (String(current ?? "").trim() ? current : info.descricao ?? raw));
    if (info.descricao || described.current.has(cnpj)) return;
    described.current.add(cnpj);
    describeCnpj(cnpj)
      .then((d) => {
        if (d.fonte !== "llm") return;
        setAnswer("cnpj_info", (cur) => (cur?.cnpj === cnpj ? { ...cur, descricao: d.resumo } : cur));
        setAnswer("products_services", (current) => (untouched(current) ? d.resumo : current));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match, info?.cnpj, info?.status]);

  const problem = valid && info?.cnpj === cnpj ? cnpjStatusProblem(info) : null;
  const blocked = Boolean(problem);

  return (
    <div className="flex flex-col gap-3">
      <TextQuestion field={field} value={value} onChange={onChange} answers={answers} />
      {!(valid && info?.status === "ok") && <CnpjHelp />}
      {valid && loading && <p className="m-0 text-[13px] text-ink-secondary">Consultando o CNPJ na Receita Federal…</p>}
      {valid && !loading && info?.status === "ok" && info.cnpj === cnpj && (
        <div
          role="status"
          className={`flex items-start gap-3 rounded-card p-4 ${blocked ? "bg-error-container text-on-error-container" : "bg-surface-container"}`}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-container text-accent">
            <IconStore />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <strong className="text-base font-medium leading-[22px]">{info.nome_fantasia || info.razao_social}</strong>
            {info.nome_fantasia && <span className="text-[13px] text-ink-secondary">{info.razao_social}</span>}
            {info.descricao && (
              <span className="mt-1 text-sm leading-5 text-ink">
                <span className="text-ink-secondary">Sugestão de descrição, pelas atividades do CNPJ: </span>“{info.descricao}”
              </span>
            )}
            <span className="text-sm leading-5">
              {info.situacao}
              {info.mei ? " · MEI" : ""} · aberto em {isoToDate(info.data_inicio_atividade)} · {info.municipio}/{info.uf}
            </span>
            {problem && (
              <span role="alert" className="mt-1 flex items-start gap-1.5 text-sm leading-5">
                <IconAlert className="mt-0.5 shrink-0 text-error" />
                <span>
                  <strong className="block font-medium">{problem.title}</strong>
                  {problem.text}
                </span>
              </span>
            )}
          </span>
        </div>
      )}
      {problem?.help && <CnpjHelp open />}
      {valid && !loading && info?.status === "nao_encontrado" && info.cnpj === cnpj && (
        <p className="m-0 flex items-start gap-1.5 text-[13px] leading-[18px] text-ink-secondary">
          <IconAlert className="mt-px shrink-0" />
          <span>
            Não encontramos este CNPJ na base da Receita. Confira o número. Se o CNPJ é recente, pode levar algumas
            semanas para aparecer: você pode continuar.
          </span>
        </p>
      )}
      {valid && !loading && info?.status === "indisponivel" && info.cnpj === cnpj && (
        <p className="m-0 text-[13px] leading-[18px] text-ink-secondary">
          Não conseguimos consultar o CNPJ agora. Você pode continuar; a equipe confere depois.
        </p>
      )}
    </div>
  );
}
