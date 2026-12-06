import { describe, expect, it } from "vitest";
import { isValidCnpj, isValidCpf, onlyDigits } from "../src/shared/documents.js";

describe("validação de CPF e CNPJ", () => {
  it("onlyDigits remove máscara", () => {
    expect(onlyDigits("12.345.678/0001-90")).toBe("12345678000190");
    expect(onlyDigits("(11) 98888-1234")).toBe("11988881234");
  });

  it.each(["529.982.247-25", "12345678909", "123.456.789-09"])("CPF válido: %s", (cpf) => {
    expect(isValidCpf(cpf)).toBe(true);
  });

  it.each([
    ["dígito errado", "529.982.247-24"],
    ["todos iguais", "111.111.111-11"],
    ["curto", "1234567890"],
    ["longo", "123456789091"],
    ["vazio", ""],
  ])("CPF inválido (%s)", (_, cpf) => {
    expect(isValidCpf(cpf)).toBe(false);
  });

  it.each(["11.222.333/0001-81", "11444777000161"])("CNPJ válido: %s", (cnpj) => {
    expect(isValidCnpj(cnpj)).toBe(true);
  });

  it.each([
    ["dígito errado", "11.222.333/0001-80"],
    ["segundo dígito errado", "11444777000162"],
    ["todos iguais", "00.000.000/0000-00"],
    ["curto", "1122233300018"],
    ["CPF no lugar de CNPJ", "52998224725"],
  ])("CNPJ inválido (%s)", (_, cnpj) => {
    expect(isValidCnpj(cnpj)).toBe(false);
  });
});
