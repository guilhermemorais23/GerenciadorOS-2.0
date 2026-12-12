// Testes das funções puras de formatação/validação (lib/format.ts).
import { describe, expect, it } from "vitest";
import {
  formatDocument,
  formatDuration,
  formatMoney,
  formatPhone,
  isValidCnpj,
  isValidCpf,
  isValidEmail,
  isValidPhone,
  joinDuration,
  maskCnpj,
  maskCpf,
  maskDocument,
  maskPhone,
  onlyDigits,
  moneyInput,
  parseMoneyToCents,
  quantityInput,
  splitDuration,
} from "../lib/format";
import { parseQuantity } from "../lib/ordens";

describe("onlyDigits", () => {
  it("remove máscara, letras e espaços", () => {
    expect(onlyDigits("123.456.789-09")).toBe("12345678909");
    expect(onlyDigits("(11) 98888-1234")).toBe("11988881234");
    expect(onlyDigits("abc")).toBe("");
  });
  it("aceita nulo e indefinido", () => {
    expect(onlyDigits(null)).toBe("");
    expect(onlyDigits(undefined)).toBe("");
  });
});

describe("isValidCpf", () => {
  it("aceita CPF válido com e sem máscara", () => {
    expect(isValidCpf("123.456.789-09")).toBe(true);
    expect(isValidCpf("52998224725")).toBe(true);
  });
  it("recusa dígito verificador errado", () => {
    expect(isValidCpf("123.456.789-00")).toBe(false);
    expect(isValidCpf("123.456.789-08")).toBe(false);
    expect(isValidCpf("52998224724")).toBe(false);
  });
  it("recusa todos os dígitos iguais", () => {
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCpf("00000000000")).toBe(false);
  });
  it("recusa tamanho errado e vazio", () => {
    expect(isValidCpf("1234567890")).toBe(false);
    expect(isValidCpf("123456789091")).toBe(false);
    expect(isValidCpf("")).toBe(false);
  });
});

describe("isValidCnpj", () => {
  it("aceita CNPJ válido com e sem máscara", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("12345678000195")).toBe(true);
  });
  it("recusa dígito verificador errado", () => {
    expect(isValidCnpj("12.345.678/0001-00")).toBe(false);
    expect(isValidCnpj("11.222.333/0001-80")).toBe(false);
  });
  it("recusa todos os dígitos iguais", () => {
    expect(isValidCnpj("00.000.000/0000-00")).toBe(false);
    expect(isValidCnpj("11111111111111")).toBe(false);
  });
  it("recusa tamanho errado (um CPF não é CNPJ)", () => {
    expect(isValidCnpj("12345678909")).toBe(false);
    expect(isValidCnpj("")).toBe(false);
  });
});

describe("máscaras de documento", () => {
  it("maskCpf formata enquanto digita", () => {
    expect(maskCpf("")).toBe("");
    expect(maskCpf("123")).toBe("123");
    expect(maskCpf("1234")).toBe("123.4");
    expect(maskCpf("1234567")).toBe("123.456.7");
    expect(maskCpf("1234567890")).toBe("123.456.789-0");
    expect(maskCpf("12345678909")).toBe("123.456.789-09");
  });
  it("maskCpf corta no 11º dígito e ignora letras", () => {
    expect(maskCpf("12345678909999")).toBe("123.456.789-09");
    expect(maskCpf("12a3")).toBe("123");
  });
  it("maskCnpj formata enquanto digita", () => {
    expect(maskCnpj("12")).toBe("12");
    expect(maskCnpj("123")).toBe("12.3");
    expect(maskCnpj("12345678")).toBe("12.345.678");
    expect(maskCnpj("123456780")).toBe("12.345.678/0");
    expect(maskCnpj("1234567800019")).toBe("12.345.678/0001-9");
    expect(maskCnpj("12345678000190")).toBe("12.345.678/0001-90");
    expect(maskCnpj("1234567800019099")).toBe("12.345.678/0001-90");
  });
  it("maskDocument escolhe pela categoria do cliente", () => {
    expect(maskDocument("COMPANY", "12345678000190")).toBe("12.345.678/0001-90");
    expect(maskDocument("PERSON", "12345678909")).toBe("123.456.789-09");
    // Ao trocar de Empresa para Pessoa o valor é cortado no tamanho de um CPF.
    expect(maskDocument("PERSON", "12.345.678/0001-90")).toBe("123.456.780-00");
  });
  it("formatDocument exibe CPF/CNPJ pelo tamanho", () => {
    expect(formatDocument("12345678909")).toBe("123.456.789-09");
    expect(formatDocument("12345678000190")).toBe("12.345.678/0001-90");
    expect(formatDocument(null)).toBeNull();
    expect(formatDocument("")).toBeNull();
    expect(formatDocument("123")).toBe("123");
  });
});

describe("telefone", () => {
  it("maskPhone formata fixo e celular enquanto digita", () => {
    expect(maskPhone("")).toBe("");
    expect(maskPhone("1")).toBe("(1");
    expect(maskPhone("11")).toBe("(11");
    expect(maskPhone("113")).toBe("(11) 3");
    expect(maskPhone("113333")).toBe("(11) 3333");
    expect(maskPhone("1133334")).toBe("(11) 3333-4");
    expect(maskPhone("1133334444")).toBe("(11) 3333-4444");
    expect(maskPhone("11988881234")).toBe("(11) 98888-1234");
    expect(maskPhone("119888812345")).toBe("(11) 98888-1234");
  });
  it("isValidPhone aceita só 10 ou 11 dígitos", () => {
    expect(isValidPhone("(11) 3333-4444")).toBe(true);
    expect(isValidPhone("11988881234")).toBe(true);
    expect(isValidPhone("988881234")).toBe(false);
    expect(isValidPhone("119888812345")).toBe(false);
    expect(isValidPhone("")).toBe(false);
  });
  it("formatPhone exibe o telefone guardado em dígitos", () => {
    expect(formatPhone("1133334444")).toBe("(11) 3333-4444");
    expect(formatPhone("11988881234")).toBe("(11) 98888-1234");
    expect(formatPhone("12345")).toBe("12345");
    expect(formatPhone(null)).toBe("");
  });
});

describe("isValidEmail", () => {
  it("aceita formato comum e recusa sem @, sem domínio ou com espaço", () => {
    expect(isValidEmail("contato@empresa.com.br")).toBe(true);
    expect(isValidEmail("  a@b.co  ")).toBe(true);
    expect(isValidEmail("contato")).toBe(false);
    expect(isValidEmail("contato@empresa")).toBe(false);
    expect(isValidEmail("con tato@empresa.com")).toBe(false);
  });
});

describe("formatMoney", () => {
  it("usa o formato exato 'R$ 1.234,56' com espaço comum (não o U+00A0 do Intl)", () => {
    expect(formatMoney(123456)).toBe("R$ 1.234,56");
    expect(formatMoney(123456).charCodeAt(2)).toBe(32);
  });
  it("formata zero, centavos e milhões", () => {
    expect(formatMoney(0)).toBe("R$ 0,00");
    expect(formatMoney(5)).toBe("R$ 0,05");
    expect(formatMoney(1000)).toBe("R$ 10,00");
    expect(formatMoney(100000000)).toBe("R$ 1.000.000,00");
  });
  it("mostra valor negativo com sinal antes", () => {
    expect(formatMoney(-1050)).toBe("-R$ 10,50");
  });
});

describe("moneyInput (o que entra no campo de dinheiro)", () => {
  it("letras e símbolos não entram", () => {
    expect(moneyInput("abc")).toBe("");
    expect(moneyInput("xfg,mfnjkm")).toBe(",");
    expect(moneyInput("12a3")).toBe("123");
    expect(moneyInput("R$ 1.234,56")).toBe("1.234,56");
    expect(moneyInput("-")).toBe("");
  });
  it("uma vírgula só e até 2 casas", () => {
    expect(moneyInput("10,")).toBe("10,");
    expect(moneyInput("10,,5")).toBe("10,5");
    expect(moneyInput("10,567")).toBe("10,56");
    expect(moneyInput("10,5.6")).toBe("10,56");
  });
  it("mantém ponto de milhar e ponto decimal do celular", () => {
    expect(moneyInput("1.234")).toBe("1.234");
    expect(moneyInput("10.5")).toBe("10.5");
  });
  it("valor colado que mudaria de número fica como está e é recusado", () => {
    for (const text of ["1,234.56", "1,234,567", "-50", "-1.234,56"]) {
      expect(moneyInput(text)).toBe(text);
      expect(parseMoneyToCents(moneyInput(text))).toBeNull();
    }
  });
});

describe("quantityInput (o que entra no campo de quantidade)", () => {
  it("só números e um separador, com até 3 casas", () => {
    expect(quantityInput("1,5 m")).toBe("1,5");
    expect(quantityInput("1.2345")).toBe("1.234");
    expect(quantityInput("1,2,3")).toBe("1,23");
    expect(quantityInput("três")).toBe("");
  });
  it("quantidade colada que mudaria de número fica como está e é recusada", () => {
    for (const text of ["1.234,5", "1,234.5", "1.234.567", "-2"]) {
      expect(quantityInput(text)).toBe(text);
      expect(parseQuantity(quantityInput(text))).toBeNull();
    }
  });
});

describe("parseMoneyToCents", () => {
  it("aceita vírgula decimal e ponto de milhar", () => {
    expect(parseMoneyToCents("1.234,56")).toBe(123456);
    expect(parseMoneyToCents("1234,5")).toBe(123450);
    expect(parseMoneyToCents("0,99")).toBe(99);
    expect(parseMoneyToCents("10,")).toBe(1000);
    expect(parseMoneyToCents("1.000.000,00")).toBe(100000000);
  });
  it("aceita 'R$' e espaços", () => {
    expect(parseMoneyToCents("R$ 10")).toBe(1000);
    expect(parseMoneyToCents("r$150,00")).toBe(15000);
    expect(parseMoneyToCents("  250  ")).toBe(25000);
    expect(parseMoneyToCents("R$ 1.234,56")).toBe(123456);
  });
  it("sem vírgula: ponto com 3 dígitos é milhar, com 1-2 dígitos é decimal", () => {
    expect(parseMoneyToCents("1.234")).toBe(123400);
    expect(parseMoneyToCents("10.5")).toBe(1050);
    expect(parseMoneyToCents("1234.56")).toBe(123456);
  });
  it("recusa letras, vazio e valor negativo", () => {
    expect(parseMoneyToCents("abc")).toBeNull();
    expect(parseMoneyToCents("12a,00")).toBeNull();
    expect(parseMoneyToCents("")).toBeNull();
    expect(parseMoneyToCents("   ")).toBeNull();
    expect(parseMoneyToCents("R$")).toBeNull();
    expect(parseMoneyToCents("-10,00")).toBeNull();
  });
  it("recusa mais de 2 casas e milhar mal agrupado", () => {
    expect(parseMoneyToCents("10,999")).toBeNull();
    expect(parseMoneyToCents("1.23,00")).toBeNull();
    expect(parseMoneyToCents("1,234,56")).toBeNull();
    expect(parseMoneyToCents("1.2345")).toBeNull();
  });
});

describe("duração", () => {
  it("formatDuration", () => {
    expect(formatDuration(90)).toBe("1 h 30 min");
    expect(formatDuration(180)).toBe("3 h");
    expect(formatDuration(45)).toBe("45 min");
    expect(formatDuration(null)).toBe("não informada");
    expect(formatDuration(undefined)).toBe("não informada");
  });
  it("splitDuration separa horas e minutos", () => {
    expect(splitDuration(90)).toEqual({ hours: 1, minutes: 30 });
    expect(splitDuration(45)).toEqual({ hours: 0, minutes: 45 });
    expect(splitDuration(10080)).toEqual({ hours: 168, minutes: 0 });
  });
  it("joinDuration junta os campos do formulário", () => {
    expect(joinDuration("1", "30")).toEqual({ ok: true, minutes: 90 });
    expect(joinDuration("3", "")).toEqual({ ok: true, minutes: 180 });
    expect(joinDuration("", "45")).toEqual({ ok: true, minutes: 45 });
    expect(joinDuration(2, 15)).toEqual({ ok: true, minutes: 135 });
  });
  it("joinDuration: vazio ou zero é 'não informada'", () => {
    expect(joinDuration("", "")).toEqual({ ok: true, minutes: null });
    expect(joinDuration("0", "0")).toEqual({ ok: true, minutes: null });
  });
  it("joinDuration recusa letras, negativos, minutos > 59 e mais de 7 dias", () => {
    expect(joinDuration("1h", "")).toMatchObject({ ok: false });
    expect(joinDuration("-1", "")).toMatchObject({ ok: false });
    expect(joinDuration("1,5", "")).toMatchObject({ ok: false });
    expect(joinDuration("1", "60")).toMatchObject({ ok: false });
    expect(joinDuration("168", "1")).toMatchObject({ ok: false });
    expect(joinDuration("168", "0")).toEqual({ ok: true, minutes: 10080 });
  });
  it("split + join voltam ao mesmo valor", () => {
    for (const total of [1, 59, 60, 61, 125, 10080]) {
      const { hours, minutes } = splitDuration(total);
      expect(joinDuration(hours, minutes)).toEqual({ ok: true, minutes: total });
    }
  });
});
