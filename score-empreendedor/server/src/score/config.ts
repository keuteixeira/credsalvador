// The score's parameters, in one versioned place (port of backend/score/config.py; see that file for
// where each cut-off comes from). Every cut-off is a starting point to calibrate, not a validated
// value. Change a value, bump CONFIG_VERSION, which is stored with each analysis.

export const CONFIG_VERSION = "2026-12-credsalvador-v3";

export const DIMENSIONS: Record<string, { label: string; factors: string[] }> = {
  formalizacao: { label: "Formalização e regularidade", factors: ["B1", "B2", "B3"] },
  gestao_financeira: { label: "Gestão financeira", factors: ["C1", "C2", "C3", "C5", "C6"] },
  marketing: { label: "Marketing e vendas", factors: ["D1", "D2"] },
};

export const FACTORS: Record<string, string> = {
  B1: "Tempo de existência",
  B2: "Formalização adequada (CNAE)",
  B3: "Situação cadastral",
  C1: "Conta jurídica (PJ)",
  C2: "Entradas na conta",
  C3: "Controle financeiro (margem)",
  C5: "Uso do recurso",
  C6: "Impacto esperado do investimento",
  D1: "Canais de venda digitais",
  D2: "Atividade no Instagram",
};

// Each factor weighs the same by default (the city sheet gives no weights). Change here.
export const FACTOR_WEIGHTS: Record<string, number> = Object.fromEntries(Object.keys(FACTORS).map((f) => [f, 1.0]));

// "Análise incompleta" when less than this share of the factors (by weight) has a value.
export const MIN_COMPLETENESS = 0.7;

// B1: (months, points): up to and including that many months after the start date.
export const B1_BANDS: [number, number][] = [[6, 1], [12, 2], [24, 3]];
export const B1_FROM_36_MONTHS = 5; // "a partir de 3 anos"; between 24 months + 1 day and 3 years = 4

export const B2_POINTS: Record<string, number> = { sim: 5, em_parte: 3, nao: 0 };

export const C1_POINTS: Record<string, number> = { sim: 5, nao: 1 };

// C2: average money in per month against the instalment (loan ÷ C2_INSTALMENTS).
export const C2_INSTALMENTS = 12;
export const C2_MARGIN = 0.15;

// C3: margin % → points (margin < 0 → 0 is handled first).
export const C3_BANDS: [number, number][] = [[0.0, 0], [5.0, 1], [10.0, 2], [20.0, 3], [30.0, 4]];

// C3: how the price is set. Only "based on the values below" goes on to the margin.
export const C3_BASIS_POINTS: Record<string, number> = { nao_possuo: 0, mercado: 0, justo: 0 };

// C5: points per purchase-item category; null = the analyst decides.
export const C5_POINTS: Record<string, number | null> = {
  maquina_equipamento: 5,
  ferramenta_utensilio: 4,
  reforma_instalacao: 3,
  mobiliario: 3,
  marketing_servico: 2,
  outro: null,
};

export const C5_LABELS: Record<string, string> = {
  maquina_equipamento: "máquina ou equipamento",
  ferramenta_utensilio: "ferramenta ou utensílio",
  reforma_instalacao: "reforma ou instalação",
  mobiliario: "móveis",
  marketing_servico: "divulgação ou serviço",
  outro: "outro",
};

export const C6_POINTS: Record<string, number> = {
  aumentar_producao: 5,
  reduzir_custos: 5,
  substituir_equipamento: 5,
  atender_mais_clientes: 3,
  melhorar_qualidade: 3,
  outro: 3,
};

export const C6_LABELS: Record<string, string> = {
  aumentar_producao: "aumentar a produção",
  reduzir_custos: "reduzir custos",
  substituir_equipamento: "substituir algo quebrado ou velho",
  atender_mais_clientes: "atender mais clientes",
  melhorar_qualidade: "melhorar a qualidade",
  outro: "outro",
};

// D1: digital sales channels ticked in "Em que locais você vende?". Points by count.
export const DIGITAL_CHANNELS = new Set(["instagram", "site", "facebook", "tiktok", "mercado_livre", "shopee", "whatsapp"]);
export const D1_POINTS_BY_COUNT: Record<number, number> = { 0: 1, 1: 3, 2: 4 }; // 3 or more = 5
export const D1_MAX = 5;

// D2: the business's Instagram. "Pelo menos 1 post por semana" = at least D2_WEEKLY_POSTS non-pinned
// posts in the last 28 days. 0 = no business Instagram; then by followers.
export const D2_NO_INSTAGRAM = 0;
export const D2_FOLLOWER_BANDS: [number, number][] = [[500, 1], [2000, 2], [5000, 3.5]]; // (up to followers, points); more = 5
export const D2_TOP = 5;
export const D2_WEEKLY_POSTS = 4;
// Posting less than weekly drops one level (5 → 3,5 → 2 → 1 → 0,5).
export const D2_LEVEL_DOWN = new Map<number, number>([[5, 3.5], [3.5, 2], [2, 1], [1, 0.5]]);
// Shown to the analyst, never scored: likely inactive or bought followers.
export const D2_LOW_ENGAGEMENT_PCT = 0.5;
export const D2_LOW_ENGAGEMENT_MIN_FOLLOWERS = 2000;

// The levels the analyst can pick when correcting D2 by hand.
export const D2_LEVELS: [number, string][] = [
  [0, "Não possui Instagram do negócio"],
  [0.5, "Até 500 seguidores, menos de 1 post por semana"],
  [1, "Até 500 seguidores, com pelo menos 1 post por semana"],
  [2, "Entre 500 e 2.000 seguidores, com pelo menos 1 post por semana"],
  [3.5, "Entre 2.000 e 5.000 seguidores, com pelo menos 1 post por semana"],
  [5, "Mais de 5.000 seguidores, com pelo menos 1 post por semana"],
];

// Sources a factor's value can come from, shown next to it.
export const SOURCES: Record<string, string> = {
  cnpj: "Consulta ao CNPJ",
  extrato: "Extrato bancário",
  declarado: "Declarado na solicitação",
  calculado: "Calculado das respostas",
  analista: "Analista",
};
