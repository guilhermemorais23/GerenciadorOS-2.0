// Regras puras das cobranças (Fase H): divisão com centavos, cada condição de pagamento,
// recálculo no aditivo (ajuste e crédito), situação derivada, vencida calculada e o
// calendário da mensalidade do contrato.
import { describe, expect, it } from "vitest";
import {
  competenceDueDate,
  derivePaymentStatus,
  describeTerms,
  dueCompetences,
  paymentTermsSchema,
  planInstallments,
  rebalance,
  receivableSituation,
  splitAmount,
  termsIssue,
  type StoredPaymentTerms,
} from "../src/modules/finance/receivable-rules.js";

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const base = "2026-12-08";
const t = (terms: object) => ({ ...terms, baseDate: base }) as StoredPaymentTerms;

describe("divisão em parcelas", () => {
  it("o centavo que sobra vai na 1ª parcela e a soma bate", () => {
    expect(splitAmount(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitAmount(10001, 3)).toEqual([3335, 3333, 3333]);
    expect(splitAmount(5, 3)).toEqual([3, 1, 1]);
    const cases: [number, number][] = [
      [99999, 7],
      [1, 1],
      [123457, 12],
      [100_000_000, 48],
    ];
    for (const [total, n] of cases) {
      const parts = splitAmount(total, n);
      expect(parts).toHaveLength(n);
      expect(sum(parts)).toBe(total);
      expect(Math.max(...parts) - Math.min(...parts)).toBeLessThan(n);
    }
  });
});

describe("condições de pagamento", () => {
  it("à vista: 1 cobrança que vence na conclusão (ou no dia, se já concluída)", () => {
    const open = planInstallments(t({ type: "CASH" }), 25000, null);
    expect(open).toEqual([
      expect.objectContaining({
        amountCents: 25000,
        dueDate: null,
        dueAfterCompletionDays: 0,
        installment: 1,
        installmentCount: 1,
      }),
    ]);
    const done = planInstallments(t({ type: "CASH" }), 25000, "2026-12-10");
    expect(done[0]!.dueDate).toBe("2026-12-10");
  });

  it("entrada em % ou em valor (vence no dia da escolha) + restante na conclusão ou na data", () => {
    const pct = planInstallments(t({ type: "DOWN_PAYMENT", downPercent: 30 }), 10001, null);
    expect(pct.map((p) => [p.label, p.amountCents, p.dueDate])).toEqual([
      ["Entrada", 3000, base],
      ["Restante", 7001, null],
    ]);
    const value = planInstallments(
      t({ type: "DOWN_PAYMENT", downCents: 5000, restDueDate: "2027-01-15" }),
      20000,
      null,
    );
    expect(value.map((p) => [p.amountCents, p.dueDate, p.installment, p.installmentCount])).toEqual(
      [
        [5000, base, 1, 2],
        [15000, "2027-01-15", 2, 2],
      ],
    );
    expect(sum(value.map((p) => p.amountCents))).toBe(20000);
  });

  it("cartão: 1 cobrança, guarda em quantas vezes (só informação)", () => {
    const card = planInstallments(t({ type: "CARD", cardInstallments: 10 }), 120000, null);
    expect(card).toHaveLength(1);
    expect(card[0]).toMatchObject({ amountCents: 120000, cardInstallments: 10, dueDate: null });
  });

  it("parcelado direto: N parcelas mensais a partir da data, fim de mês ajustado", () => {
    const plan = planInstallments(
      t({ type: "INSTALLMENTS", count: 3, firstDueDate: "2027-01-31" }),
      10000,
      null,
    );
    expect(
      plan.map((p) => [p.amountCents, p.dueDate, `${p.installment}/${p.installmentCount}`]),
    ).toEqual([
      [3334, "2027-01-31", "1/3"],
      [3333, "2027-02-28", "2/3"],
      [3333, "2027-03-31", "3/3"],
    ]);
  });

  it("faturado: vence X dias após a conclusão (padrão 30)", () => {
    const parsed = paymentTermsSchema.parse({ type: "INVOICED" });
    expect(parsed).toEqual({ type: "INVOICED", days: 30 });
    expect(planInstallments(t(parsed), 5000, null)[0]).toMatchObject({
      dueDate: null,
      dueAfterCompletionDays: 30,
    });
    expect(planInstallments(t(parsed), 5000, "2026-12-20")[0]!.dueDate).toBe("2027-01-19");
  });

  it("total zero não gera cobrança; a soma é sempre o total", () => {
    expect(planInstallments(t({ type: "CASH" }), 0, null)).toEqual([]);
    for (const terms of [
      { type: "CASH" },
      { type: "CARD", cardInstallments: 3 },
      { type: "INVOICED", days: 15 },
      { type: "DOWN_PAYMENT", downPercent: 33 },
      { type: "INSTALLMENTS", count: 7, firstDueDate: "2027-02-01" },
    ]) {
      expect(sum(planInstallments(t(terms), 77777, null).map((p) => p.amountCents))).toBe(77777);
    }
  });

  it("validação: entrada em % ou valor (um só), entrada menor que o total, parcelas 2 a 48", () => {
    expect(paymentTermsSchema.safeParse({ type: "DOWN_PAYMENT" }).success).toBe(false);
    expect(
      paymentTermsSchema.safeParse({ type: "DOWN_PAYMENT", downPercent: 10, downCents: 100 })
        .success,
    ).toBe(false);
    expect(paymentTermsSchema.safeParse({ type: "DOWN_PAYMENT", downPercent: 100 }).success).toBe(
      false,
    );
    expect(
      paymentTermsSchema.safeParse({ type: "INSTALLMENTS", count: 49, firstDueDate: base }).success,
    ).toBe(false);
    expect(paymentTermsSchema.safeParse({ type: "BOLETO" }).success).toBe(false);
    expect(termsIssue({ type: "DOWN_PAYMENT", downCents: 5000 }, 5000)).toMatch(/menor/);
    expect(termsIssue({ type: "DOWN_PAYMENT", downCents: 4999 }, 5000)).toBeNull();
    expect(termsIssue({ type: "INSTALLMENTS", count: 4, firstDueDate: base }, 3)).toMatch(
      /Parcelas demais/,
    );
    expect(describeTerms({ type: "DOWN_PAYMENT", downPercent: 30, restDueDate: null })).toBe(
      "Entrada 30% + restante na conclusão",
    );
  });
});

describe("aditivo com parcela paga", () => {
  const rows = [
    { id: "a", kind: "INSTALLMENT", status: "PAID", amountCents: 3334, installment: 1 },
    { id: "b", kind: "INSTALLMENT", status: "OPEN", amountCents: 3333, installment: 2 },
    { id: "c", kind: "INSTALLMENT", status: "OPEN", amountCents: 3333, installment: 3 },
  ];

  it("total subiu: a diferença vira 1 parcela de ajuste", () => {
    expect(rebalance(rows, 12000)).toEqual({
      updates: [],
      cancels: [],
      create: { kind: "ADJUSTMENT", amountCents: 2000 },
    });
  });

  it("total caiu: sai das abertas da última para a primeira; zerada é cancelada", () => {
    expect(rebalance(rows, 6000)).toEqual({
      updates: [{ id: "b", amountCents: 2666 }],
      cancels: ["c"],
      create: null,
    });
  });

  it("caiu além do aberto: o resto vira crédito ao cliente (negativo)", () => {
    expect(rebalance(rows, 3000)).toEqual({
      updates: [],
      cancels: ["c", "b"],
      create: { kind: "CREDIT", amountCents: -334 },
    });
  });

  it("subiu de novo com crédito aberto: o crédito é abatido antes de criar ajuste", () => {
    const withCredit = [
      { id: "a", kind: "INSTALLMENT", status: "PAID", amountCents: 3334, installment: 1 },
      { id: "x", kind: "CREDIT", status: "OPEN", amountCents: -334, installment: 4 },
    ];
    expect(rebalance(withCredit, 3200)).toEqual({
      updates: [{ id: "x", amountCents: -134 }],
      cancels: [],
      create: null,
    });
    expect(rebalance(withCredit, 3500)).toEqual({
      updates: [],
      cancels: ["x"],
      create: { kind: "ADJUSTMENT", amountCents: 166 },
    });
  });

  it("o resultado sempre soma o novo total", () => {
    for (const total of [0, 1, 3334, 5000, 9999, 10000, 10001, 50000]) {
      const plan = rebalance(rows, total);
      const amounts = new Map(rows.map((r) => [r.id, r.amountCents]));
      for (const u of plan.updates) amounts.set(u.id, u.amountCents);
      for (const id of plan.cancels) amounts.delete(id);
      const after = sum([...amounts.values()]) + (plan.create?.amountCents ?? 0);
      expect(after).toBe(total);
    }
  });
});

describe("situação", () => {
  it("da OS é derivada: Pendente, Parcial, Paga (canceladas não contam)", () => {
    expect(derivePaymentStatus([])).toBeNull();
    expect(derivePaymentStatus([{ status: "OPEN", amountCents: 10 }])).toBe("PENDING");
    expect(
      derivePaymentStatus([
        { status: "PAID", amountCents: 10 },
        { status: "OPEN", amountCents: 10 },
      ]),
    ).toBe("PARTIAL");
    expect(
      derivePaymentStatus([
        { status: "PAID", amountCents: 10 },
        { status: "CANCELED", amountCents: 10 },
      ]),
    ).toBe("PAID");
  });

  it("vencida é calculada: aberta, com valor e vencimento antes de hoje", () => {
    const today = "2026-12-08";
    expect(
      receivableSituation({ status: "OPEN", amountCents: 1, dueDate: "2026-12-07" }, today),
    ).toBe("OVERDUE");
    expect(receivableSituation({ status: "OPEN", amountCents: 1, dueDate: today }, today)).toBe(
      "OPEN",
    );
    expect(receivableSituation({ status: "OPEN", amountCents: 1, dueDate: null }, today)).toBe(
      "OPEN",
    );
    expect(
      receivableSituation({ status: "OPEN", amountCents: -5, dueDate: "2026-01-01" }, today),
    ).toBe("OPEN");
    expect(
      receivableSituation({ status: "PAID", amountCents: 1, dueDate: "2026-01-01" }, today),
    ).toBe("PAID");
  });
});

describe("mensalidade do contrato", () => {
  const contract = {
    startDate: "2026-09-15",
    endDate: "2027-02-14",
    billingFrom: null,
    canceledDay: null,
  };

  it("do mês do início até o mês atual; nada antes do início", () => {
    expect(dueCompetences(contract, "2026-12-01")).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(dueCompetences(contract, "2026-08-31")).toEqual([]);
  });

  it("nada depois do fim da vigência nem depois do mês do cancelamento", () => {
    expect(dueCompetences(contract, "2027-06-10").at(-1)).toBe("2027-02");
    expect(dueCompetences({ ...contract, canceledDay: "2026-10-20" }, "2027-06-10")).toEqual([
      "2026-09",
      "2026-10",
    ]);
  });

  it("billingFrom (contrato antigo) começa no mês da atualização", () => {
    expect(dueCompetences({ ...contract, billingFrom: "2026-12" }, "2027-01-05")).toEqual([
      "2026-12",
      "2027-01",
    ]);
  });

  it("vencimento no dia escolhido, nunca antes do início", () => {
    expect(competenceDueDate("2026-10", 10, "2026-09-15")).toBe("2026-10-10");
    expect(competenceDueDate("2026-09", 10, "2026-09-15")).toBe("2026-09-15");
    expect(competenceDueDate("2027-02", 28, "2026-09-15")).toBe("2027-02-28");
  });
});
