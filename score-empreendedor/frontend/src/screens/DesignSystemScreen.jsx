import { useEffect, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import Button from "../components/Button.jsx";
import Question from "../components/Question.jsx";
import ProgressHeader from "../components/ProgressHeader.jsx";
import { IconBack, IconEdit } from "../components/Icons.jsx";
import { cleanDecimal, maskBRLCents, isValidCPF, isValidBirthDate } from "../scoring/intake.js";

// Living design system for the Salvador frontend: every token and widget the
// request form uses, rendered with the real components. Open it at /?design.
// The written rules are in DESIGN_SYSTEM.md; keep the two in step.

const COLOR_GROUPS = [
  {
    title: "Superfícies e texto",
    tokens: [
      ["--page-plane", "Fundo da página"],
      ["--surface-1", "Cartões, campos, cabeçalho"],
      ["--surface-container", "Painéis condicionais"],
      ["--surface-hover", "Hover de opções"],
      ["--text-primary", "Texto principal"],
      ["--text-secondary", "Ajuda, legendas"],
      ["--text-muted", "Placeholder, desabilitado"],
      ["--border-hairline", "Divisórias"],
      ["--outline", "Borda de campo"],
      ["--outline-variant", "Borda de cartão"],
      ["--error", "Erro"],
    ],
  },
  {
    title: "Marca",
    tokens: [
      ["--accent", "Primária (azul-marinho)"],
      ["--accent-dark", "Primária, hover"],
      ["--accent-container", "Opção selecionada"],
      ["--on-accent-container", "Texto na opção selecionada"],
      ["--rose", "Secundária (rosa): progresso"],
      ["--rose-container", "Botão tonal, segmento ativo"],
      ["--on-rose-container", "Texto no rosa"],
    ],
  },
];

const TYPE_SCALE = [
  ["Título da etapa", "text-[26px] font-medium leading-8 text-accent", "Sobre você"],
  ["Pergunta", "text-base font-medium leading-6 text-ink", "Qual seu nome completo?"],
  ["Pergunta em painel", "text-[15px] font-medium leading-6 text-ink", "Quais?"],
  ["Corpo / resposta", "text-base leading-6 text-ink", "Ensino médio completo"],
  ["Ajuda", "text-[13px] leading-[18px] text-ink-secondary", "Por exemplo: 14/03/1985"],
  ["Número de destaque", "text-6xl font-semibold text-ink", "72"],
];

const SIM_NAO = [
  { value: "sim", label: "Sim" },
  { value: "nao", label: "Não" },
];

const F = {
  name: { id: "ds_name", label: "Campo de texto", type: "text", autoComplete: "name" },
  cpf: {
    id: "ds_cpf",
    label: "Com máscara (CPF)",
    type: "text",
    inputMode: "numeric",
    mask: "999.999.999-99",
    width: "half",
    validate: (v) => (isValidCPF(v) ? null : "Confira o CPF: o número não é válido."),
  },
  date: {
    id: "ds_date",
    label: "Data",
    type: "date",
    width: "half",
    help: "Digite ou toque no calendário. Por exemplo: 14/03/1985",
    validate: (v) => (isValidBirthDate(v) ? null : "Informe uma data válida no formato DD/MM/AAAA."),
  },
  money: {
    id: "ds_money",
    label: "Valor em reais",
    type: "text",
    inputMode: "numeric",
    prefix: "R$",
    placeholder: "0,00",
    transform: maskBRLCents,
    width: "half",
    help: "Os dígitos entram pela direita, como nos apps de banco.",
  },
  percent: {
    id: "ds_percent",
    label: "Percentual",
    type: "text",
    inputMode: "decimal",
    suffix: "%",
    placeholder: "0",
    transform: cleanDecimal,
    width: "half",
    optional: true,
  },
  error: {
    id: "ds_error",
    label: "Com erro",
    type: "text",
    showErrorWhileTyping: true,
    validate: () => "Mensagem de erro: diga o que corrigir, não só que está errado.",
  },
  multiline: { id: "ds_multi", label: "Texto longo", type: "text", multiline: true },
  radioShort: {
    id: "ds_radio_short",
    label: "Opções curtas (duas colunas a partir do tablet)",
    type: "single-select",
    options: [
      { value: "a", label: "Solteiro(a)" },
      { value: "b", label: "Casado(a)" },
      { value: "c", label: "União estável" },
      { value: "d", label: "Viúvo(a)" },
    ],
  },
  radioLong: {
    id: "ds_radio_long",
    label: "Opções longas (uma por linha)",
    type: "single-select",
    options: [
      { value: "1", label: "Eu não registro as entradas e saídas do meu negócio." },
      { value: "2", label: "Eu anoto algumas entradas e saídas, mas meus registros ficam incompletos." },
      { value: "3", label: "Eu registro e atualizo todas as entradas e saídas e uso os dados para decidir." },
      { value: "ns", label: "Não sei informar" },
    ],
  },
  segmented: {
    id: "ds_segmented",
    label: "Escolha entre dois caminhos",
    type: "single-select",
    variant: "segmented",
    options: [
      { value: "planilha", label: "Enviar planilha" },
      { value: "manual", label: "Preencher aqui" },
    ],
  },
  checkbox: {
    id: "ds_check",
    label: "Várias respostas",
    help: "Marque todas que se aplicam.",
    type: "multi-select",
    options: [
      { value: "bf", label: "Bolsa família" },
      { value: "bpc", label: "BPC" },
      { value: "gas", label: "Auxílio gás" },
      { value: "outros", label: "Outros" },
    ],
  },
  trigger: { id: "ds_trigger", label: "Pergunta que abre um painel", type: "single-select", options: SIM_NAO },
  file: {
    id: "ds_file",
    label: "Anexo",
    help: "PDF ou foto. Só o nome do arquivo é guardado.",
    type: "file",
    accept: ".pdf,image/*",
    buttonLabel: "Anexar arquivo",
  },
};

const GROUP = {
  type: "group",
  id: "ds_group",
  showIf: (a) => a.ds_trigger === "sim",
  fields: [F.file],
};

function Section({ title, children, note }) {
  return (
    <section className="flex flex-col gap-4 border-t border-border pt-8">
      <div>
        <h2 className="text-xl font-medium text-accent">{title}</h2>
        {note && <p className="mt-1 text-sm text-ink-secondary">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Swatch({ token, use }) {
  const [hex, setHex] = useState("");
  useEffect(() => {
    setHex(getComputedStyle(document.documentElement).getPropertyValue(token).trim());
  }, [token]);
  return (
    <li className="flex items-center gap-3">
      <span
        className="h-10 w-10 shrink-0 rounded-option border border-outline-variant"
        style={{ background: `var(${token})` }}
        aria-hidden="true"
      />
      <span className="min-w-0 text-sm">
        <code className="block truncate text-ink">{token}</code>
        <span className="block text-ink-secondary">
          {use} · {hex}
        </span>
      </span>
    </li>
  );
}

export default function DesignSystemScreen() {
  const [answers, setAnswers] = useState({ ds_radio_short: "a", ds_segmented: "manual", ds_trigger: "sim", ds_error: "x" });
  const setAnswer = (id, v) => setAnswers((a) => ({ ...a, [id]: v }));
  const field = (f) => <Question key={f.id} item={f} answers={answers} setAnswer={setAnswer} />;

  return (
    <AppShell wide progress={<ProgressHeader stepIndex={2} totalSteps={4} label="Barra de progresso" />}>
      <div className="flex flex-col gap-10 px-5 pb-16 pt-8 sm:px-8 sm:pt-12">
        <header>
          <p className="text-sm font-medium text-rose">CredSalvador · Score Empreendedor</p>
          <h1 className="mt-1 text-[28px] font-medium leading-9 text-accent">Design system</h1>
          <p className="mt-2 max-w-2xl text-ink-secondary">
            Tokens e componentes reais do formulário de solicitação. As regras estão em{" "}
            <code>frontend/DESIGN_SYSTEM.md</code>. Tema claro apenas, como no protótipo do canvas.
          </p>
        </header>

        <Section title="Cores">
          {COLOR_GROUPS.map((g) => (
            <div key={g.title}>
              <h3 className="mb-3 text-sm font-medium text-ink">{g.title}</h3>
              <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
                {g.tokens.map(([token, use]) => (
                  <Swatch key={token} token={token} use={use} />
                ))}
              </ul>
            </div>
          ))}
        </Section>

        <Section title="Tipografia" note="Roboto 400 / 500 / 700. Nada abaixo de 13px.">
          <dl className="m-0 flex flex-col gap-4">
            {TYPE_SCALE.map(([name, cls, sample]) => (
              <div key={name} className="grid grid-cols-1 gap-1 sm:grid-cols-[200px_1fr] sm:items-baseline">
                <dt className="text-[13px] text-ink-secondary">{name}</dt>
                <dd className={`m-0 ${cls}`}>{sample}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section title="Botões" note="Pílulas de 48px. Uma ação primária por tela.">
          <div className="flex flex-wrap items-center gap-3">
            <Button>Seguinte</Button>
            <Button disabled>Seguinte (desabilitado)</Button>
            <Button variant="tonal">Anexar extrato</Button>
            <Button variant="secondary">
              <IconBack />
              Voltar
            </Button>
            <Button variant="secondary">
              <IconEdit />
              Editar
            </Button>
          </div>
        </Section>

        <Section
          title="Campos de texto"
          note="Rótulo em cima, campo de 56px, ajuda ou erro embaixo. Campos lado a lado alinham pelo topo do campo."
        >
          <div className="grid grid-cols-1 gap-7 sm:grid-cols-2 sm:gap-x-8">
            {[F.name, F.cpf, F.date, F.money, F.percent, F.error, F.multiline].map(field)}
          </div>
        </Section>

        <Section title="Escolha única" note="A linha inteira (48px) é o alvo do toque.">
          <div className="grid grid-cols-1 gap-7 sm:grid-cols-2 sm:gap-x-8">
            {[F.radioShort, F.radioLong, F.segmented].map(field)}
          </div>
        </Section>

        <Section title="Várias respostas e painel condicional">
          <div className="grid grid-cols-1 gap-7 sm:grid-cols-2 sm:gap-x-8">
            {field(F.checkbox)}
            {field(F.trigger)}
            <Question item={GROUP} answers={answers} setAnswer={setAnswer} />
          </div>
        </Section>
      </div>
    </AppShell>
  );
}
