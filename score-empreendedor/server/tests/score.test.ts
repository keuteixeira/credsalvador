// Port of tests/test_score.py (the Python test cases for backend/score/compute.py), case for case.
import { describe, expect, it } from "vitest";
import * as C from "../src/score/config.ts";
import * as S from "../src/score/compute.ts";

const TODAY = "2026-12-02";
const CNPJ = { data_inicio_atividade: "2022-03-10", situacao: "ATIVA", cnae_principal: { codigo: "5620104", descricao: "Fornecimento de alimentos" } };

const flows = (entradasMes = 3000.0, nMeses = 3, n = 90) => ({
  disponivel: true,
  meses: Array.from({ length: nMeses }, (_, i) => ({ periodo: `2026-${String(9 + i).padStart(2, "0")}` })),
  totais: { entradas_media_mensal: entradasMes, n_lancamentos: n },
});

it.each([
  ["2026-06-02", 1], // exactly 6 months: "até 6 meses"
  ["2026-06-01", 2], // 6 months and 1 day
  ["2025-12-02", 2], // exactly 1 year
  ["2025-12-01", 3],
  ["2024-12-02", 3], // exactly 2 years
  ["2024-12-01", 4],
  ["2023-12-03", 4], // one day short of 3 years
  ["2023-12-02", 5], // "a partir de 3 anos"
  ["2015-01-01", 5],
])("B1 bands from the updated sheet: %s -> %s", (start, points) => {
  expect(S.b1({ data_inicio_atividade: start }, TODAY).score).toBe(points);
});

it("B1 without a CNPJ is neutral", () => expect(S.b1(null, TODAY).score).toBeNull());

it.each([["sim", 5], ["em_parte", 3], ["nao", 0], [null, null]])("B2 %s -> %s", (answer, points) => {
  expect(S.b2({ cnae_match: answer }, CNPJ).score).toBe(points);
});

it("B3", () => {
  expect(S.b3(CNPJ).score).toBe(5);
  expect(S.b3({ ...CNPJ, situacao: "INAPTA" }).score).toBe(0);
  expect(S.b3(null).score).toBeNull();
});

it("C1 is the PJ account and never eliminates", () => {
  expect(S.c1({ has_business_bank_account: "sim" }).score).toBe(5);
  expect(S.c1({ has_business_bank_account: "nao" }).score).toBe(1);
  expect(S.c1({}).score).toBeNull();
});

it.each([
  [300.0, 1], // instalment of 4.800 ÷ 12 = 400
  [399.99, 1],
  [400.0, 2.5],
  [459.99, 2.5],
  [460.0, 2.5], // "até 15%" above the instalment
  [460.01, 5], // more than 15% above it
  [5000.0, 5],
])("C2 money in against the instalment: %s -> %s", (entradas, points) => {
  expect(S.c2({ loan_amount: "4.800,00" }, flows(entradas)).score).toBe(points);
});

it("C2: no movement is zero, no statement is neutral", () => {
  expect(S.c2({ loan_amount: "4.800,00" }, { disponivel: false, sem_movimento: true }).score).toBe(0);
  expect(S.c2({ loan_amount: "4.800,00" }, null).score).toBeNull();
  expect(S.c2({ loan_amount: "4.800,00" }, { disponivel: false }).score).toBeNull();
  const pf = S.c2({ loan_amount: "4.800,00", has_business_bank_account: "nao" }, flows());
  expect(pf.score).toBe(5);
  expect(pf.evidence).toContain("não é PJ");
});

it("product margin formula", () => {
  const row = { sale: "100,00", cost: "50,00", card_fee_pct: "4", variable_costs: "5,00", other_costs: "1,00" };
  expect(S.productMargin(row)).toBeCloseTo(40.0);
});

it("C3 weighted by sales share", () => {
  const rows = [
    { name: "A", sale: "10,00", cost: "5,00", sales_share_pct: "75" }, // 50%
    { name: "B", sale: "10,00", cost: "9,00", sales_share_pct: "25" }, // 10%
  ];
  expect(S.weightedMargin(rows)[0]).toBeCloseTo(40.0);
  expect(S.c3({ price_items: rows }).score).toBe(5);
});

it.each([["11,00", 0], ["9,60", 1], ["9,50", 1], ["9,00", 2], ["8,00", 3], ["7,00", 4], ["6,90", 5]])("C3 bands: cost %s -> %s", (cost, points) => {
  expect(S.c3({ price_items: [{ name: "x", sale: "10,00", cost }] }).score).toBe(points);
});

it.each(["nao_possuo", "mercado", "justo"])("C3 without the values is zero (%s)", (basis) => {
  const rows = [{ name: "x", sale: "10,00", cost: "5,00" }];
  expect(S.c3({ pricing_basis: basis, price_items: rows }).score).toBe(0);
  expect(S.c3({ pricing_basis: "valores", price_items: rows }).score).toBe(5);
});

it("C5 weighted by item value", () => {
  const items = [
    { description: "freezer", cost: "3.000,00", category: "maquina_equipamento" },
    { description: "anúncio", cost: "1.000,00", category: "marketing_servico" },
  ];
  expect(S.c5({ purchase_items: items }).score).toBeCloseTo((5 * 3000 + 2 * 1000) / 4000, 2);
});

it("C6: replacement scores full", () => {
  expect(S.c6({ investment_purpose: "substituir_equipamento" }).score).toBe(5);
  expect(S.c6({ investment_purpose: "melhorar_qualidade" }).score).toBe(3);
  expect(S.c6({}).score).toBeNull();
});

it("section A is never read", () => {
  const answers = { cnae_match: "sim", has_business_bank_account: "sim", investment_purpose: "aumentar_producao" };
  const a = S.score({ ...answers, education: "sem_escolaridade", marital_status: "solteiro" }, CNPJ, flows(), TODAY);
  const b = S.score({ ...answers, education: "pos_graduado", marital_status: "casado" }, CNPJ, flows(), TODAY);
  expect(a.overall_0_100).toBe(b.overall_0_100);
});

it("aggregate: missing is neutral, and the completeness", () => {
  const answers = { cnae_match: "sim", has_business_bank_account: "sim", investment_purpose: "aumentar_producao", loan_amount: "4.800,00" };
  const result = S.score(answers, CNPJ, flows(420.0), TODAY);
  // B1 5 (since 2022), B2 5, B3 5, C1 5, C2 2.5, C6 5, D2 0 (no Instagram); C3, C5, D1 missing.
  expect(result.missing).toEqual(["C3", "C5", "D1"]);
  expect(result.overall_0_100).toBeCloseTo((20 * (5 + 5 + 5 + 5 + 2.5 + 5 + 0)) / 7, 1);
  expect(result.completeness).toBeCloseTo(7 / 10, 2);
  expect(result.reasons.map((r) => r.factor)).toEqual(["D2", "C2"]);
});

it("an override replaces the automatic value but keeps it", () => {
  const overrides = { D2: { score: 4, reason: "Instagram ativo", created_at: "2026-12-02T10:00:00" } };
  const d2 = S.score({ cnae_match: "sim" }, CNPJ, null, TODAY, overrides).factors.D2!;
  expect([d2.score, d2.automatic_score, d2.override?.reason]).toEqual([4, 0, "Instagram ativo"]);
});

it("every factor is in exactly one dimension", () => {
  const inDims = Object.values(C.DIMENSIONS).flatMap((d) => d.factors);
  expect([...inDims].sort()).toEqual(Object.keys(C.FACTORS).sort());
});

it.each([
  [["feiras", "ambulante"], 1],
  [["whatsapp", "feiras"], 3],
  [["whatsapp", "instagram"], 4],
  [["whatsapp", "instagram", "site", "loja_fisica"], 5],
])("D1 by the number of digital channels: %j -> %s", (channels, points) => {
  expect(S.d1({ sales_channels: channels }).score).toBe(points);
});

it("D1 mentions the Maps place", () => {
  const place = { name: "Sabor da Gracinha", rating: 4.7, reviews: 38, permanently_closed: false };
  expect(S.d1({ sales_channels: ["loja_fisica"] }, place).evidence).toContain("nota 4.7 com 38 avaliações");
});

const IG = { sales_channels: ["instagram"], sales_instagram_where: "https://instagram.com/x" };
const ig = (followers: number, posts28 = 5, kw = {}) => ({ handle: "x", followers, posts_last_28_days: posts28, engagement_pct: 3.2, ...kw });

it.each([[120, 1], [500, 1], [501, 2], [2000, 2], [2001, 3.5], [5000, 3.5], [5001, 5]])("D2 followers with weekly posts: %s -> %s", (followers, points) => {
  expect(S.d2(IG, ig(followers)).score).toBe(points);
});

it.each([[120, 0.5], [1500, 1], [3000, 2], [9000, 3.5]])("D2 posting less than weekly drops one level: %s -> %s", (followers, points) => {
  expect(S.d2(IG, ig(followers, 2)).score).toBe(points);
});

it("D2 with no Instagram, private, or not checked", () => {
  expect(S.d2({ sales_channels: ["feiras"] }, null).score).toBe(0);
  expect(S.d2({ sales_channels: ["instagram"] }, null).score).toBe(0); // ticked but no profile given
  expect(S.d2(IG, null).score).toBeNull(); // not checked yet: neutral
  expect(S.d2(IG, ig(3000, 5, { private: true })).score).toBeNull();
});
