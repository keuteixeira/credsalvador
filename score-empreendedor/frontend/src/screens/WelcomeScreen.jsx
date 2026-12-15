import { useState } from "react";
import AppShell from "../components/AppShell.jsx";
import Button from "../components/Button.jsx";
import { IconMoney, IconStore, IconTool } from "../components/Icons.jsx";
import PrivacyNotice, { allConsented } from "../components/PrivacyNotice.jsx";

const HIGHLIGHTS = [
  { Icon: IconMoney, title: "Até R$ 5.000", text: "O valor é a soma dos itens que você precisa comprar." },
  {
    Icon: IconTool,
    title: "Para investir em bens",
    text:
      "O crédito é vinculado à compra de bens para o seu negócio. Não financia insumos, matéria-prima, " +
      "dívidas nem despesas pessoais.",
  },
  {
    Icon: IconStore,
    title: "Para negócios formalizados",
    text: "O negócio precisa ter CNPJ ativo e conta bancária jurídica (conta PJ) em nome do CNPJ.",
  },
];

const BRING = [
  "Seu CPF e o CNPJ do negócio",
  "A lista do que você quer comprar, com preços",
  "Extrato dos últimos 3 meses da conta PJ (PDF, OFX, CSV, planilha ou Open Finance)",
  "Seus custos e preços de venda",
  "Links ou fotos dos locais onde você vende",
];

export default function WelcomeScreen({ onStart }) {
  // The privacy checkboxes start unticked and gate the start button. Pressing it before ticking
  // both marks the missing ones in red.
  const [consents, setConsents] = useState({});
  const [showErrors, setShowErrors] = useState(false);

  function handleStart() {
    if (allConsented(consents)) {
      onStart();
      return;
    }
    setShowErrors(true);
    requestAnimationFrame(() => {
      const first = document.querySelector("[data-missing]");
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
      first?.querySelector("input")?.focus({ preventScroll: true });
    });
  }
  return (
    <AppShell
      footer={
        <Button className="flex-1 sm:flex-none sm:px-10" onClick={handleStart}>
          Começar solicitação
        </Button>
      }
    >
      <div className="flex flex-col gap-6 px-5 pb-8 pt-7 sm:gap-8 sm:px-8 sm:pt-12">
        <div className="flex flex-col gap-3">
          <span className="self-start rounded-lg bg-rose-container px-3 py-1.5 text-xs font-medium tracking-[.5px] text-on-rose-container">
            Microcrédito municipal
          </span>
          <h1 className="m-0 text-[30px] font-medium leading-[38px] text-accent sm:text-[40px] sm:leading-[48px]">
            Crédito para investir no seu negócio
          </h1>
          <p className="m-0 text-base leading-6 text-ink-secondary">
            O CredSalvador é um crédito de até R$ 5.000 para microempreendedores de Salvador comprarem
            bens para o negócio, como máquinas, equipamentos, ferramentas e utensílios.
          </p>
        </div>

        <ul className="m-0 flex list-none flex-col rounded-card bg-surface-container px-4 py-2 sm:px-6">
          {HIGHLIGHTS.map(({ Icon, title, text }, i) => (
            <li
              key={title}
              className={`flex items-start gap-4 py-3.5 ${i < HIGHLIGHTS.length - 1 ? "border-b border-border" : ""}`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-container text-accent">
                <Icon />
              </span>
              <span className="flex flex-col gap-0.5">
                <strong className="text-base font-medium leading-[22px]">{title}</strong>
                <span className="text-sm leading-5 text-ink-secondary">{text}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className="flex flex-col gap-2.5">
          <h2 className="m-0 text-lg font-medium leading-6">Tenha em mãos</h2>
          <ul className="m-0 flex flex-col gap-1.5 pl-[22px] text-[15px] leading-[22px]">
            {BRING.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <p className="m-0 text-sm leading-5 text-ink-secondary">
          Leva cerca de 20 minutos. Nas perguntas sobre o negócio não existe resposta certa: escolha a
          opção que mais se parece com o que você faz hoje. Um especialista do programa revisa sua
          solicitação antes de qualquer decisão sobre crédito.
        </p>

        <PrivacyNotice consents={consents} onConsentsChange={setConsents} showErrors={showErrors} />
      </div>
    </AppShell>
  );
}
