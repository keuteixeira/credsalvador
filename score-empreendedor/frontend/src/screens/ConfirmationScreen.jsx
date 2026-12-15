import DimensionBars from "../components/DimensionBars.jsx";
import MeterTrack from "../components/MeterTrack.jsx";
import Button from "../components/Button.jsx";
import AppShell from "../components/AppShell.jsx";
import { IconCheck } from "../components/Icons.jsx";
import { formatBRL, parseBRL } from "../scoring/intake.js";

// The preliminary score, broken down by area, like the old results screen but
// without credit bands: computed by the backend from the same rules the
// analyst sees (server/src/score/), with Marketing e vendas (D2) still with the
// analyst.
function PreliminaryScore({ score }) {
  const dims = Object.entries(score.dimensions).map(([key, d]) => ({ key, label: d.label, score: d.score_0_100 }));
  return (
    <section className="flex flex-col gap-4 self-stretch rounded-card border border-outline-variant bg-surface p-4 text-left sm:p-5">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-lg font-medium leading-6 text-ink">Sua nota preliminar</h2>
        <p className="m-0 text-[13px] leading-[18px] text-ink-secondary">
          Calculada com as suas respostas, os dados do CNPJ e o extrato. É um retrato do momento do seu negócio, não a
          decisão sobre o crédito.
        </p>
      </div>
      <div className="flex items-end gap-2">
        <span className="text-5xl font-semibold leading-none text-ink">{score.overall_0_100 ?? "—"}</span>
        <span className="mb-0.5 text-base text-ink-secondary">/ 100</span>
      </div>
      {score.overall_0_100 !== null && (
        <div role="meter" aria-valuenow={score.overall_0_100} aria-valuemin={0} aria-valuemax={100} aria-label="Nota preliminar">
          <MeterTrack percent={score.overall_0_100} fillColor="var(--accent)" trackColor="var(--accent-container)" height="12px" />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <h3 className="m-0 text-[15px] font-medium text-ink">Por área</h3>
        <DimensionBars dimensions={dims} emptyLabel="em análise" />
      </div>
      <p className="m-0 text-[13px] leading-[18px] text-ink-secondary">
        {score.pending?.length
          ? "Alguns pontos, como a sua presença digital, são avaliados pela equipe e podem mudar a nota. "
          : ""}
        A equipe do CredSalvador revisa tudo antes de qualquer decisão.
      </p>
    </section>
  );
}

// "Obrigado pela sua solicitação!", the canvas's last screen. Shown only after
// the request was stored (App sends it from the review screen; a failure goes
// to FailureScreen instead).
export default function ConfirmationScreen({ answers, score, onRestart }) {
  const requested = parseBRL(answers.loan_amount);

  return (
    <AppShell
      footer={
        <Button className="flex-1 sm:flex-none sm:px-10" onClick={onRestart}>
          Voltar ao início
        </Button>
      }
    >
      <div className="mx-auto flex max-w-xl flex-col items-center gap-5 px-6 pb-8 pt-14 text-center">
        <span className="flex h-[88px] w-[88px] items-center justify-center rounded-full bg-accent-container text-accent">
          <IconCheck />
        </span>
        <h1 className="m-0 text-[28px] font-medium leading-9 text-accent">Obrigado pela sua solicitação!</h1>
        <p className="m-0 text-base leading-6 text-ink-secondary">
          Recebemos suas informações. Nossa equipe vai analisar o seu pedido e você deve receber uma resposta em até
          [X dias úteis] pelo WhatsApp e e-mail informados.
        </p>
        <div className="flex flex-col gap-1 self-stretch rounded-card bg-surface-container p-4 text-left">
          <span className="text-[13px] leading-[18px] text-ink-secondary">Valor solicitado</span>
          <strong className="text-[22px] font-medium leading-7 text-ink">
            {Number.isNaN(requested) ? "—" : formatBRL(requested)}
          </strong>
        </div>
        {score && <PreliminaryScore score={score} />}
        <p className="m-0 text-sm leading-5 text-ink-secondary">
          Enquanto isso, conheça as trilhas de capacitação do Empreenda Salvador.
        </p>
      </div>
    </AppShell>
  );
}
