import { describe, it, expect } from "vitest";
import {
  INTAKE_FIELDS,
  maskDigits,
  maskBRLCents,
  formatDateParts,
  dateToISO,
  isoToDate,
  parseBRL,
  isValidCPF,
  isValidCNPJ,
  isValidBirthDate,
  normalizeTypedDate,
  maskPhone,
  isValidPhone,
  isValidEmail,
  suggestEmail,
  itemsTotal,
  applyComputed,
  cnpjStatusProblem,
  productMargin,
  formatMargin,
  expectedMonths,
  expectedMonthsLabel,
  loanAmount,
} from "./intake.js";
import { FIELDS, isFieldSatisfied, isFieldVisible, displayAnswer, visibleAnswers } from "./fields.js";
import { buildSteps } from "../state/useQuestionnaire.js";
import { incompleteSteps } from "../screens/ReviewScreen.jsx";

const byId = (id) => FIELDS.find((f) => f.id === id);

describe("intake helpers", () => {
  it("masks digits into a pattern and drops extra input", () => {
    expect(maskDigits("12345678909", "999.999.999-99")).toBe("123.456.789-09");
    expect(maskDigits("1234", "999.999.999-99")).toBe("123.4");
    expect(maskDigits("14a03b1985999", "99/99/9999")).toBe("14/03/1985");
  });

  it("fills BRL amounts from the right, like Brazilian banking apps", () => {
    expect(maskBRLCents("4")).toBe("0,04");
    expect(maskBRLCents("480000")).toBe("4.800,00");
    expect(maskBRLCents("4.800,001")).toBe("48.000,01");
    expect(maskBRLCents("4.800,0")).toBe("480,00"); // backspace
    expect(maskBRLCents("000")).toBe("");
    expect(parseBRL(maskBRLCents("500001"))).toBe(5000.01);
  });

  it("parses pt-BR amounts", () => {
    expect(parseBRL("4.800,00")).toBe(4800);
    expect(parseBRL("12,5")).toBe(12.5);
    expect(parseBRL("")).toBeNaN();
  });

  it("checks CPF and CNPJ check digits", () => {
    expect(isValidCPF("529.982.247-25")).toBe(true);
    expect(isValidCPF("529.982.247-26")).toBe(false);
    expect(isValidCPF("111.111.111-11")).toBe(false);
    expect(isValidCNPJ("11.222.333/0001-81")).toBe(true);
    expect(isValidCNPJ("11.222.333/0001-82")).toBe(false);
  });

  it("accepts real past birth dates only", () => {
    expect(isValidBirthDate("14/03/1985")).toBe(true);
    expect(isValidBirthDate("7/3/1985")).toBe(true);
    expect(isValidBirthDate("7/3/")).toBe(false);
    expect(formatDateParts("7/3/1985")).toBe("07/03/1985");
    expect(isValidBirthDate("31/02/1985")).toBe(false);
    expect(isValidBirthDate("14/03/85")).toBe(false);
    expect(isValidBirthDate("01/01/2999")).toBe(false);
  });

  it("asks only whether the person is in CadÚnico, never for the NIS (review C14)", () => {
    for (const id of ["cadunico_number_type", "cadunico_nis", "cadunico_family_code"]) {
      expect(INTAKE_FIELDS.find((f) => f.id === id)).toBeUndefined();
    }
    const sent = visibleAnswers({ full_name: "Maria", cadunico_registered: "sim", not_a_field: "x" });
    expect(sent).toEqual({ full_name: "Maria", cadunico_registered: "sim" });
  });

  it("converts between the typed date and the native picker's ISO value", () => {
    expect(dateToISO("14/03/1985")).toBe("1985-03-14");
    expect(dateToISO("7/3/1985")).toBe("1985-03-07");
    expect(dateToISO("14/03/19")).toBe("");
    expect(dateToISO("31/02/1985")).toBe(""); // the native input would reject it
    expect(dateToISO("01/01/2999")).toBe("");
    expect(isoToDate("1985-03-14")).toBe("14/03/1985");
    expect(isoToDate("")).toBe("");
  });

  it("converts pasted and autofilled dates instead of re-masking them", () => {
    expect(normalizeTypedDate("1985-03-14")).toBe("14/03/1985");
    expect(normalizeTypedDate("7/3/1985")).toBe("07/03/1985");
    expect(normalizeTypedDate("14031985")).toBe("14/03/1985");
    expect(normalizeTypedDate("14/03/19")).toBe("14/03/19");
  });
});

describe("intake fields", () => {
  it("are the whole form, with unique ids", () => {
    expect(FIELDS).toBe(INTAKE_FIELDS);
    const ids = FIELDS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("blocks a loan above R$ 5.000 and accepts one at the cap", () => {
    const field = byId("loan_amount");
    expect(isFieldSatisfied(field, { loan_amount: "5.000,01" })).toBe(false);
    expect(isFieldSatisfied(field, { loan_amount: "5.000,00" })).toBe(true);
    expect(isFieldSatisfied(field, {})).toBe(false);
  });

  it("shows follow-ups only when their condition holds, and never requires hidden ones", () => {
    const statement = byId("bank_statement_files");
    expect(isFieldVisible(statement, {})).toBe(false);
    expect(isFieldVisible(statement, { has_business_bank_account: "nao" })).toBe(true);
    expect(isFieldVisible(statement, { has_business_bank_account: "sim" })).toBe(true);

    const other = byId("social_benefits_other");
    expect(isFieldVisible(other, { receives_social_benefit: "sim", social_benefits: ["bpc"] })).toBe(false);
    expect(isFieldVisible(other, { receives_social_benefit: "sim", social_benefits: ["outros"] })).toBe(true);
    // Group condition wins over the field's own.
    expect(isFieldVisible(other, { receives_social_benefit: "nao", social_benefits: ["outros"] })).toBe(false);
  });

  it("lets optional fields stay empty but not hold invalid values", () => {
    const link = byId("items_link");
    expect(link).toBeUndefined(); // B5 folded into each B4 item
    const where = byId("sales_instagram_where");
    const ticked = { has_business_bank_account: "sim", sales_channels: ["instagram"] };
    expect(isFieldSatisfied(where, ticked)).toBe(true);
    const prices = byId("price_items");
    const manual = { pricing_basis: "valores" };
    const row = { name: "Acarajé", sale: "12,00", cost: "4,50" };
    expect(isFieldSatisfied(prices, { ...manual, price_items: [row] })).toBe(true);
    expect(isFieldSatisfied(prices, { ...manual, price_items: [{ ...row, card_fee_pct: "," }] })).toBe(false);
    expect(isFieldSatisfied(prices, { ...manual, price_items: [{ ...row, card_fee_pct: "3,5" }] })).toBe(true);
    expect(isFieldSatisfied(prices, { ...manual, price_items: [{ ...row, card_fee_pct: "150" }] })).toBe(false);
    expect(isFieldSatisfied(prices, { ...manual, price_items: [{ name: "Acarajé" }] })).toBe(false);
    expect(isFieldSatisfied(prices, { ...manual, price_items: [{}] })).toBe(false);
  });

  it("formats answers for the review screen", () => {
    expect(displayAnswer(byId("social_benefits"), ["bolsa_familia", "bpc"])).toBe("Bolsa família, BPC");
    expect(displayAnswer(byId("race_color"), "parda")).toBe("Parda");
    expect(displayAnswer(byId("bank_statement_files"), [{ id: "1", filename: "set.ofx" }, { id: "2", filename: "out.pdf" }])).toBe(
      "set.ofx\nout.pdf",
    );
    expect(displayAnswer(byId("full_name"), "  ")).toBeNull();
  });
});

describe("new request stages (canvas, Nov 2026)", () => {
  it("masks and checks the celular with DDD and 9 digits (team's sheet, A10)", () => {
    expect(maskPhone("71987654321")).toBe("(71) 98765-4321");
    expect(maskPhone("+55 71 98765-4321")).toBe("(71) 98765-4321");
    expect(maskPhone("071987654321")).toBe("(71) 98765-4321");
    expect(maskPhone("719876543210")).toBe("719876543210"); // too long: shown as typed, not cut
    expect(isValidPhone(maskPhone("719876543210"))).toBe(false);
    expect(isValidPhone("(07) 19876-5432")).toBe(false);
    expect(isValidPhone("(71) 98765-4321")).toBe(true);
    expect(isValidPhone("(71) 9876-5432")).toBe(false); // 8 digits: a landline
    expect(isValidPhone("(71) 38765-4321")).toBe(false); // celulares start with 9
  });

  it("checks the e-mail format and suggests common providers", () => {
    expect(isValidEmail("maria@gmail.com")).toBe(true);
    expect(isValidEmail("maria@gmail")).toBe(false);
    expect(suggestEmail("maria@gmial.com")).toBe("maria@gmail.com");
    expect(suggestEmail("maria@hotmal.com")).toBe("maria@hotmail.com");
    expect(suggestEmail("maria@gmail.com")).toBeNull();
    for (const real of ["a@ymail.com", "a@me.com", "a@mac.com", "a@mail.com", "a@oi.com.br"]) {
      expect(suggestEmail(real)).toBeNull();
    }
    expect(suggestEmail("maria@gmail.co")).toBe("maria@gmail.com");
    expect(suggestEmail("maria@empresa.com.br")).toBeNull();
    expect(suggestEmail("maria")).toBeNull();
  });

  it("computes the loan amount from the purchase items and caps it at R$ 5.000", () => {
    const items = [
      { description: "Tacho 40 L", cost: "1.890,00" },
      { description: "Freezer 400 L", cost: "2.750,00" },
    ];
    expect(itemsTotal(items)).toBe(4640);
    const answers = applyComputed({ purchase_items: items });
    expect(answers.loan_amount).toBe("4.640,00");
    expect(isFieldSatisfied(byId("loan_amount"), answers)).toBe(true);
    const over = applyComputed({ purchase_items: [...items, { description: "Balança", cost: "400,00" }] });
    expect(over.loan_amount).toBe("5.040,00");
    expect(isFieldSatisfied(byId("loan_amount"), over)).toBe(false);
    expect(applyComputed({})).not.toHaveProperty("loan_amount");
    expect(applyComputed({ loan_amount: "1,00", purchase_items: [] })).not.toHaveProperty("loan_amount");
    expect(isFieldSatisfied(byId("purchase_items"), { purchase_items: [{ description: "Tacho" }] })).toBe(false);
    expect(displayAnswer(byId("purchase_items"), items)).toBe("Tacho 40 L – R$ 1.890,00\n\nFreezer 400 L – R$ 2.750,00");
  });

  it("goes on without a PJ account; the statement is then optional (team's sheet, C1)", () => {
    const pj = byId("has_business_bank_account");
    expect(isFieldSatisfied(pj, { has_business_bank_account: "nao" })).toBe(true);
    for (const id of ["pricing_basis", "sales_channels"]) {
      expect(isFieldVisible(byId(id), { has_business_bank_account: "nao" })).toBe(true);
    }
    const statement = byId("bank_statement_files");
    expect(isFieldSatisfied(statement, { has_business_bank_account: "nao" })).toBe(true);
    expect(isFieldSatisfied(statement, { has_business_bank_account: "sim" })).toBe(false);
    expect(statement.dynamic({ has_business_bank_account: "nao" }).label).toMatch(/conta que você usa/);
  });

  it("asks how the price is set and opens the table only for 'based on my costs' (team's sheet, C3)", () => {
    const prices = byId("price_items");
    expect(byId("pricing_basis").options.map((o) => o.value)).toEqual(["nao_possuo", "mercado", "justo", "valores"]);
    expect(isFieldVisible(prices, { pricing_basis: "mercado" })).toBe(false);
    expect(isFieldVisible(prices, { pricing_basis: "valores" })).toBe(true);
  });

  it("requires a readable statement, in any supported format (review C22)", () => {
    const statement = byId("bank_statement_files");
    const base = { has_business_bank_account: "sim" };
    expect(isFieldSatisfied(statement, base)).toBe(false);
    expect(isFieldSatisfied(statement, { ...base, bank_statement_files: [{ id: "1", status: "ok" }] })).toBe(true);
    expect(statement.validate([{ id: "1", status: "needs_password" }, { id: "2", status: "ok" }])).toMatch(/senha/);
    expect(statement.validate([{ id: "1", status: "empty" }])).toMatch(/Não conseguimos ler/);
    // A file still uploading blocks moving on or sending.
    expect(isFieldSatisfied(statement, { ...base, bank_statement_files: [{ id: "1", status: "ok" }, { id: "t", status: "uploading" }] })).toBe(false);
    const evidence = byId("sales_feiras_evidence");
    const ticked = { has_business_bank_account: "sim", sales_channels: ["feiras"] };
    expect(isFieldSatisfied(evidence, { ...ticked, sales_feiras_evidence: [{ id: "t", filename: "a.jpg", uploading: true }] })).toBe(false);
    expect(isFieldSatisfied(evidence, { ...ticked, sales_feiras_evidence: [{ id: "1", filename: "a.jpg" }] })).toBe(true);
  });

  it("names the statement months: the last three closed ones", () => {
    expect(expectedMonths(new Date(2026, 11, 2)).map((m) => m.label)).toEqual(["setembro", "outubro", "novembro"]);
    expect(expectedMonthsLabel(new Date(2026, 11, 2))).toBe("setembro, outubro e novembro de 2026");
    expect(expectedMonthsLabel(new Date(2027, 1, 10))).toBe("novembro e dezembro de 2026 e janeiro de 2027");
  });

  it("computes the margin instead of asking for it (review C24)", () => {
    const row = { sale: "100,00", cost: "50,00", card_fee_pct: "4", variable_costs: "5,00", other_costs: "1,00" };
    expect(productMargin(row)).toBeCloseTo(40);
    expect(formatMargin(row)).toBe("40%");
    expect(productMargin({ sale: "10,00" })).toBeNull();
    expect(formatMargin({ sale: "10,00", cost: "12,00" })).toBe("-20%");
    const prices = byId("price_items");
    expect(prices.columns.find((c) => c.key === "margin").type).toBe("computed");
    // The computed column never blocks a row.
    expect(isFieldSatisfied(prices, { has_business_bank_account: "sim", price_items: [{ name: "x", sale: "1,00", cost: "0,50" }] })).toBe(true);
  });

  it("refuses items the programme doesn't finance, per item (review C50/C51)", () => {
    const items = byId("purchase_items");
    const row = { description: "Farinha", cost: "300,00" };
    expect(isFieldSatisfied(items, { purchase_items: [{ ...row, category: "insumo" }] })).toBe(false);
    expect(items.validate([{ ...row, category: "insumo" }])).toMatch(/não financia insumos/);
    expect(isFieldSatisfied(items, { purchase_items: [{ ...row, category: "ferramenta_utensilio" }] })).toBe(true);
    expect(isFieldSatisfied(items, { purchase_items: [row] })).toBe(false); // category is required
  });

  it("lets the applicant top up items above the cap with their own money (review C16)", () => {
    const items = [
      { description: "Freezer", cost: "6.000,00", category: "maquina_equipamento" },
    ];
    const own = byId("own_funds_amount");
    expect(isFieldVisible(own, { purchase_items: items })).toBe(true);
    expect(isFieldVisible(own, { purchase_items: [{ ...items[0], cost: "4.000,00" }] })).toBe(false);
    const answers = applyComputed({ purchase_items: items, own_funds_amount: "1.000,00" });
    expect(loanAmount(answers)).toBe(5000);
    expect(answers.loan_amount).toBe("5.000,00");
    expect(isFieldSatisfied(byId("loan_amount"), answers)).toBe(true);
    expect(isFieldSatisfied(own, { purchase_items: items, own_funds_amount: "6.000,00" })).toBe(false);
  });

  it("blocks a CNPJ that isn't ATIVA and asks to confirm the registered activity", () => {
    const info = byId("cnpj_info");
    expect(isFieldSatisfied(info, { cnpj_info: { status: "ok", situacao: "INAPTA" } })).toBe(false);
    expect(isFieldSatisfied(info, { cnpj_info: { status: "ok", situacao: "BAIXADA" } })).toBe(false);
    // The rest of section B waits for a usable CNPJ.
    for (const id of ["cnae_match", "products_services", "purchase_items", "loan_amount", "investment_purpose"]) {
      expect(isFieldVisible(byId(id), { cnpj_info: { status: "ok", situacao: "BAIXADA" } })).toBe(false);
    }
    expect(isFieldVisible(byId("products_services"), { cnpj_info: { status: "indisponivel" } })).toBe(true);
    expect(isFieldVisible(byId("products_services"), {})).toBe(true);
    expect(isFieldSatisfied(info, { cnpj_info: { status: "ok", situacao: "ATIVA" } })).toBe(true);
    expect(isFieldSatisfied(info, { cnpj_info: { status: "indisponivel" } })).toBe(true);
    expect(isFieldSatisfied(info, {})).toBe(true);
    const cnae = byId("cnae_match");
    expect(isFieldVisible(cnae, { cnpj_info: { status: "ok" } })).toBe(true);
    expect(isFieldVisible(cnae, { cnpj_info: { status: "indisponivel" } })).toBe(false);
    const help = cnae.dynamic({ cnpj_info: { cnae_principal: { descricao: "Marmitas" }, cnaes_secundarios: [{ descricao: "Lanches" }] } }).help;
    expect(help).toBe("• Marmitas\n• Lanches");
  });

  it("explains each CNPJ status with its own next step", () => {
    const base = { status: "ok", situacao_data: "2025-03-10" };
    const closed = cnpjStatusProblem({ ...base, situacao: "BAIXADA", situacao_motivo: "EXTINCAO POR ENCERRAMENTO LIQUIDACAO VOLUNTARIA" });
    expect(closed.title).toBe("Este CNPJ foi encerrado");
    expect(closed.text).toMatch(/desde 10\/03\/2025 \(extincao por encerramento/);
    expect(closed.text).toMatch(/abrir um MEI novo/);
    expect(closed.help).toBe(true);
    const inapta = cnpjStatusProblem({ ...base, situacao: "INAPTA", situacao_motivo: "OMISSAO DE DECLARACOES" });
    expect(inapta.title).toBe("Este CNPJ está inapto");
    expect(inapta.text).toMatch(/regularizar/);
    expect(cnpjStatusProblem({ ...base, situacao: "SUSPENSA" }).title).toBe("Este CNPJ está suspenso");
    expect(cnpjStatusProblem({ ...base, situacao: "NULA" }).title).toBe("Este CNPJ foi anulado");
    expect(cnpjStatusProblem({ ...base, situacao: "ATIVA" })).toBeNull();
    expect(cnpjStatusProblem({ status: "indisponivel" })).toBeNull();
  });

  it("asks the impact as closed questions, with replacing equipment as an option (review C52/C53)", () => {
    expect(byId("investment_purpose").options.map((o) => o.value)).toContain("substituir_equipamento");
    expect(byId("expected_sales_change").options.map((o) => o.value)).toContain("manter");
    expect(byId("investment_impact").optional).toBe(true);
    expect(isFieldVisible(byId("expected_sales_increase"), { expected_sales_change: "manter" })).toBe(false);
  });

  it("asks where and for evidence only under ticked sales channels", () => {
    const where = byId("sales_feiras_where");
    const evidence = byId("sales_feiras_evidence");
    const base = { has_business_bank_account: "sim" };
    expect(isFieldVisible(where, { ...base, sales_channels: ["instagram"] })).toBe(false);
    expect(isFieldVisible(where, { ...base, sales_channels: ["feiras"] })).toBe(true);
    expect(isFieldVisible(evidence, { ...base, sales_channels: ["feiras"] })).toBe(true);
    expect(isFieldSatisfied(byId("sales_channels"), { ...base, sales_channels: [] })).toBe(false);
  });

  it("uses the agreed gender options and feminine race/colour forms (review C11/C12)", () => {
    expect(byId("gender").options.map((o) => o.label)).toEqual(["Mulher", "Homem", "Não binário", "Outro/Prefiro não responder"]);
    expect(byId("race_color").options.map((o) => o.label).slice(0, 5)).toEqual(["Preta", "Parda", "Branca", "Amarela", "Indígena"]);
  });

  it("offers 'Prefiro não responder' on the sensitive questions", () => {
    for (const id of ["gender", "race_color", "marital_status"]) {
      expect(byId(id).options.map((o) => o.value)).toContain("prefiro_nao_responder");
    }
  });
});

describe("review screen guard", () => {
  it("flags a section edited into an ineligible or invalid state", () => {
    const steps = buildSteps();
    const prontidao = steps.find((s) => s.key === "prontidao");
    const ok = {
      has_business_bank_account: "sim",
      bank_statement_files: [{ id: "1", status: "ok" }],
      pricing_basis: "valores",
      price_items: [{ name: "Acarajé", sale: "12,00", cost: "4,50" }],
      sales_channels: ["instagram"],
    };
    expect(incompleteSteps([prontidao], ok)).toEqual([]);
    // Switching to "no PJ account" no longer blocks; removing the statement with a PJ account does.
    expect(incompleteSteps([prontidao], { ...ok, has_business_bank_account: "nao" })).toEqual([]);
    expect(incompleteSteps([prontidao], { ...ok, bank_statement_files: undefined })).toEqual([prontidao]);
    const negocio = steps.find((s) => s.key === "seu_negocio");
    const items = [{ description: "Freezer", cost: "5.200,00", category: "maquina_equipamento" }];
    const b = applyComputed({
      cnpj: "11.222.333/0001-81",
      products_services: "x",
      investment_purpose: "aumentar_producao",
      expected_sales_change: "nao_sei",
      purchase_items: items,
    });
    expect(incompleteSteps([negocio], b)).toEqual([negocio]);
    expect(incompleteSteps([negocio], applyComputed({ ...b, own_funds_amount: "300,00", own_funds_how: "economias" }))).toEqual([]);
  });
});

describe("questionnaire steps", () => {
  it("are exactly the canvas's sections A–C and cover every field once", () => {
    const steps = buildSteps();
    expect(steps.map((s) => s.label)).toEqual(["Sobre você", "Seu negócio", "Como seu negócio funciona"]);
    const ids = steps.flatMap((s) => s.fields.map((f) => f.id));
    expect(ids.sort()).toEqual(FIELDS.map((f) => f.id).sort());
  });
});
