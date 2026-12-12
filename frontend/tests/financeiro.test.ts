// Regras puras do Financeiro (Fase H, lib/financeiro.ts): divisão com centavos, prévia de cada
// condição de pagamento, formulário da condição (rascunho -> API e volta), textos da linha
// (parcela, vencimento, origem) e a query da lista.
import { describe, expect, it } from "vitest";
import {
  addMonthsKey,
  defaultTermsDraft,
  describeTerms,
  draftFromTerms,
  dueText,
  financePath,
  installmentText,
  rowDescription,
  originHref,
  previewInstallments,
  splitAmount,
  tabFromQuery,
  termsFromDraft,
  todayKey,
  type Receivable,
} from "../lib/financeiro";

const today = "2026-12-08";

describe("divisão em parcelas", () => {
  it("o centavo que sobra vai na 1ª e a soma bate", () => {
    expect(splitAmount(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitAmount(25000, 1)).toEqual([25000]);
    const parts = splitAmount(123457, 12);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(123457);
  });

  it("meses mantêm o dia ou caem no último dia do mês", () => {
    expect(addMonthsKey("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsKey("2026-12-10", 2)).toBe("2027-02-10");
  });

  it("hoje é o dia de Brasília", () => {
    // 02:00 UTC do dia 9 ainda é dia 8 em Brasília.
    expect(todayKey(new Date("2026-12-09T02:00:00Z"))).toBe("2026-12-08");
  });
});

describe("prévia das condições", () => {
  it("à vista, cartão e faturado: 1 cobrança", () => {
    expect(previewInstallments({ type: "CASH" }, 25000, today)).toEqual([
      { label: "À vista", amountCents: 25000, due: "Na conclusão" },
    ]);
    expect(
      previewInstallments({ type: "CARD", cardInstallments: 10 }, 25000, today)[0]!.label,
    ).toBe("Cartão em 10x");
    expect(previewInstallments({ type: "INVOICED", days: 30 }, 100, today)[0]!.due).toBe(
      "30 dias após a conclusão",
    );
  });

  it("entrada + restante e parcelado direto", () => {
    expect(
      previewInstallments(
        { type: "DOWN_PAYMENT", downPercent: 30, restDueDate: null },
        10001,
        today,
      ),
    ).toEqual([
      { label: "Entrada", amountCents: 3000, due: "08/12/2026" },
      { label: "Restante", amountCents: 7001, due: "Na conclusão" },
    ]);
    expect(
      previewInstallments(
        { type: "INSTALLMENTS", count: 3, firstDueDate: "2027-01-31" },
        10000,
        today,
      ).map((r) => [r.amountCents, r.due]),
    ).toEqual([
      [3334, "31/01/2027"],
      [3333, "28/02/2027"],
      [3333, "31/03/2027"],
    ]);
    expect(previewInstallments({ type: "CASH" }, 0, today)).toEqual([]);
  });

  it("texto da condição", () => {
    expect(describeTerms(null)).toBe("À vista");
    expect(
      describeTerms({ type: "DOWN_PAYMENT", downCents: 5000, restDueDate: "2027-01-10" }),
    ).toBe("Entrada R$ 50,00 + restante em 10/01/2027");
  });
});

describe("formulário da condição", () => {
  const draft = defaultTermsDraft(today);

  it("padrão é à vista, com os outros campos já preenchidos", () => {
    expect(draft.type).toBe("CASH");
    expect(termsFromDraft(draft, 25000)).toEqual({ ok: true, terms: { type: "CASH" } });
    expect(draft.firstDueDate).toBe("2027-01-07");
  });

  it("converte cada condição e recusa valores fora da faixa", () => {
    expect(termsFromDraft({ ...draft, type: "CARD", cardInstallments: "12" }, 100)).toEqual({
      ok: true,
      terms: { type: "CARD", cardInstallments: 12 },
    });
    expect(termsFromDraft({ ...draft, type: "CARD", cardInstallments: "30" }, 100).ok).toBe(false);
    expect(termsFromDraft({ ...draft, type: "INSTALLMENTS", count: "1" }, 100).ok).toBe(false);
    expect(termsFromDraft({ ...draft, type: "INSTALLMENTS", count: "4" }, 3)).toEqual({
      ok: false,
      message: "Parcelas demais para este valor.",
    });
    expect(termsFromDraft({ ...draft, type: "INVOICED", days: "0" }, 100).ok).toBe(false);
    expect(
      termsFromDraft(
        { ...draft, type: "DOWN_PAYMENT", downMode: "value", downValue: "250,00" },
        25000,
      ),
    ).toEqual({ ok: false, message: "A entrada precisa ser menor que o total." });
    expect(
      termsFromDraft(
        {
          ...draft,
          type: "DOWN_PAYMENT",
          downMode: "value",
          downValue: "100",
          restOnCompletion: false,
          restDate: "2027-01-15",
        },
        25000,
      ),
    ).toEqual({
      ok: true,
      terms: { type: "DOWN_PAYMENT", downCents: 10000, restDueDate: "2027-01-15" },
    });
    expect(termsFromDraft({ ...draft, type: "DOWN_PAYMENT", downValue: "100" }, 25000).ok).toBe(
      false,
    );
  });

  it("entrada em R$: diferencia campo vazio de valor em formato errado", () => {
    const message = (downValue: string) => {
      const result = termsFromDraft(
        { ...draft, type: "DOWN_PAYMENT", downMode: "value", downValue },
        25000,
      );
      return result.ok ? null : result.message;
    };
    expect(message("")).toBe("Informe o valor da entrada.");
    expect(message("0")).toBe("Informe o valor da entrada.");
    expect(message("1,234.56")).toBe("Valor da entrada inválido. Use o formato 150,00.");
    expect(message("-50")).toBe("Valor da entrada inválido. Use o formato 150,00.");
  });

  it("condição gravada volta para o formulário (trocar a condição)", () => {
    const back = draftFromTerms(
      { type: "DOWN_PAYMENT", downCents: 12345, restDueDate: "2027-02-01" },
      today,
    );
    expect(back).toMatchObject({
      type: "DOWN_PAYMENT",
      downMode: "value",
      downValue: "123,45",
      restOnCompletion: false,
      restDate: "2027-02-01",
    });
    expect(termsFromDraft(back, 50000)).toEqual({
      ok: true,
      terms: { type: "DOWN_PAYMENT", downCents: 12345, restDueDate: "2027-02-01" },
    });
  });
});

describe("linha da lista", () => {
  const row: Receivable = {
    id: "r1",
    source: "WORK_ORDER",
    kind: "INSTALLMENT",
    description: "OS-00012 · Parcela 2/3",
    amountCents: 3333,
    dueDate: "2026-12-05",
    dueAfterCompletionDays: null,
    installment: 2,
    installmentCount: 3,
    cardInstallments: null,
    competence: null,
    status: "OPEN",
    situation: "OVERDUE",
    paidAt: null,
    paymentMethod: null,
    paidByName: null,
    notes: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    customer: { id: "c1", name: "Mariana" },
    origin: { type: "WORK_ORDER", id: "os1", code: "OS-00012" },
  };

  it("parcela n/N, ajuste, crédito e cartão", () => {
    expect(installmentText(row)).toBe("2/3");
    expect(installmentText({ ...row, kind: "ADJUSTMENT" })).toBe("Ajuste");
    expect(installmentText({ ...row, kind: "CREDIT" })).toBe("Crédito");
    expect(installmentText({ ...row, installmentCount: 1, cardInstallments: 6 })).toBe("Cartão 6x");
    expect(installmentText({ ...row, installmentCount: 1 })).toBe("");
  });

  it("descrição sem repetir o código e a parcela que já estão na linha", () => {
    expect(rowDescription(row)).toBe("");
    expect(rowDescription({ ...row, description: "OS-00012" })).toBe("");
    expect(rowDescription({ ...row, description: "OS-00012 · Entrada" })).toBe("Entrada");
    expect(
      rowDescription({
        ...row,
        description: "Mensalidade 12/2026 · CT-0001 Preventiva",
        origin: { type: "CONTRACT", id: "ct", code: "CT-0001" },
      }),
    ).toBe("Mensalidade 12/2026 · Preventiva");
    const manual = { type: "MANUAL", id: null, code: null } as const;
    expect(rowDescription({ ...row, description: "Visita · sábado", origin: manual })).toBe(
      "Visita · sábado",
    );
  });

  it("vencimento e pagamento", () => {
    expect(dueText(row, today)).toBe("Venceu em 05/12/2026");
    expect(dueText({ ...row, dueDate: today }, today)).toBe("Vence hoje");
    expect(dueText({ ...row, dueDate: null, dueAfterCompletionDays: 0 }, today)).toBe(
      "Vence na conclusão",
    );
    expect(dueText({ ...row, dueDate: null, dueAfterCompletionDays: 30 }, today)).toBe(
      "30 dias após a conclusão",
    );
    expect(dueText({ ...row, status: "PAID", paidAt: "2026-12-07" }, today)).toBe(
      "Paga em 07/12/2026",
    );
  });

  it("link da origem: OS sempre; contrato só para quem vê contratos", () => {
    expect(originHref(row, false)).toBe("/os/os1");
    const contract = { ...row, origin: { type: "CONTRACT" as const, id: "ct1", code: "CT-0001" } };
    expect(originHref(contract, true)).toBe("/contratos/ct1");
    expect(originHref(contract, false)).toBeNull();
  });

  it("query da lista e aba vinda do sino", () => {
    const url = new URL(
      financePath({
        tab: "overdue",
        page: 2,
        search: " OS-12 ",
        from: "2026-12-01",
        to: "2026-12-31",
        customerId: "c1",
        source: "CONTRACT",
      }),
      "http://x",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      tab: "overdue",
      page: "2",
      pageSize: "20",
      search: "OS-12",
      from: "2026-12-01",
      to: "2026-12-31",
      customerId: "c1",
      source: "CONTRACT",
    });
    expect(tabFromQuery("vencidas")).toBe("overdue");
    expect(tabFromQuery(null)).toBe("upcoming");
  });
});
