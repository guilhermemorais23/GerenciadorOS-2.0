// Testes das regras dos contratos (lib/contratos.ts): caminhos, datas sem fuso, preventivas,
// formatação e validação do formulário.
import { describe, expect, it } from "vitest";
import {
  addMonthsToDay,
  centsToText,
  contractFormValues,
  contractListPath,
  contractMonths,
  contractPath,
  daysBetween,
  formatMonths,
  formatPeriodRange,
  generatedMessage,
  periodErrors,
  preventiveWhen,
  scheduleRows,
  validateCancelReason,
  validateContract,
  type ContractFormValues,
  type ContractWorkOrder,
} from "../lib/contratos";

const values = (extra: Partial<ContractFormValues> = {}): ContractFormValues => ({
  ...contractFormValues(),
  customerId: "c1",
  title: "Manutenção preventiva",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  monthly: "350,00",
  frequency: "MONTHLY",
  serviceId: "s1",
  ...extra,
});

describe("caminhos", () => {
  it("lista só com o que foi usado", () => {
    expect(contractListPath({ page: 1 })).toBe("/api/v1/contracts?page=1&pageSize=20");
    expect(contractListPath({ page: 2, search: " ct-1 ", situation: "EXPIRING" })).toBe(
      "/api/v1/contracts?page=2&pageSize=20&search=ct-1&situation=EXPIRING",
    );
    expect(contractPath("a/b")).toBe("/api/v1/contracts/a%2Fb");
  });
});

describe("datas sem fuso", () => {
  it("soma meses usando o último dia quando o mês é mais curto", () => {
    expect(addMonthsToDay("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsToDay("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsToDay("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsToDay("2026-01-01", 120)).toBe("2036-01-01");
  });
  it("conta dias entre datas", () => {
    expect(daysBetween("2026-12-07", "2026-12-10")).toBe(3);
    expect(daysBetween("2026-12-07", "2026-12-01")).toBe(-6);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
  });
  it("meses cheios da vigência (igual ao servidor)", () => {
    expect(contractMonths("2026-01-01", "2026-12-31")).toBe(12);
    expect(contractMonths("2026-01-15", "2026-02-14")).toBe(1);
    expect(contractMonths("2026-01-01", "2026-01-10")).toBe(1);
    expect(contractMonths("2026-02-01", "2026-01-01")).toBe(0);
  });
  it("formata vigência e meses", () => {
    expect(formatPeriodRange("2026-01-01", "2026-12-31")).toBe("01/01/2026 a 31/12/2026");
    expect(formatMonths(1)).toBe("1 mês");
    expect(formatMonths(12)).toBe("12 meses");
  });
});

describe("preventivas", () => {
  it("diz quando é a preventiva em relação a hoje", () => {
    expect(preventiveWhen("2026-12-04", "2026-12-07")).toEqual({
      label: "Atrasada há 3 dias",
      late: true,
    });
    expect(preventiveWhen("2026-12-06", "2026-12-07").label).toBe("Atrasada há 1 dia");
    expect(preventiveWhen("2026-12-07", "2026-12-07")).toEqual({ label: "Hoje", late: false });
    expect(preventiveWhen("2026-12-08", "2026-12-07").label).toBe("Amanhã");
    expect(preventiveWhen("2026-12-12", "2026-12-07").label).toBe("Em 5 dias");
  });
  it("marca no calendário as geradas, a próxima, as puladas e as futuras", () => {
    const wo: ContractWorkOrder = {
      id: "w1",
      code: "OS-00010",
      title: "Preventiva",
      status: "COMPLETED",
      scheduledDate: "2026-02-01",
      completedAt: null,
      period: "2026-02-01",
    };
    const rows = scheduleRows(
      ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"],
      [wo],
      "2026-03-01",
    );
    expect(rows.map((r) => r.state)).toEqual(["skipped", "generated", "next", "future"]);
    expect(rows[1]?.workOrder?.code).toBe("OS-00010");
    // Sem próxima (fim da vigência): o que não foi gerado ficou para trás.
    expect(scheduleRows(["2026-01-01"], [], null)[0]?.state).toBe("skipped");
  });
  it("201 e 200 viram o mesmo aviso com o código da OS", () => {
    const workOrder = { id: "w", code: "OS-00042", period: "2026-12-10" };
    expect(generatedMessage({ created: true, workOrder })).toBe("OS-00042 criada");
    expect(generatedMessage({ created: false, workOrder })).toContain("OS-00042 criada");
  });
});

describe("formulário", () => {
  it("centavos -> texto do campo", () => {
    expect(centsToText(0)).toBe("0,00");
    expect(centsToText(35000)).toBe("350,00");
    expect(centsToText(123456789)).toBe("1.234.567,89");
  });
  it("valida e converte o valor em centavos", () => {
    const result = validateContract(values({ monthly: "1.250,50", title: "  Preventiva " }));
    expect(result).toEqual({
      ok: true,
      input: {
        customerId: "c1",
        title: "Preventiva",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        monthlyCents: 125050,
        frequency: "MONTHLY",
        serviceId: "s1",
        equipmentIds: [],
        notes: "",
        billingDay: 10,
        generateMonthly: true,
      },
    });
    // R$ 0,00 vale (preventiva sem cobrança).
    expect(validateContract(values({ monthly: "0" })).ok).toBe(true);
  });
  it("obrigatórios: cliente, título, datas, valor, periodicidade e serviço", () => {
    const result = validateContract(
      values({
        customerId: "",
        title: "",
        startDate: "",
        endDate: "",
        monthly: "",
        frequency: "",
        serviceId: "",
      }),
    );
    expect(!result.ok && Object.keys(result.errors).sort()).toEqual([
      "customerId",
      "endDate",
      "frequency",
      "monthlyCents",
      "serviceId",
      "startDate",
      "title",
    ]);
  });
  it("valor inválido ou alto demais", () => {
    const bad = validateContract(values({ monthly: "abc" }));
    expect(!bad.ok && bad.errors.monthlyCents).toBe("Valor inválido. Use o formato 350,00.");
    const high = validateContract(values({ monthly: "1.000.000,01" }));
    expect(!high.ok && high.errors.monthlyCents).toContain("máximo");
  });
  it("dia do vencimento da mensalidade: 1 a 28", () => {
    const ok = validateContract(values({ billingDay: " 28 ", generateMonthly: false }));
    expect(ok.ok && [ok.input.billingDay, ok.input.generateMonthly]).toEqual([28, false]);
    for (const billingDay of ["", "0", "29", "1,5", "abc"]) {
      const bad = validateContract(values({ billingDay }));
      expect(!bad.ok && bad.errors.billingDay).toBe("O dia do vencimento vai de 1 a 28.");
    }
  });
  it("vigência: fim depois do início e até 10 anos", () => {
    expect(periodErrors("2026-01-01", "2026-01-01")).toEqual({});
    expect(periodErrors("2026-05-01", "2026-04-30").endDate).toBe(
      "O fim da vigência precisa ser depois do início.",
    );
    expect(periodErrors("2026-01-01", "2036-01-01")).toEqual({});
    expect(periodErrors("2026-01-01", "2036-01-02").endDate).toBe("A vigência vai até 10 anos.");
    expect(periodErrors("2026-02-30", "2026-03-01").startDate).toBe("Data inválida.");
    expect(periodErrors("", "").startDate).toBe("Informe o início da vigência.");
  });
  it("motivo do cancelamento: 3 a 500 letras", () => {
    expect(validateCancelReason("  ok ")).toBe("Explique o motivo em pelo menos 3 letras.");
    expect(validateCancelReason("Cliente encerrou")).toBeNull();
    expect(validateCancelReason("x".repeat(501))).toContain("500");
  });
});
