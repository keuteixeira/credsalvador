import { IconAlert, IconLock } from "./Icons.jsx";

// Aviso de privacidade (LGPD) da FASE DE TESTE, só para convidados. Rascunho a validar pelo
// jurídico da Prefeitura/SEMDEC antes do teste.
//
// Tudo o que o aviso afirma deve continuar verdadeiro para o deploy de teste:
// - hospedagem no Google Cloud, região São Paulo (southamerica-east1), sem acesso de fora do Brasil;
// - sem IA (LLM_DISABLED=1) e sem consulta a Instagram/Google Maps (sem APIFY_TOKEN);
// - sem consulta externa de CNPJ (CNPJ_OFFLINE=1: só os CNPJs fictícios de server/src/demo/cnpj_fixtures.json);
// - dados no disco do contêiner, apagados quando ele é desligado ou reiniciado;
// - RETENTION_HOURS=48 no deploy: server/src/retention.ts apaga o que tiver mais de 48 horas.
// Se alguma dessas coisas mudar, este texto muda junto.
export const PRIVACY_NOTICE_VERSION = "teste-2026-12-c";

const SECTIONS = [
  {
    title: "Quem é responsável pelos seus dados",
    body: [
      "A Prefeitura Municipal de Salvador, por meio da Secretaria Municipal de Desenvolvimento " +
        "Econômico, Emprego e Renda (SEMDEC), é a controladora dos dados. Encarregado de dados " +
        "(DPO): Cleiton Teixeira, cleiton.teixeira@salvador.ba.gov.br.",
      "A plataforma de teste é desenvolvida e operada pela Projects by IF, empresa contratada que " +
        "trata os dados apenas conforme as instruções da Prefeitura (operadora).",
    ],
  },
  {
    title: "Use só dados fictícios",
    body: [
      "Este teste não precisa de dados reais. Preencha o formulário com dados inventados: nome, " +
        "CPF, CNPJ, contatos e, principalmente, os extratos bancários. Não envie extratos, " +
        "documentos ou informações verdadeiras suas, do seu negócio ou de outras pessoas.",
      "Se algum dado real for enviado por engano, ele recebe a mesma proteção descrita aqui e é " +
        "apagado no mesmo prazo. Você também pode pedir que seja apagado antes, pelo contato do " +
        "encarregado.",
    ],
  },
  {
    title: "Para que usamos",
    body: [
      "Somente para testar este formulário do CredSalvador: ver se as perguntas são claras e se a " +
        "análise do negócio funciona. Nenhuma decisão de crédito será tomada com base neste " +
        "teste, e os dados não serão enviados a quem concede o crédito.",
    ],
  },
  {
    title: "Com base em quê",
    body: [
      "No seu consentimento (LGPD, art. 7º, I), dado ao marcar a caixa abaixo. Para a informação " +
        "de raça/cor, que é um dado sensível, o consentimento é específico (art. 11, I), e você " +
        "pode escolher \"Prefiro não responder\". Você pode retirar o consentimento a qualquer " +
        "momento pelo contato do encarregado.",
    ],
  },
  {
    title: "Quais dados coletamos",
    body: [
      "Sobre você: nome, CPF, data de nascimento, telefone, e-mail, gênero, raça/cor, estado " +
        "civil, escolaridade, cadastro no CadÚnico e benefícios sociais.",
      "Sobre o negócio: CNPJ, produtos e serviços, preços e custos, itens que quer comprar, valor " +
        "pedido, canais de venda e links.",
      "Extratos bancários da conta PJ. Eles podem trazer nomes e valores de outras pessoas, como " +
        "clientes e fornecedores. Esses dados recebem a mesma proteção.",
    ],
  },
  {
    title: "Consultas automáticas",
    body: [
      "Nesta fase de teste, nenhum dado sai do sistema para ser consultado em outro lugar: não " +
        "consultamos o CNPJ na Receita Federal, não usamos inteligência artificial para ler os " +
        "extratos e não consultamos Instagram nem Google Maps.",
      "O sistema calcula uma nota de maturidade do negócio. No teste, essa nota serve apenas " +
        "para avaliar a ferramenta e não decide nada. Você pode pedir que expliquemos como ela " +
        "foi calculada (art. 20).",
    ],
  },
  {
    title: "Onde ficam e quem acessa",
    body: [
      "Os dados ficam em servidores do Google Cloud em São Paulo. O Google presta o serviço de " +
        "hospedagem e não usa os dados para outros fins.",
      "Só a equipe do teste, da SEMDEC e da Projects by IF, acessa os dados, com senha, sob as " +
        "medidas de segurança e confidencialidade aplicáveis e de acordo com a lei brasileira.",
    ],
  },
  {
    title: "Por quanto tempo",
    body: [
      "Por no máximo 48 horas. Tudo o que você enviar é apagado automaticamente 48 horas " +
        "depois do envio, ou antes, se o sistema de teste for desligado ou reiniciado. Não " +
        "fazemos cópias.",
      "O Google Cloud guarda registros técnicos de acesso (como endereço IP e horário, sem as " +
        "suas respostas) por até 30 dias.",
    ],
  },
  {
    title: "Seus direitos",
    body: [
      "Você pode pedir para confirmar se temos seus dados, acessá-los, corrigi-los ou apagá-los, " +
        "saber com quem foram compartilhados e retirar seu consentimento (art. 18). Fale com o " +
        "encarregado pelo contato acima. Você também pode reclamar à Autoridade Nacional de " +
        "Proteção de Dados (ANPD).",
    ],
  },
  {
    title: "Se você não quiser participar",
    body: [
      "A participação é voluntária. Sem esses dados não é possível participar do teste, mas não " +
        "participar não afeta em nada o seu acesso ao CredSalvador.",
    ],
  },
];

export const CONSENTS = [
  {
    id: "privacy",
    text:
      "Li o aviso de privacidade e concordo em participar do teste, inclusive com o uso da " +
      "informação de raça/cor, se eu escolher informá-la.",
  },
  {
    id: "synthetic",
    text:
      "Vou usar só dados fictícios, inclusive nos extratos bancários, e não vou enviar dados reais " +
      "meus, do meu negócio ou de outras pessoas.",
  },
];

export const allConsented = (consents) => CONSENTS.every((c) => consents[c.id]);

// `consents` is { privacy, synthetic }; both start unticked and both are needed to start.
// `showErrors` marks the unticked ones in red after the applicant tries to start anyway.
export default function PrivacyNotice({ consents, onConsentsChange, showErrors = false }) {
  return (
    <div className="flex flex-col gap-3 rounded-option border border-outline-variant px-3.5 py-3">
      <div className="flex items-start gap-3">
        <IconLock className="mt-px shrink-0 text-ink-secondary" />
        <div className="flex flex-col gap-2 text-[13px] leading-[18px] text-ink-secondary">
          <p className="m-0">
            <strong className="font-medium text-ink">Este é um teste, só para convidados.</strong> Use
            apenas <strong className="font-medium text-ink">dados fictícios</strong>, inclusive nos
            extratos: não envie dados reais. Nenhuma decisão de crédito será tomada com base no teste.
            Os dados ficam em servidores do Google no Brasil e são apagados em até 48 horas.
          </p>
          <details className="group">
            <summary className="cursor-pointer font-medium text-accent underline underline-offset-2">
              Leia o aviso de privacidade completo
            </summary>
            <div className="mt-3 flex flex-col gap-3">
              {SECTIONS.map(({ title, body }) => (
                <section key={title} className="flex flex-col gap-1">
                  <h3 className="m-0 text-[13px] font-medium leading-[18px] text-ink">{title}</h3>
                  {body.map((text) => (
                    <p key={text.slice(0, 40)} className="m-0">
                      {text}
                    </p>
                  ))}
                </section>
              ))}
            </div>
          </details>
        </div>
      </div>
      {CONSENTS.map(({ id, text }) => {
        const missing = showErrors && !consents[id];
        return (
          <div key={id} data-missing={missing || undefined} className="flex flex-col gap-1">
            <label
              className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-option px-1 text-sm leading-5 text-ink ${
                missing ? "outline outline-2 outline-offset-2 outline-error" : ""
              }`}
            >
              <input
                type="checkbox"
                checked={Boolean(consents[id])}
                onChange={(e) => onConsentsChange({ ...consents, [id]: e.target.checked })}
                aria-invalid={missing || undefined}
                className="m-0 h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
              <span>{text}</span>
            </label>
            {missing && (
              <p role="alert" className="m-0 flex items-start gap-1.5 px-1 text-[13px] font-medium leading-[18px] text-error">
                <IconAlert className="mt-px shrink-0" />
                <span>Marque esta caixa para começar.</span>
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
