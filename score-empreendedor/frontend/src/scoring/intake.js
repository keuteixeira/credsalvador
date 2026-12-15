// Intake questions: sections A, B and C of the CredSalvador request prototype
// (Design canvas "CredSalvador – Protótipo de solicitação"), the reference for
// the whole form, with the changes agreed in the review of "CredSalvador:
// análises e propostas" (Dec 2026). Question codes (A1…C3) are the canvas's.
// Nothing here is scored: the score is computed on the backend
// (server/src/score/), from these answers, the CNPJ and the statement.
//
// Pure module (no React/DOM): masks, parsing and validation live here so they
// can be unit-tested and reused.

export const MAX_LOAN_AMOUNT = 5000;

// ---- formatting and validation helpers -------------------------------------

// Formats the digits of `value` into `pattern`, where "9" is a digit slot and
// every other character is a literal ("999.999.999-99").
export function maskDigits(value, pattern) {
  const digits = String(value ?? "").replace(/\D/g, "");
  let out = "";
  let i = 0;
  for (const ch of pattern) {
    if (i >= digits.length) break;
    if (ch === "9") out += digits[i++];
    else out += ch;
  }
  return out;
}

// Keeps only digits, "." and ",": a pt-BR amount as typed ("4.800,00").
export function cleanDecimal(value) {
  return String(value ?? "").replace(/[^\d.,]/g, "");
}

// Brazilian banking-app style amount entry: digits fill from the right, so
// typing 4 8 0 0 0 0 shows "4.800,00". Uses the platform's pt-BR formatter.
const BRL_NUMBER = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function maskBRLCents(value) {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (!digits) return "";
  return BRL_NUMBER.format(Number(digits) / 100);
}

// "4.800,00" -> 4800. Returns NaN for an empty or unreadable value.
export function parseBRL(value) {
  const s = String(value ?? "").trim();
  if (!s) return NaN;
  return parseFloat(s.replace(/\./g, "").replace(",", "."));
}

// "7/3/1985" -> "07/03/1985".
export function formatDateParts(value) {
  const [d = "", m = "", y = ""] = String(value ?? "").split("/");
  return `${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
}

// Bridges between the typed "DD/MM/AAAA" answer and the ISO "AAAA-MM-DD"
// value the phone's native date picker (<input type="date">) speaks.
// dateToISO returns "" for anything that isn't a real past date (31/02 too),
// since the native input would silently reject it.
export function dateToISO(value) {
  if (!isValidBirthDate(value)) return "";
  const [d, m, y] = String(value).split("/");
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

// What the typed box keeps from a keystroke, paste or browser autofill:
// "1985-03-14" (ISO autofill) and "7/3/1985" (no leading zeros) are converted
// as dates; anything else is treated as digits for the DD/MM/AAAA mask.
export function normalizeTypedDate(raw) {
  const text = String(raw ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return isoToDate(text);
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(text)) return formatDateParts(text);
  return maskDigits(text, "99/99/9999");
}

export function isoToDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

// Today as "AAAA-MM-DD" in local time (the picker's max).
export function todayISO() {
  const t = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}

export function formatBRL(n) {
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function checkDigit(digits, weights) {
  const sum = weights.reduce((acc, w, i) => acc + Number(digits[i]) * w, 0);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function isValidCPF(value) {
  const d = String(value ?? "").replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const d1 = checkDigit(d, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = checkDigit(d, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === Number(d[9]) && d2 === Number(d[10]);
}

export function isValidCNPJ(value) {
  const d = String(value ?? "").replace(/\D/g, "");
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const d1 = checkDigit(d, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = checkDigit(d, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === Number(d[12]) && d2 === Number(d[13]);
}

// Day/month/year as typed ("14/03/1985"; "7/3/1985" is accepted too):
// a real calendar date, between 1900 and today.
export function isValidBirthDate(value) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value ?? ""));
  if (!m) return false;
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return false;
  }
  return year >= 1900 && date <= new Date();
}

// Celular with DDD: "(71) 98765-4321", or "(71) 9876-5432" for the 8-digit
// numbers the canvas still accepts (open question on the canvas: Brazilian
// mobiles have 9 digits, 8 is a landline). A pasted "+55 71 …" or a trunk
// "0" in front ("071…") is dropped first, so it never shifts the DDD; more
// than 11 digits left over is shown as typed and fails validation instead of
// being cut into a different, valid-looking number.
export function phoneDigits(value) {
  let digits = String(value ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length > 11 && digits.startsWith("55")) digits = digits.slice(2);
  return digits;
}

export function maskPhone(value) {
  const digits = phoneDigits(value);
  if (digits.length > 11) return digits;
  return maskDigits(digits, digits.length > 10 ? "(99) 99999-9999" : "(99) 9999-9999");
}

// DDDs run 11–99: neither digit is 0. A celular has 9 digits (team's sheet,
// A10: "resposta com 9 dígitos").
export function isValidPhone(value) {
  return /^\([1-9]{2}\) 9\d{4}-\d{4}$/.test(String(value ?? ""));
}

// Format check only: whether the domain exists has to be checked by the
// system that sends the e-mail (canvas note "Lacunas para discutir").
export function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(String(value ?? "").trim());
}

// Providers we suggest, and other real domains we never "correct" (ymail.com
// is one typo from gmail.com, oi.com.br two from uol.com.br).
const EMAIL_PROVIDERS = [
  "gmail.com", "hotmail.com", "outlook.com", "outlook.com.br", "live.com", "yahoo.com", "yahoo.com.br",
  "icloud.com", "uol.com.br", "bol.com.br", "terra.com.br", "ig.com.br", "globo.com", "msn.com",
];
const KNOWN_DOMAINS = new Set([
  ...EMAIL_PROVIDERS,
  "ymail.com", "me.com", "mac.com", "mail.com", "aol.com", "gmx.com", "gmx.net", "proton.me", "protonmail.com",
  "oi.com.br", "live.com.br", "hotmail.com.br", "r7.com", "zipmail.com.br", "pop.com.br", "yandex.com",
  "googlemail.com", "outlook.pt", "hotmail.pt", "bol.com", "uol.com",
]);

// Optimal string alignment distance: a swapped pair ("gmial") counts as one edit.
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

// "maria@gmial.com" -> "maria@gmail.com": a common provider exactly one typo
// away, for a domain that isn't itself a known one. Null otherwise, and when
// two providers are equally close (no guessing).
export function suggestEmail(value) {
  const m = /^([^\s@]+)@([^\s@]+\.[a-zA-Z]{2,})$/.exec(String(value ?? "").trim());
  if (!m) return null;
  const domain = m[2].toLowerCase();
  if (KNOWN_DOMAINS.has(domain)) return null;
  const close = EMAIL_PROVIDERS.filter((p) => editDistance(domain, p) === 1);
  return close.length === 1 ? `${m[1]}@${close[0]}` : null;
}

// Sum of the "cost" column of the purchase list (B4), in reais.
export function itemsTotal(items) {
  return (items ?? []).reduce((acc, item) => {
    const n = parseBRL(item?.cost);
    return Number.isNaN(n) ? acc : acc + n;
  }, 0);
}

const isBlank = (v) => String(v ?? "").trim() === "";

// What the applicant puts in from their own money when the items cost more
// than the cap (B3.1). 0 when empty or unreadable.
export function ownFunds(answers) {
  const n = parseBRL(answers?.own_funds_amount);
  return Number.isNaN(n) || n < 0 ? 0 : n;
}

// The loan is the items' total minus the applicant's own money (B3).
export function loanAmount(answers) {
  return Math.max(itemsTotal(answers?.purchase_items) - ownFunds(answers), 0);
}

// Margin of one product, in %: (price − cost − price × card fee − freight/
// commission − other costs) ÷ price. Same formula as the backend's C3
// (server/src/score/compute.ts). Null until price and cost are filled.
export function productMargin(row) {
  const sale = parseBRL(row?.sale);
  const cost = parseBRL(row?.cost);
  if (Number.isNaN(sale) || sale <= 0 || Number.isNaN(cost)) return null;
  const fee = parsePercent(row?.card_fee_pct);
  const variable = parseBRL(row?.variable_costs);
  const other = parseBRL(row?.other_costs);
  const net =
    sale - cost - (Number.isNaN(fee) ? 0 : (sale * fee) / 100) - (Number.isNaN(variable) ? 0 : variable) -
    (Number.isNaN(other) ? 0 : other);
  return (100 * net) / sale;
}

export function formatMargin(row) {
  const m = productMargin(row);
  if (m === null) return "";
  return `${m.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%`;
}

// The statement months asked for: the last `n` closed months before `today`,
// oldest first, as "setembro, outubro e novembro de 2026".
const MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro",
  "outubro", "novembro", "dezembro"];
export function expectedMonths(today = new Date(), n = 3) {
  const out = [];
  for (let i = n; i >= 1; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    out.push({ year: d.getFullYear(), month: d.getMonth() + 1, label: MONTHS_PT[d.getMonth()] });
  }
  return out;
}
export function expectedMonthsLabel(today = new Date(), n = 3) {
  const months = expectedMonths(today, n);
  const byYear = [];
  for (const m of months) {
    const last = byYear[byYear.length - 1];
    if (last && last.year === m.year) last.names.push(m.label);
    else byYear.push({ year: m.year, names: [m.label] });
  }
  const join = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}` : xs[0]);
  return join(byYear.map((y) => `${join(y.names)} de ${y.year}`));
}

// A percentage as typed in pt-BR: "3,5" (a "." is read as the decimal point
// too, since nobody writes thousands in a card fee). 0 to 100.
export function parsePercent(value) {
  const s = String(value ?? "").trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
}

const percent = (value) => {
  const n = parsePercent(value);
  return Number.isNaN(n) || n > 100 ? "Informe uma porcentagem de 0 a 100, por exemplo 3,5." : null;
};

const money = (value) => {
  const n = parseBRL(value);
  return Number.isNaN(n) ? "Informe um valor, por exemplo 1.250,00." : null;
};

// A list answer is complete when it has at least one row and every row has
// its required columns filled with valid values. Returns a message or null.
function validateRows(rows, columns, emptyMessage) {
  columns = columns.filter((c) => c.type !== "computed");
  const filled = rows.filter((row) => columns.some((c) => !isBlank(row?.[c.key])));
  if (filled.length === 0) return emptyMessage;
  for (const row of rows) {
    for (const c of columns) {
      const v = row?.[c.key];
      if (isBlank(v)) {
        if (!c.optional) return `Preencha “${c.label}” em todos os itens, ou remova o item.`;
      } else if (c.validate && c.validate(v)) {
        return c.validate(v);
      }
    }
  }
  return null;
}

// What to tell the applicant about a CNPJ that isn't ATIVA (Receita's
// situação cadastral), or null when it can go on. Only ATIVA continues; the
// next step depends on why.
export function cnpjStatusProblem(info) {
  if (info?.status !== "ok" || !info.situacao || info.situacao === "ATIVA") return null;
  const since = info.situacao_data ? ` desde ${isoToDate(info.situacao_data)}` : "";
  const why = info.situacao_motivo && !/SEM MOTIVO/i.test(info.situacao_motivo) ? ` (${info.situacao_motivo.toLowerCase()})` : "";
  switch (info.situacao) {
    case "BAIXADA":
      return {
        title: "Este CNPJ foi encerrado",
        text:
          `A Receita registra este CNPJ como baixado (encerrado)${since}${why}. O crédito precisa de um CNPJ ativo: ` +
          "se você tem outro, informe aqui. Se não, dá para abrir um MEI novo, de graça, com o seu CPF.",
        help: true,
      };
    case "NULA":
      return {
        title: "Este CNPJ foi anulado",
        text: `A Receita registra este CNPJ como nulo${why}. Confira o número; se estiver certo, procure o SAC do Empreendedor.`,
        help: true,
      };
    case "SUSPENSA":
    case "INAPTA":
      return {
        title: `Este CNPJ está ${info.situacao === "SUSPENSA" ? "suspenso" : "inapto"}`,
        text:
          `A Receita registra este CNPJ como ${info.situacao.toLowerCase()}${since}${why}. É preciso regularizar ` +
          "antes de pedir o crédito, em geral entregando declarações ou pagando DAS em atraso. O SAC do " +
          "Empreendedor pode ajudar.",
        help: false,
      };
    default:
      return {
        title: `Situação do CNPJ: ${info.situacao}`,
        text: "Só CNPJs ativos podem pedir o crédito. Procure o SAC do Empreendedor.",
        help: false,
      };
  }
}

// ---- option lists ----------------------------------------------------------

const opts = (pairs) => pairs.map(([value, label]) => ({ value, label }));
const SIM_NAO = opts([
  ["sim", "Sim"],
  ["nao", "Não"],
]);

// ---- lists and sales channels ---------------------------------------------

const moneyColumn = (key, label, extra = {}) => ({
  key,
  label,
  inputMode: "decimal",
  placeholder: "0,00",
  prefix: "R$",
  transform: maskBRLCents,
  validate: money,
  ...extra,
});

// What each item is (C5). The last four aren't financed by the programme
// (review: no debts, salaries, personal spending, and no raw material, since
// the literature backs equipment): picking one shows why and blocks the item.
export const ITEM_CATEGORIES = [
  ["maquina_equipamento", "Máquina ou equipamento"],
  ["ferramenta_utensilio", "Ferramenta ou utensílio"],
  ["reforma_instalacao", "Reforma ou instalação"],
  ["mobiliario", "Móveis (mesa, balcão, tenda…)"],
  ["marketing_servico", "Divulgação ou serviço"],
  ["outro", "Outro bem para o negócio"],
  ["insumo", "Insumos, matéria-prima ou mercadoria"],
  ["divida", "Pagamento de dívida"],
  ["salario", "Salário de funcionário"],
  ["pessoal", "Despesa pessoal ou da casa"],
];
export const NOT_FINANCED = new Set(["insumo", "divida", "salario", "pessoal"]);
const notFinanced = (v) =>
  NOT_FINANCED.has(v)
    ? `O CredSalvador não financia ${ITEM_CATEGORIES.find(([k]) => k === v)[1].toLowerCase()}. Escolha outro item ou remova este.`
    : null;

const PURCHASE_COLUMNS = [
  { key: "description", label: "Descrição do recurso", placeholder: "Ex.: freezer horizontal 400 L" },
  {
    key: "category",
    label: "O que é",
    type: "select",
    placeholder: "Escolha",
    options: opts(ITEM_CATEGORIES),
    validate: notFinanced,
  },
  moneyColumn("cost", "Custo", { width: "half" }),
  { key: "link", label: "Link do item", inputType: "url", placeholder: "https://", optional: true, width: "half" },
];

const PRICE_COLUMNS = [
  { key: "name", label: "Produto/serviço", placeholder: "Ex.: acarajé completo" },
  moneyColumn("sale", "Preço de venda", { width: "half" }),
  moneyColumn("cost", "Custo de compra/produção", { width: "half" }),
  {
    key: "card_fee_pct",
    label: "Taxa do cartão",
    inputMode: "decimal",
    placeholder: "0",
    suffix: "%",
    transform: cleanDecimal,
    validate: percent,
    width: "half",
    optional: true,
  },
  moneyColumn("variable_costs", "Frete/comissão", { width: "half", optional: true }),
  moneyColumn("other_costs", "Outros custos", { width: "half", optional: true }),
  {
    key: "sales_share_pct",
    label: "Parte das suas vendas",
    help: "Quanto este produto representa do que você vende",
    inputMode: "decimal",
    placeholder: "0",
    suffix: "%",
    transform: cleanDecimal,
    validate: percent,
    width: "half",
    optional: true,
  },
  // Calculated, not typed (review C24): shown live in the card.
  { key: "margin", label: "Margem por venda", type: "computed", compute: formatMargin, width: "half" },
];


const SALES_CHANNELS = [
  { value: "instagram", label: "Instagram", kind: "online" },
  { value: "site", label: "Site", kind: "online" },
  { value: "facebook", label: "Facebook", kind: "online" },
  { value: "tiktok", label: "TikTok", kind: "online" },
  { value: "mercado_livre", label: "Mercado Livre", kind: "online" },
  { value: "shopee", label: "Shopee", kind: "online" },
  { value: "whatsapp", label: "WhatsApp", kind: "whats" },
  { value: "loja_fisica", label: "Loja física", kind: "local" },
  { value: "feiras", label: "Feiras", kind: "feira" },
  { value: "ambulante", label: "Ambulante (rua)", kind: "rua" },
  { value: "outros", label: "Outros", kind: "outros" },
];

const CHANNEL_DETAIL = {
  online: { label: "Link do seu perfil ou loja", inputType: "text", placeholder: "https://", help: "Copie o endereço da sua página e cole aqui." },
  whats: {
    label: "Link do WhatsApp Business ou catálogo",
    inputType: "url",
    placeholder: "https://wa.me/55…",
    help: "No WhatsApp Business: Ferramentas › Link curto ou Catálogo › Compartilhar.",
  },
  local: {
    label: "Link de localização da loja",
    placeholder: "https://maps.app.goo.gl/…",
    help: "No Google Maps, toque em Compartilhar e copie o link. Se não tiver, escreva o endereço.",
  },
  feira: {
    label: "Nome e localização da(s) feira(s)",
    placeholder: "Ex.: Feira de São Joaquim",
    help: "Cole o link do Google Maps ou escreva o nome e o bairro da feira.",
  },
  rua: {
    label: "Em que bairro ou região você costuma vender?",
    placeholder: "Ex.: Rio Vermelho, perto do Largo",
    help: "Uma foto do seu ponto de venda ajuda na análise.",
  },
  outros: { label: "Quais?", help: "Descreva onde mais você vende." },
};

// A file answer still being uploaded (FileQuestion's placeholder) blocks the step.
export const uploadsDone = (files) =>
  Array.isArray(files) && files.some((f) => f?.uploading) ? "Aguarde: ainda estamos enviando um arquivo." : null;

// Each ticked channel asks where to find it and offers an evidence upload;
// both optional, as on the canvas.
function channelFollowUps(value, channelLabel, kind) {
  const detail = CHANNEL_DETAIL[kind];
  const ticked = (a) => (a.sales_channels ?? []).includes(value);
  return [
    {
      id: `sales_${value}_where`,
      label: value === "instagram" ? "Link ou @ do Instagram do negócio" : detail.label,
      reviewLabel: `${channelLabel}: onde`,
      help: value === "instagram" ? "Por exemplo: @meunegocio. A equipe olha os seguidores e os posts recentes." : detail.help,
      // The Instagram link is looked up (D2 in the team's sheet uses its activity).
      type: value === "instagram" ? "instagram" : "text",
      inputType: detail.inputType,
      placeholder: detail.placeholder,
      optional: true,
      showIf: ticked,
    },
    {
      id: `sales_${value}_evidence`,
      label: `Evidência de venda – ${channelLabel}`,
      reviewLabel: `${channelLabel}: evidência`,
      type: "file",
      variant: "compact",
      multiple: true,
      accept: "image/*,.pdf",
      buttonLabel: "Anexar evidência",
      optional: true,
      validate: uploadsDone,
      showIf: ticked,
    },
  ];
}

// ---- the three sections -----------------------------------------------------
//
// Item shapes:
//   field: { id, code?, label, type, optional?, showIf?(answers), help?, ... }
//     type "text": mask?, inputMode?, autoComplete?, placeholder?, prefix?,
//       suffix?, multiline?, inputType?, transform?(raw), validate?(value)
//     type "date": one typed "DD/MM/AAAA" box plus a calendar button that
//       opens the phone's native picker; stored as "DD/MM/AAAA"
//     type "single-select" / "multi-select": options, variant? ("segmented")
//     width?: "half" — sits beside its neighbour on wider screens
//     type "file": accept, buttonLabel, validate?(fileName) — a file that
//       fails is not kept
//     type "list": columns [{ key, label, ...text options }], itemLabel,
//       addLabel; the answer is an array of row objects
//     type "total": a read-only sum, kept in the answers by compute(answers)
//     suggest?(value): a correction offered under a text field ("Você quis
//       dizer…?")
//     options[].followUps: fields shown under that checkbox while it is ticked
//   notice: { type: "notice", id, title, text, action?, showIf? } — a blocking
//     message; action "close" offers "Encerrar solicitação"
//   group: { type: "group", id, help?, showIf?, fields: [field] } — rendered as
//     a tinted panel; its fields are only shown (and required) when the
//     group's showIf passes.

export const INTAKE_SECTIONS = [
  {
    key: "sobre_voce",
    label: "Sobre você",
    intro: "Precisamos de algumas informações sobre quem está pedindo o crédito.",
    items: [
      {
        id: "full_name",
        code: "A1",
        label: "Qual seu nome completo?",
        reviewLabel: "Nome completo",
        type: "text",
        autoComplete: "name",
      },
      {
        id: "phone",
        code: "A1.1",
        label: "Qual seu celular/WhatsApp?",
        reviewLabel: "Celular/WhatsApp",
        help: "Com DDD. Por exemplo: (71) 98765-4321",
        type: "text",
        inputType: "tel",
        inputMode: "numeric",
        autoComplete: "tel-national",
        placeholder: "(71) 99999-9999",
        transform: maskPhone,
        width: "half",
        validate: (v) => (isValidPhone(v) ? null : "Informe o DDD e o número do celular, com 9 dígitos."),
      },
      {
        id: "email",
        code: "A1.2",
        label: "Qual seu e-mail?",
        reviewLabel: "E-mail",
        type: "text",
        inputType: "email",
        inputMode: "email",
        autoComplete: "email",
        placeholder: "nome@provedor.com",
        width: "half",
        transform: (v) => v.trim(),
        suggest: suggestEmail,
        validate: (v) => (isValidEmail(v) ? null : "Digite um e-mail válido, como nome@provedor.com"),
      },
      {
        id: "cpf",
        code: "A2",
        label: "Qual seu CPF?",
        reviewLabel: "CPF",
        type: "text",
        inputMode: "numeric",
        placeholder: "000.000.000-00",
        mask: "999.999.999-99",
        width: "half",
        validate: (v) => (isValidCPF(v) ? null : "Confira o CPF: o número não é válido."),
      },
      {
        id: "birth_date",
        code: "A3",
        label: "Qual sua data de nascimento?",
        reviewLabel: "Data de nascimento",
        help: "Digite ou toque no calendário. Por exemplo: 14/03/1985",
        type: "date",
        width: "half",
        validate: (v) => (isValidBirthDate(v) ? null : "Informe uma data válida no formato DD/MM/AAAA."),
        format: formatDateParts,
      },
      {
        id: "gender",
        code: "A4",
        label: "Qual seu gênero?",
        reviewLabel: "Gênero",
        type: "single-select",
        options: opts([
          ["mulher", "Mulher"],
          ["homem", "Homem"],
          ["nao_binario", "Não binário"],
          ["prefiro_nao_responder", "Outro/Prefiro não responder"],
        ]),
      },
      {
        id: "race_color",
        code: "A5",
        label: "Qual sua raça/cor?",
        reviewLabel: "Raça/cor",
        type: "single-select",
        options: opts([
          ["preta", "Preta"],
          ["parda", "Parda"],
          ["branca", "Branca"],
          ["amarela", "Amarela"],
          ["indigena", "Indígena"],
          ["prefiro_nao_responder", "Prefiro não responder"],
        ]),
      },
      {
        id: "marital_status",
        code: "A6",
        label: "Qual seu estado civil?",
        reviewLabel: "Estado civil",
        type: "single-select",
        options: opts([
          ["solteiro", "Solteiro(a)"],
          ["separado", "Separado(a)"],
          ["divorciado", "Divorciado(a)"],
          ["viuvo", "Viúvo(a)"],
          ["uniao_estavel", "União Estável"],
          ["casado", "Casado(a)"],
          ["prefiro_nao_responder", "Prefiro não responder"],
        ]),
      },
      {
        id: "education",
        code: "A7",
        label: "Qual a sua escolaridade?",
        reviewLabel: "Escolaridade",
        type: "single-select",
        options: opts([
          ["sem_escolaridade", "Sem escolaridade"],
          ["fundamental_incompleto", "Ensino fundamental incompleto"],
          ["fundamental_completo", "Ensino fundamental completo"],
          ["medio_incompleto", "Ensino médio incompleto"],
          ["medio_completo", "Ensino médio completo"],
          ["superior_incompleto", "Ensino superior incompleto"],
          ["superior_completo", "Ensino superior completo"],
          ["pos_graduado", "Pós-graduado"],
        ]),
      },
      {
        id: "cadunico_registered",
        code: "A8",
        label: "É cadastrado no CadÚnico?",
        reviewLabel: "Cadastrado no CadÚnico",
        type: "single-select",
        options: opts([
          ["sim", "Sim"],
          ["nao", "Não"],
          ["nao_sei", "Não sei"],
        ]),
      },
      {
        id: "receives_social_benefit",
        code: "A9",
        label: "Recebe algum benefício social?",
        reviewLabel: "Benefício social",
        type: "single-select",
        options: SIM_NAO,
      },
      {
        type: "group",
        id: "social_benefits_group",
        showIf: (a) => a.receives_social_benefit === "sim",
        fields: [
          {
            id: "social_benefits",
            code: "A9.2",
            label: "Quais?",
            reviewLabel: "Benefícios recebidos",
            help: "Marque todos que você recebe.",
            type: "multi-select",
            optional: true,
            options: opts([
              ["bolsa_familia", "Bolsa família"],
              ["bpc", "BPC"],
              ["auxilio_moradia", "Auxílio moradia"],
              ["auxilio_gas", "Auxílio gás"],
              ["vida_nova", "Programa Vida Nova"],
              ["outros", "Outros"],
            ]),
          },
          {
            id: "social_benefits_other",
            label: "Qual outro benefício?",
            reviewLabel: "Outro benefício",
            type: "text",
            optional: true,
            showIf: (a) => (a.social_benefits ?? []).includes("outros"),
          },
        ],
      },
    ],
  },
  {
    key: "seu_negocio",
    label: "Seu negócio",
    intro: "Conte sobre o negócio que vai receber o crédito e o que você quer comprar.",
    items: [
      {
        id: "cnpj",
        code: "B1",
        label: "Qual o CNPJ de sua empresa?",
        reviewLabel: "CNPJ",
        help: "Buscamos os dados do CNPJ na Receita Federal para você não precisar digitar.",
        type: "cnpj",
        inputMode: "numeric",
        placeholder: "00.000.000/0000-00",
        mask: "99.999.999/9999-99",
        validate: (v) => (isValidCNPJ(v) ? null : "Confira o CNPJ: o número não é válido."),
      },
      // What the CNPJ lookup returned (backend /cnpj): never typed, shown as a
      // card under the CNPJ. A CNPJ that isn't ATIVA can't go on.
      {
        id: "cnpj_info",
        reviewLabel: "Dados do CNPJ",
        type: "data",
        optional: true,
        validate: (v) => cnpjStatusProblem(v)?.title ?? null,
        format: (v) =>
          v?.status === "ok"
            ? `${v.razao_social}\n${v.situacao}${v.mei ? " · MEI" : ""} · aberto em ${isoToDate(v.data_inicio_atividade)}`
            : v?.status === "nao_encontrado"
              ? "Não encontrado na Receita"
              : "Não verificado",
      },
      {
        id: "cnae_match",
        code: "B2",
        label: "A atividade registrada no seu CNPJ é o que você faz?",
        reviewLabel: "Atividade do CNPJ corresponde",
        type: "single-select",
        showIf: (a) => a.cnpj_info?.status === "ok",
        // The registered activities, as the Receita writes them (the plain-words
        // version, when there is one, is on the card above).
        dynamic: (a) => ({
          help: [a.cnpj_info?.cnae_principal?.descricao, ...(a.cnpj_info?.cnaes_secundarios ?? []).map((c) => c.descricao)]
            .filter(Boolean)
            .map((d) => `• ${d}`)
            .join("\n"),
        }),
        options: opts([
          ["sim", "Sim"],
          ["em_parte", "Em parte"],
          ["nao", "Não"],
        ]),
      },
      {
        id: "products_services",
        code: "B2.1",
        label: "Descreva com suas palavras o que você vende",
        reviewLabel: "Produtos e/ou serviços",
        help: "Seus principais produtos e/ou serviços.",
        dynamic: (a) =>
          a.cnpj_info?.status === "ok"
            ? { help: "Escrevemos uma sugestão a partir das atividades do seu CNPJ. Ajuste para o que você vende de verdade." }
            : {},
        type: "text",
        multiline: true,
      },
      {
        id: "purchase_items",
        code: "B4",
        label: "Em que recursos utilizará o empréstimo que está solicitando?",
        reviewLabel: "Itens a comprar",
        help: "Adicione cada item que pretende comprar, com o custo.",
        type: "list",
        itemLabel: "Item",
        addLabel: "Adicionar outro item",
        columns: PURCHASE_COLUMNS,
        validate: (rows) => validateRows(rows, PURCHASE_COLUMNS, "Adicione pelo menos um item com o custo."),
        reviewColumns: ["description", "category", "cost", "link"],
        format: (rows) =>
          rows
            .filter((r) => !isBlank(r.description) || !isBlank(r.cost))
            .map((r) => `${r.description || "—"} – R$ ${r.cost || "—"}${r.link ? `\n${r.link}` : ""}`)
            .join("\n\n"),
      },
      // Items above the cap (review C16): the applicant can pay part with their
      // own money, and says how.
      {
        type: "group",
        id: "own_funds_group",
        showIf: (a) => itemsTotal(a.purchase_items) > MAX_LOAN_AMOUNT,
        help:
          "Os itens passam de R$ 5.000,00, o máximo do CredSalvador. Se você vai pagar a diferença com " +
          "dinheiro próprio, informe abaixo. Se não, remova ou ajuste itens.",
        fields: [
          {
            id: "own_funds_amount",
            code: "B3.1",
            label: "Quanto você vai pagar com recurso próprio?",
            reviewLabel: "Recurso próprio",
            type: "text",
            inputMode: "decimal",
            placeholder: "0,00",
            prefix: "R$",
            transform: maskBRLCents,
            width: "half",
            validate: (v, a) => {
              const n = parseBRL(v);
              if (Number.isNaN(n) || n <= 0) return "Informe um valor, por exemplo 1.250,00.";
              if (a && n >= itemsTotal(a.purchase_items)) return "O recurso próprio não pode cobrir todos os itens.";
              return null;
            },
            format: (v) => (Number.isNaN(parseBRL(v)) ? v : formatBRL(parseBRL(v))),
          },
          {
            id: "own_funds_how",
            label: "De onde vem esse dinheiro?",
            reviewLabel: "Origem do recurso próprio",
            placeholder: "Ex.: economias do negócio, venda de equipamento antigo",
            type: "text",
            width: "half",
          },
        ],
      },
      {
        id: "loan_amount",
        code: "B3",
        // A statement, not the canvas's question: the value is computed, there
        // is nothing to type.
        label: "Valor do empréstimo",
        reviewLabel: "Valor do empréstimo",
        type: "total",
        totalLabel: "Soma dos itens",
        help: "Calculado automaticamente a partir dos itens acima. Máximo de R$ 5.000,00.",
        breakdown: (a) => {
          const own = ownFunds(a);
          return own > 0 ? { items: itemsTotal(a.purchase_items), own } : null;
        },
        // Kept in the answers as "4.640,00", the same shape the typed amount had.
        compute: (a) => {
          const total = loanAmount(a);
          return total > 0 ? BRL_NUMBER.format(total) : "";
        },
        validate: (v) => {
          const n = parseBRL(v);
          if (Number.isNaN(n) || n <= 0) return "Adicione os itens e seus custos para calcular o valor.";
          if (n > MAX_LOAN_AMOUNT) {
            return "O valor máximo do CredSalvador é R$ 5.000,00. Remova ou ajuste itens, ou informe o recurso próprio.";
          }
          return null;
        },
        format: (v) => {
          const n = parseBRL(v);
          return Number.isNaN(n) ? v : formatBRL(n);
        },
      },
      // B6, structured (review C52/C53): what the investment is for and what
      // the applicant expects; the free text is optional.
      {
        id: "investment_purpose",
        code: "B6",
        label: "Esse investimento vai principalmente…",
        reviewLabel: "Objetivo do investimento",
        type: "single-select",
        options: opts([
          ["aumentar_producao", "Aumentar a produção"],
          ["atender_mais_clientes", "Atender mais clientes"],
          ["reduzir_custos", "Reduzir custos"],
          ["melhorar_qualidade", "Melhorar a qualidade"],
          ["substituir_equipamento", "Substituir algo quebrado ou velho"],
          ["outro", "Outro"],
        ]),
      },
      {
        id: "expected_sales_change",
        code: "B6.1",
        label: "E suas vendas, depois do investimento?",
        reviewLabel: "Vendas esperadas",
        type: "single-select",
        options: opts([
          ["aumentar", "Devem aumentar"],
          ["manter", "Devem se manter"],
          ["nao_sei", "Não sei"],
        ]),
      },
      {
        id: "expected_sales_increase",
        label: "Quanto a mais você espera vender por mês?",
        reviewLabel: "Aumento esperado por mês",
        help: "Uma estimativa. Se não souber, deixe em branco.",
        type: "text",
        inputMode: "decimal",
        placeholder: "0,00",
        prefix: "R$",
        transform: maskBRLCents,
        optional: true,
        showIf: (a) => a.expected_sales_change === "aumentar",
        format: (v) => (Number.isNaN(parseBRL(v)) ? v : formatBRL(parseBRL(v))),
      },
      {
        id: "investment_impact",
        label: "Quer contar mais sobre o impacto deste investimento?",
        reviewLabel: "Impacto do investimento",
        help:
          "Em que aspectos o seu negócio vai melhorar com os novos equipamentos? Se puder, diga em números " +
          "como isso pode impactar nas suas vendas, na receita ou na redução de custos.",
        type: "text",
        multiline: true,
        optional: true,
      },
    ],
  },
  {
    key: "prontidao",
    label: "Como seu negócio funciona",
    intro: "Estas perguntas nos ajudam a entender como o seu negócio funciona hoje.",
    items: [
      // C1 (team's updated sheet): no longer eliminatory. With a PJ account the
      // statement is that account's and required; without one, the person goes
      // on and may attach the statement of the account they use for the business.
      {
        id: "has_business_bank_account",
        code: "C1",
        label: "Você tem conta bancária jurídica (conta PJ) para o seu negócio?",
        reviewLabel: "Conta bancária jurídica",
        type: "single-select",
        options: SIM_NAO,
      },
      {
        type: "group",
        id: "bank_statement_group",
        showIf: (a) => Boolean(a.has_business_bank_account),
        fields: [
          {
            id: "bank_statement_files",
            label: "Anexe o extrato da conta PJ",
            reviewLabel: "Extrato",
            dynamic: (a) =>
              a.has_business_bank_account === "nao"
                ? {
                    label: "Se puder, anexe o extrato da conta que você usa para o negócio",
                    help:
                      `Pode ser a sua conta pessoal. Dos meses de ${expectedMonthsLabel()}, inteiros. Ajuda a ` +
                      "equipe a entender o movimento do negócio; não é obrigatório.",
                  }
                : {
                    help:
                      `Dos meses de ${expectedMonthsLabel()}, inteiros (do dia 1 ao último dia), da conta em ` +
                      "nome do CNPJ. Pode ser um arquivo por mês ou um só. Se tiver, pode mandar até 6 meses.",
                  },
            hint:
              "Aceitamos PDF, OFX, CSV, planilha (Excel/ODS), QIF e o arquivo do Open Finance. No app do " +
              "banco, procure “Exportar extrato”.",
            type: "statement",
            buttonLabel: "Anexar extrato",
            // Required with a PJ account (review C22); optional without one.
            optional: (a) => a.has_business_bank_account === "nao",
            // At least one file has to be readable; a locked PDF needs its password first.
            validate: (files) => {
              if (!Array.isArray(files) || files.length === 0) return "Anexe o extrato.";
              if (files.some((f) => f.status === "uploading")) return "Aguarde: ainda estamos lendo um arquivo.";
              if (files.some((f) => f.status === "needs_password")) return "Informe a senha do PDF ou remova o arquivo.";
              if (!files.some((f) => f.status === "ok")) return "Não conseguimos ler nenhum dos arquivos. Tente outro formato.";
              return null;
            },
          },
        ],
      },
      // C3 in the team's sheet: first how the price is set; only "based on the
      // values below" opens the table (the other answers score 0).
      {
        id: "pricing_basis",
        code: "C3",
        label: "Como você estabelece seu preço?",
        reviewLabel: "Como estabelece o preço",
        type: "single-select",
        options: opts([
          ["nao_possuo", "Não possuo essa informação agora"],
          ["mercado", "Com base na média de mercado (valor cobrado pela concorrência)"],
          ["justo", "Com base no valor que considero justo"],
          ["valores", "Com base nos meus custos (preencher abaixo)"],
        ]),
      },
      {
        id: "price_items",
        label: "Informe o custo e o preço de venda dos seus principais produtos",
        reviewLabel: "Preços",
        help: "Seus 3 a 5 principais produtos ou serviços, por unidade. A margem é calculada para você.",
        type: "list",
        itemLabel: "Produto/serviço",
        addLabel: "Adicionar outro produto/serviço",
        maxRows: 5,
        columns: PRICE_COLUMNS,
        reviewColumns: ["name", "sale", "cost", "card_fee_pct", "sales_share_pct", "margin"],
        showIf: (a) => a.pricing_basis === "valores",
        validate: (rows) => validateRows(rows, PRICE_COLUMNS, "Preencha pelo menos um produto ou serviço."),
        format: (rows) =>
          rows
            .filter((r) => !isBlank(r.name))
            .map(
              (r) =>
                `${r.name}\nVenda R$ ${r.sale || "—"} · Custo R$ ${r.cost || "—"}` +
                `\nCartão ${r.card_fee_pct ? `${r.card_fee_pct}%` : "—"} · Frete/comissão R$ ${r.variable_costs || "—"}` +
                `\nOutros R$ ${r.other_costs || "—"} · Margem ${formatMargin(r) || "—"}`,
            )
            .join("\n\n"),
      },
      {
        id: "sales_channels",
        code: "D1",
        label: "Em que locais você vende?",
        reviewLabel: "Locais de venda",
        help: "Assinale todas as alternativas onde você costuma fazer vendas. Se puder, anexe uma evidência (foto ou print).",
        type: "multi-select",
        layout: "stacked",
        options: SALES_CHANNELS.map(({ value, label, kind }) => ({
          value,
          label,
          followUps: channelFollowUps(value, label, kind),
        })),
      },
    ],
  },
];

// Section B goes on only with a usable CNPJ: while the lookup says it is
// closed, null, suspended or unfit, everything after it stays hidden (as C1 =
// Não hides the rest of C), so nobody fills a request that can't be sent.
const cnpjUsable = (a) => !cnpjStatusProblem(a.cnpj_info);
{
  const b = INTAKE_SECTIONS.find((s) => s.key === "seu_negocio");
  const after = b.items.findIndex((i) => i.id === "cnpj_info") + 1;
  b.items = b.items.map((item, i) => {
    if (i < after) return item;
    const own = item.showIf;
    return { ...item, showIf: (a) => cnpjUsable(a) && (own ? own(a) : true) };
  });
}

// Flat list of intake fields; a field inside a group inherits the group's
// showIf on top of its own.
export const INTAKE_FIELDS = INTAKE_SECTIONS.flatMap((section) =>
  section.items.flatMap((item) => {
    const tag = { section: section.key };
    if (item.type === "notice") return [];
    if (item.type !== "group") {
      // Follow-ups under a ticked option are shown only while their parent is.
      const followUps = (item.options ?? []).flatMap((o) => o.followUps ?? []).map((f) => ({
        ...f,
        ...tag,
        showIf: (a) => (item.showIf ? item.showIf(a) : true) && f.showIf(a),
      }));
      return [{ ...item, ...tag }, ...followUps];
    }
    return item.fields.map((field) => ({
      ...field,
      ...tag,
      group: item.id,
      showIf: (a) => (item.showIf ? item.showIf(a) : true) && (field.showIf ? field.showIf(a) : true),
    }));
  })
);

// Answers kept up to date from other answers (today: the loan total, B3).
export const COMPUTED_FIELDS = INTAKE_FIELDS.filter((f) => typeof f.compute === "function");

export function applyComputed(answers) {
  if (COMPUTED_FIELDS.length === 0) return answers;
  const next = { ...answers };
  for (const field of COMPUTED_FIELDS) {
    const value = field.compute(next);
    if (value === "") delete next[field.id];
    else next[field.id] = value;
  }
  return next;
}
