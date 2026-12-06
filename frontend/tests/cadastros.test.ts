// Testes das regras dos cadastros (lib/cadastros.ts): query da lista, erros da API e validação.
import { describe, expect, it } from "vitest";
import { ApiError } from "../lib/api";
import {
  buildListQuery,
  conflictFromApi,
  customersApi,
  fieldErrorsFromApi,
  mergeOptions,
  validateCustomer,
  validateService,
  validateTechnician,
  type CustomerInput,
  type ServiceFormValues,
} from "../lib/cadastros";

describe("buildListQuery", () => {
  it("usa padrão de 20 por página e status ativo", () => {
    expect(buildListQuery({ page: 1 })).toBe("?page=1&pageSize=20&status=active");
  });
  it("inclui busca (sem espaços nas pontas) e filtros preenchidos", () => {
    const query = buildListQuery({
      page: 2,
      search: "  padaria ",
      status: "archived",
      filters: { type: "COMPANY", specialty: "" },
    });
    expect(query).toBe("?page=2&pageSize=20&status=archived&search=padaria&type=COMPANY");
  });
  it("codifica acentos e caracteres especiais", () => {
    expect(buildListQuery({ page: 1, filters: { category: "Climatização & Cia" } })).toContain(
      "category=Climatiza%C3%A7%C3%A3o+%26+Cia",
    );
  });
  it("monta os caminhos da API com o id codificado", () => {
    expect(customersApi.listPath({ page: 1 })).toBe(
      "/api/v1/customers?page=1&pageSize=20&status=active",
    );
    expect(customersApi.itemPath("a/b")).toBe("/api/v1/customers/a%2Fb");
  });
});

describe("mergeOptions", () => {
  it("junta sem repetir, ignorando maiúsculas e vazios", () => {
    expect(mergeOptions(["Elétrica", "Hidráulica"], ["elétrica", "Solar", " ", "Solar "])).toEqual([
      "Elétrica",
      "Hidráulica",
      "Solar",
    ]);
  });
});

describe("fieldErrorsFromApi", () => {
  it("lê details [{path, message}] com path em texto ou lista", () => {
    const err = new ApiError(400, "VALIDATION_ERROR", "Dados inválidos", [
      { path: "phone", message: "Telefone inválido" },
      { path: ["email"], message: "E-mail inválido" },
      { path: ["phone"], message: "segunda mensagem ignorada" },
    ]);
    expect(fieldErrorsFromApi(err)).toEqual({
      phone: "Telefone inválido",
      email: "E-mail inválido",
    });
  });
  it("ignora outros erros e details em formato inesperado", () => {
    expect(fieldErrorsFromApi(new ApiError(500, "INTERNAL", "x"))).toEqual({});
    expect(fieldErrorsFromApi(new ApiError(400, "VALIDATION_ERROR", "x", { a: 1 }))).toEqual({});
    expect(fieldErrorsFromApi(new Error("x"))).toEqual({});
  });
});

describe("conflictFromApi", () => {
  const err = new ApiError(409, "CUSTOMER_DOCUMENT_TAKEN", "Documento já cadastrado", {
    id: "c1",
    name: "Padaria Central",
    archived: true,
  });
  it("devolve o cadastro existente", () => {
    expect(conflictFromApi(err, "CUSTOMER_DOCUMENT_TAKEN")).toEqual({
      id: "c1",
      name: "Padaria Central",
      archived: true,
    });
  });
  it("ignora outro código ou details sem id", () => {
    expect(conflictFromApi(err, "SERVICE_NAME_TAKEN")).toBeNull();
    expect(
      conflictFromApi(new ApiError(409, "SERVICE_NAME_TAKEN", "x"), "SERVICE_NAME_TAKEN"),
    ).toBeNull();
  });
});

const customer: CustomerInput = {
  type: "COMPANY",
  name: "Padaria Central",
  phone: "(11) 98888-1234",
  document: "",
  email: "",
  city: "",
  address: "",
  notes: "",
};

describe("validateCustomer", () => {
  it("aceita só nome e telefone", () => {
    expect(validateCustomer(customer)).toEqual({});
  });
  it("exige nome e telefone", () => {
    const errors = validateCustomer({ ...customer, name: "  ", phone: "" });
    expect(errors.name).toBeDefined();
    expect(errors.phone).toBeDefined();
  });
  it("recusa nome curto e telefone sem DDD", () => {
    const errors = validateCustomer({ ...customer, name: "A", phone: "98888-1234" });
    expect(errors.name).toMatch(/2 a 120/);
    expect(errors.phone).toBeDefined();
  });
  it("confere CNPJ para empresa e CPF para pessoa", () => {
    expect(validateCustomer({ ...customer, document: "12.345.678/0001-00" }).document).toBe(
      "CNPJ inválido. Confira os números.",
    );
    expect(validateCustomer({ ...customer, document: "11.222.333/0001-81" }).document).toBe(
      undefined,
    );
    expect(
      validateCustomer({ ...customer, type: "PERSON", document: "123.456.789-00" }).document,
    ).toBe("CPF inválido. Confira os números.");
    // Um CNPJ válido não serve como CPF.
    expect(
      validateCustomer({ ...customer, type: "PERSON", document: "11.222.333/0001-81" }).document,
    ).toBeDefined();
  });
  it("confere e-mail só quando preenchido", () => {
    expect(validateCustomer({ ...customer, email: "contato" }).email).toBeDefined();
    expect(validateCustomer({ ...customer, email: "a@b.com" }).email).toBeUndefined();
  });
  it("respeita os limites de tamanho", () => {
    expect(validateCustomer({ ...customer, city: "x".repeat(81) }).city).toBeDefined();
    expect(validateCustomer({ ...customer, notes: "x".repeat(1001) }).notes).toBeDefined();
  });
});

describe("validateTechnician", () => {
  it("exige nome e telefone e confere e-mail", () => {
    const base = {
      name: "Marcos",
      phone: "11966661010",
      email: "",
      specialty: "",
      city: "",
      notes: "",
    };
    expect(validateTechnician(base)).toEqual({});
    const errors = validateTechnician({ ...base, name: "", phone: "123", email: "x@" });
    expect(Object.keys(errors).sort()).toEqual(["email", "name", "phone"]);
  });
});

describe("validateService", () => {
  const values: ServiceFormValues = {
    name: "  Instalação de split ",
    category: "Climatização",
    description: "",
    hours: "1",
    minutes: "30",
    price: "R$ 1.234,56",
  };
  it("converte duração e preço para a API", () => {
    expect(validateService(values)).toEqual({
      ok: true,
      input: {
        name: "Instalação de split",
        category: "Climatização",
        description: "",
        estimatedMinutes: 90,
        basePriceCents: 123456,
      },
    });
  });
  it("preço vazio vira R$ 0,00 e duração vazia vira null", () => {
    const result = validateService({ ...values, price: "", hours: "", minutes: "" });
    expect(result).toMatchObject({
      ok: true,
      input: { basePriceCents: 0, estimatedMinutes: null },
    });
  });
  it("exige nome e categoria", () => {
    const result = validateService({ ...values, name: "", category: " " });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(["category", "name"]);
  });
  it("recusa preço com letras, negativo ou acima do máximo", () => {
    for (const price of ["dez reais", "-10,00", "1.000.000,01"]) {
      const result = validateService({ ...values, price });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.basePriceCents).toBeDefined();
    }
  });
  it("recusa duração inválida", () => {
    const result = validateService({ ...values, minutes: "75" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.estimatedMinutes).toBeDefined();
  });
});
