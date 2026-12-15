import AppShell from "../components/AppShell.jsx";
import Button from "../components/Button.jsx";
import { IconAlert } from "../components/Icons.jsx";

// "Não conseguimos enviar": the request was not stored (offline, server down).
// The answers and attachments are kept; the applicant can try again now or go
// back to the review.
export default function FailureScreen({ sending, onRetry, onBack }) {
  return (
    <AppShell
      footer={
        <>
          <Button variant="secondary" className="-ml-4 mr-auto" onClick={onBack} disabled={sending}>
            Voltar à revisão
          </Button>
          <Button onClick={onRetry} disabled={sending}>
            {sending ? "Enviando…" : "Tentar de novo"}
          </Button>
        </>
      }
    >
      <div className="mx-auto flex max-w-xl flex-col items-center gap-5 px-6 pb-8 pt-14 text-center">
        <span className="flex h-[88px] w-[88px] items-center justify-center rounded-full bg-error-container text-error">
          <IconAlert width="44" height="44" />
        </span>
        <h1 className="m-0 text-[28px] font-medium leading-9 text-accent">Não conseguimos enviar sua solicitação</h1>
        <p className="m-0 text-base leading-6 text-ink-secondary">
          Pode ser a conexão com a internet. Suas respostas e arquivos continuam aqui: tente de novo em alguns
          instantes. Se o problema continuar, fale com a equipe do CredSalvador.
        </p>
      </div>
    </AppShell>
  );
}
