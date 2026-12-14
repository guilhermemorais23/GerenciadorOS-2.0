import { describe, expect, it } from "vitest";
import {
  companyDraftFrom,
  companyPayload,
  needsSetupScreen,
  skipSetupPayload,
  validateUserName,
  validateCompany,
  type Company,
} from "../lib/empresa";

const company: Company = {
  name: "Climatiza Ltda",
  document: "11222333000181",
  phone: "83999998888",
  email: "contato@climatiza.com",
  address: null,
  hasLogo: false,
  needsSetup: true,
};

describe("dados da empresa", () => {
  it("converte o salvo para o formulário com máscaras (nulo vira vazio)", () => {
    expect(companyDraftFrom(company)).toEqual({
      name: "Climatiza Ltda",
      document: "11.222.333/0001-81",
      phone: "(83) 99999-8888",
      email: "contato@climatiza.com",
      address: "",
    });
  });

  it("exige o nome (2 a 120) e valida os demais campos", () => {
    const draft = companyDraftFrom(company);
    expect(validateCompany(draft)).toEqual({});
    expect(validateCompany({ ...draft, name: " " }).name).toMatch(/nome/i);
    expect(validateCompany({ ...draft, name: "A" }).name).toBeTruthy();
    expect(validateCompany({ ...draft, name: "a".repeat(121) }).name).toBeTruthy();
    const bad = validateCompany({
      ...draft,
      document: "11.222.333/0001-00",
      phone: "8399",
      email: "x@",
      address: "a".repeat(201),
    });
    expect(Object.keys(bad).sort()).toEqual(["address", "document", "email", "phone"]);
    // Vazio é permitido (apaga o dado).
    expect(validateCompany({ ...draft, document: "", phone: "", email: "" })).toEqual({});
  });

  it("manda só o que mudou, com números puros e null para apagar", () => {
    const saved = companyDraftFrom(company);
    expect(companyPayload(saved, saved)).toEqual({});
    expect(
      companyPayload(
        {
          name: "  Nova Ltda ",
          document: "",
          phone: "(83) 3333-4444",
          email: " NOVO@x.com ",
          address: " Rua A, 10 ",
        },
        saved,
      ),
    ).toEqual({
      name: "Nova Ltda",
      document: null,
      phone: "8333334444",
      email: "novo@x.com",
      address: "Rua A, 10",
    });
  });

  it("'Salvar e começar' manda o que mudou e finishSetup; 'Preencher depois' só finishSetup", () => {
    const saved = companyDraftFrom(company);
    expect(companyPayload(saved, saved, { finishSetup: true })).toEqual({ finishSetup: true });
    expect(companyPayload({ ...saved, address: "Rua B" }, saved, { finishSetup: true })).toEqual({
      address: "Rua B",
      finishSetup: true,
    });
    expect(skipSetupPayload()).toEqual({ finishSetup: true });
    // Boas-vindas em 2 passos: o nome da pessoa vai junto.
    expect(skipSetupPayload(" Ana ")).toEqual({ userName: "Ana", finishSetup: true });
    expect(companyPayload(saved, saved, { finishSetup: true, userName: "Ana" })).toEqual({
      userName: "Ana",
      finishSetup: true,
    });
  });

  it("valida o nome da pessoa", () => {
    expect(validateUserName("Ana")).toBe("");
    expect(validateUserName(" ")).toBeTruthy();
    expect(validateUserName("A")).toBeTruthy();
    expect(validateUserName("a".repeat(121))).toBeTruthy();
  });

  it("a tela de boas-vindas só aparece para empresa com needsSetup", () => {
    expect(needsSetupScreen({ kind: "organization", organization: { needsSetup: true } })).toBe(
      true,
    );
    expect(needsSetupScreen({ kind: "organization", organization: { needsSetup: false } })).toBe(
      false,
    );
    expect(needsSetupScreen({ kind: "organization", organization: {} })).toBe(false);
    expect(needsSetupScreen({ kind: "platform" })).toBe(false);
  });
});
