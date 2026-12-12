// Testes das regras puras dos Relatórios (lib/relatorios.ts): períodos prontos, validação do
// período personalizado, formatação (duração, números, rótulos, eixo) e o CSV para o Excel.
import { describe, expect, it } from "vitest";
import {
  CSV_BOM,
  analyticsPath,
  axisLabelIndexes,
  buildCsv,
  csvFileName,
  csvMoney,
  csvNumber,
  formatBucketLabel,
  formatBucketLong,
  formatHoursMinutes,
  formatNumberBR,
  formatRangeBR,
  isEmptyOverview,
  money,
  niceTicks,
  percent,
  presetRange,
  rangeDays,
  reportCsvRows,
  utcOffsetMinutes,
  validateRange,
  type AnalyticsOverview,
} from "../lib/relatorios";

// 07/12/2026 às 10h (hora local do computador que roda o teste).
const today = new Date(2026, 11, 7, 10, 0);

describe("relatórios: períodos prontos", () => {
  it("últimos 7, 30 e 90 dias contam hoje", () => {
    expect(presetRange("7d", today)).toEqual({ from: "2026-12-01", to: "2026-12-07" });
    expect(presetRange("30d", today)).toEqual({ from: "2026-11-08", to: "2026-12-07" });
    expect(presetRange("90d", today)).toEqual({ from: "2026-09-09", to: "2026-12-07" });
    expect(rangeDays(presetRange("7d", today))).toBe(7);
    expect(rangeDays(presetRange("30d", today))).toBe(30);
    expect(rangeDays(presetRange("90d", today))).toBe(90);
  });

  it("este mês vai do dia 1 até hoje; mês passado é o mês inteiro", () => {
    expect(presetRange("this-month", today)).toEqual({ from: "2026-12-01", to: "2026-12-07" });
    expect(presetRange("last-month", today)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("mês passado em janeiro volta para dezembro do ano anterior; fevereiro bissexto", () => {
    expect(presetRange("last-month", new Date(2027, 0, 15))).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(presetRange("last-month", new Date(2028, 2, 1))).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });

  it("personalizado começa nos últimos 30 dias", () => {
    expect(presetRange("custom", today)).toEqual(presetRange("30d", today));
  });
});

describe("relatórios: período personalizado", () => {
  it("aceita um dia só e até 366 dias", () => {
    expect(validateRange({ from: "2026-12-07", to: "2026-12-07" })).toBeNull();
    expect(validateRange({ from: "2025-12-07", to: "2026-12-07" })).toBeNull(); // 366 dias
  });

  it("recusa vazio, data inválida, fim antes do início e mais de 1 ano", () => {
    expect(validateRange({ from: "", to: "2026-12-07" })).toMatch(/início/);
    expect(validateRange({ from: "2026-02-30", to: "2026-12-07" })).toBe("Data inválida.");
    expect(validateRange({ from: "2026-12-08", to: "2026-12-07" })).toMatch(/depois/);
    expect(validateRange({ from: "2025-12-06", to: "2026-12-07" })).toMatch(/1 ano/);
  });

  it("monta o caminho da API com o fuso do navegador", () => {
    expect(analyticsPath({ from: "2026-11-08", to: "2026-12-07" }, -180)).toBe(
      "/api/v1/analytics/overview?from=2026-11-08&to=2026-12-07&utcOffsetMinutes=-180",
    );
    // getTimezoneOffset() de Brasília é +180: a API quer -180.
    const brasilia = { getTimezoneOffset: () => 180 } as Date;
    expect(utcOffsetMinutes(brasilia)).toBe(-180);
    const utc = { getTimezoneOffset: () => 0 } as Date;
    expect(Object.is(utcOffsetMinutes(utc), 0)).toBe(true); // nunca "-0"
  });

  it("período por extenso", () => {
    expect(formatRangeBR({ from: "2026-11-08", to: "2026-12-07" })).toBe("08/11/2026 a 07/12/2026");
    expect(formatRangeBR({ from: "2026-12-07", to: "2026-12-07" })).toBe("07/12/2026");
  });
});

describe("relatórios: formatação", () => {
  it("tempo médio curto", () => {
    expect(formatHoursMinutes(150)).toBe("2h30");
    expect(formatHoursMinutes(125)).toBe("2h05");
    expect(formatHoursMinutes(120)).toBe("2h");
    expect(formatHoursMinutes(45)).toBe("45min");
    expect(formatHoursMinutes(0)).toBe("0min");
    expect(formatHoursMinutes(89.6)).toBe("1h30");
    expect(formatHoursMinutes(null)).toBe("—");
  });

  it("números no formato brasileiro", () => {
    expect(formatNumberBR(1234)).toBe("1.234");
    expect(formatNumberBR(1.5)).toBe("1,5");
    expect(formatNumberBR(0.1 + 0.2)).toBe("0,3");
    expect(formatNumberBR(1234567.125)).toBe("1.234.567,125");
  });

  it("rótulos do gráfico por dia e por mês", () => {
    expect(formatBucketLabel("2026-12-06", "day")).toBe("06/12");
    expect(formatBucketLabel("2026-12", "month")).toBe("dez/26");
    expect(formatBucketLong("2026-03", "month")).toBe("março de 2026");
    expect(formatBucketLong("2026-12-06", "day")).toBe("06/12/2026");
  });

  it("escala redonda do eixo", () => {
    expect(niceTicks(0)).toEqual([0, 1]);
    expect(niceTicks(3)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(38)).toEqual([0, 10, 20, 30, 40]);
    expect(niceTicks(101).at(-1)).toBeGreaterThanOrEqual(101);
  });

  it("rótulos do eixo X espalhados, com o primeiro e o último", () => {
    expect(axisLabelIndexes(0)).toEqual([]);
    expect(axisLabelIndexes(3)).toEqual([0, 1, 2]);
    const idx = axisLabelIndexes(30, 6);
    expect(idx[0]).toBe(0);
    expect(idx.at(-1)).toBe(29);
    expect(idx.length).toBeLessThanOrEqual(6);
  });

  it("porcentagem sem dividir por zero", () => {
    expect(percent(1, 4)).toBe(25);
    expect(percent(0, 0)).toBe(0);
  });
});

describe("relatórios: CSV para o Excel em português", () => {
  it("BOM, separador ';', aspas escapadas e CRLF", () => {
    const csv = buildCsv([
      ["Nome", "Qtd"],
      ['Ar "split"; 12k', 2],
    ]);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv).toBe(`${CSV_BOM}"Nome";"Qtd"\r\n"Ar ""split""; 12k";"2"\r\n`);
  });

  it("números com vírgula decimal e sem milhar; dinheiro com 2 casas", () => {
    expect(csvNumber(1.5)).toBe("1,5");
    expect(csvNumber(1234)).toBe("1234");
    expect(csvMoney(123456)).toBe("1234,56");
    expect(csvMoney(5)).toBe("0,05");
    expect(buildCsv([[money(100050), null, undefined]])).toBe(`${CSV_BOM}"1000,50";"";""\r\n`);
  });

  it("texto que parece fórmula não vira fórmula no Excel", () => {
    expect(buildCsv([["=HIPERLINK(1)", "+5", "-x", "@a"]])).toBe(
      `${CSV_BOM}"'=HIPERLINK(1)";"'+5";"'-x";"'@a"\r\n`,
    );
  });

  const data: AnalyticsOverview = {
    period: { from: "2026-12-01", to: "2026-12-02", bucket: "day" },
    truncated: false,
    volume: [
      { key: "2026-12-01", opened: 3, completed: 1 },
      { key: "2026-12-02", opened: 0, completed: 2 },
    ],
    totals: { opened: 3, completed: 3 },
    statuses: [
      { status: "COMPLETED", count: 3 },
      { status: "OPEN", count: 1 },
    ],
    services: [{ name: "Limpeza", quantity: 1.5, totalCents: 27000 }],
    technicians: [{ name: "Ana", completed: 2, averageMinutes: 150 }],
    revenue: {
      receivedCents: 10000,
      receivedCount: 1,
      receivableCents: 5050,
      receivableCount: 2,
      overdueCents: 2050,
      overdueCount: 1,
    },
    ticket: { averageCents: 5016, count: 3, totalCents: 15050 },
    equipment: [
      { id: "e1", code: "EQ-0001", name: "Split", customerName: "Padaria", workOrders: 2 },
    ],
    contracts: { active: 4, expiring: 1, monthlyCents: 90000 },
  };

  it("cada bloco gera cabeçalho e linhas", () => {
    expect(reportCsvRows("volume", data)).toEqual([
      ["Dia", "OS abertas", "OS concluídas"],
      ["01/12/2026", 3, 1],
      ["02/12/2026", 0, 2],
      ["Total", 3, 3],
    ]);
    expect(reportCsvRows("status", data)[1]).toEqual(["Concluída", 3, 75]);
    expect(reportCsvRows("servicos", data)[1]).toEqual(["Limpeza", 1.5, { cents: 27000 }]);
    expect(reportCsvRows("tecnicos", data)[1]).toEqual(["Ana", 2, 150, "2h30"]);
    expect(reportCsvRows("faturamento", data)[2]).toEqual(["A receber", 2, { cents: 5050 }]);
    expect(reportCsvRows("faturamento", data)[3]).toEqual([
      "Inadimplência (vencido em aberto)",
      1,
      { cents: 2050 },
    ]);
    expect(reportCsvRows("equipamentos", data)[1]).toEqual(["EQ-0001", "Split", "Padaria", 2]);
    expect(reportCsvRows("contratos", data)[1]).toEqual(["Contratos ativos", 4]);
    expect(buildCsv(reportCsvRows("servicos", data))).toContain('"Limpeza";"1,5";"270,00"');
  });

  it("nome do arquivo com o bloco e o período", () => {
    expect(csvFileName("volume", { from: "2026-11-08", to: "2026-12-07" })).toBe(
      "relatorio-volume-2026-11-08_a_2026-12-07.csv",
    );
  });

  it("período sem dados", () => {
    expect(isEmptyOverview(data)).toBe(false);
    expect(
      isEmptyOverview({
        ...data,
        totals: { opened: 0, completed: 0 },
        revenue: {
          receivedCents: 0,
          receivedCount: 0,
          receivableCents: 0,
          receivableCount: 0,
          overdueCents: 0,
          overdueCount: 0,
        },
      }),
    ).toBe(true);
  });
});
