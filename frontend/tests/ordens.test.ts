// Testes das regras puras de OS e Agenda (lib/ordens.ts). As datas são montadas no horário
// local (new Date(ano, mês, dia, hora)), então os testes valem em qualquer fuso.
import { describe, expect, it } from "vitest";
import {
  AGENDA_HOUR_PX,
  addDays,
  canOpenOrders,
  chartPaths,
  donutGradient,
  statusShares,
  orderFieldErrors,
  agendaBlock,
  agendaColor,
  dateToLocalInput,
  describeEvent,
  displayStatus,
  draftsTotal,
  draftTotal,
  eventTone,
  formatHours,
  itemEditRules,
  itemsChanged,
  quoteBadge,
  quoteBlockedTransitions,
  quoteDraftHint,
  validateItemsChangeReason,
  formatQuantity,
  formatSchedule,
  formatWeekRange,
  isDraftPricePending,
  itemTotalCents,
  itemsPayload,
  layoutLanes,
  localDateToDate,
  localInputToDate,
  orderListPath,
  parseQuantity,
  pendingPriceCount,
  priorityClass,
  startOfWeek,
  touchesDay,
  validateOrderForm,
  validateReopenReason,
  type ItemDraft,
  type OrderFormValues,
} from "../lib/ordens";

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

describe("datas do formulário", () => {
  it("converte datetime-local nos dois sentidos", () => {
    const date = localInputToDate("2026-12-06T14:30");
    expect(date?.getTime()).toBe(local(2026, 12, 6, 14, 30).getTime());
    expect(dateToLocalInput(local(2026, 1, 5, 8, 5))).toBe("2026-01-05T08:05");
    expect(dateToLocalInput(null)).toBe("");
  });

  it("recusa data impossível ou incompleta", () => {
    expect(localInputToDate("2026-02-30T10:00")).toBeNull();
    expect(localInputToDate("2026-12-06")).toBeNull();
    expect(localInputToDate("")).toBeNull();
    expect(localDateToDate("2026-13-01")).toBeNull();
    expect(localDateToDate("2026-12-01")?.getTime()).toBe(local(2026, 12, 1).getTime());
  });

  it("semana começa na segunda", () => {
    // 06/12/2026 é domingo -> segunda 30/11.
    expect(startOfWeek(local(2026, 12, 6, 15)).getTime()).toBe(local(2026, 11, 30).getTime());
    expect(startOfWeek(local(2026, 11, 30, 9)).getTime()).toBe(local(2026, 11, 30).getTime());
    expect(formatWeekRange(local(2026, 11, 30))).toBe("30 nov – 06 dez, 2026");
  });

  it("formata o agendamento no mesmo dia e em dias diferentes", () => {
    const a = local(2026, 12, 6, 14).toISOString();
    const b = local(2026, 12, 6, 16).toISOString();
    const c = local(2026, 12, 7, 10).toISOString();
    expect(formatSchedule(a, b)).toBe("06 dez · 14:00–16:00");
    expect(formatSchedule(a, c)).toBe("06 dez, 14:00 – 07 dez, 10:00");
    expect(formatSchedule(null, null)).toBe("Sem data marcada");
  });
});

describe("lista de OS", () => {
  it("monta a query só com os filtros usados; período inclui o dia final inteiro", () => {
    const path = orderListPath({
      page: 2,
      search: "  compressor ",
      tab: "overdue",
      priority: "HIGH",
      fromDate: "2026-12-01",
      toDate: "2026-12-06",
    });
    const url = new URL(path, "http://x");
    expect(url.pathname).toBe("/api/v1/work-orders");
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("search")).toBe("compressor");
    expect(url.searchParams.get("overdue")).toBe("true");
    expect(url.searchParams.get("status")).toBeNull();
    expect(url.searchParams.get("priority")).toBe("HIGH");
    expect(url.searchParams.get("from")).toBe(local(2026, 12, 1).toISOString());
    expect(url.searchParams.get("to")).toBe(local(2026, 12, 7).toISOString());
    const plain = new URL(orderListPath({ page: 1, tab: "COMPLETED" }), "http://x");
    expect(plain.searchParams.get("status")).toBe("COMPLETED");
    expect([...plain.searchParams.keys()].sort()).toEqual(["page", "pageSize", "status"]);
  });

  it("atrasada aparece no lugar do status; prioridade usa a classe antiga", () => {
    expect(displayStatus({ status: "SCHEDULED", overdue: true })).toEqual({
      label: "Atrasada",
      tone: "red",
    });
    expect(displayStatus({ status: "IN_PROGRESS", overdue: false }).label).toBe("Em andamento");
    expect(priorityClass("MEDIUM")).toBe("priority priority-média");
    expect(priorityClass("URGENT")).toBe("priority priority-urgente");
  });
});

describe("itens e total", () => {
  const item = (over: Partial<ItemDraft> = {}): ItemDraft => ({
    key: "k",
    kind: "MATERIAL",
    serviceId: null,
    description: "Filtro",
    quantity: "2",
    price: "10,50",
    ...over,
  });

  it("quantidade aceita vírgula ou ponto, até 3 casas, maior que 0 e até 10.000", () => {
    expect(parseQuantity("3")).toBe(3);
    expect(parseQuantity("1,5")).toBe(1.5);
    expect(parseQuantity("1.5")).toBe(1.5);
    expect(parseQuantity(" 0,25 ")).toBe(0.25);
    expect(parseQuantity("2,125")).toBe(2.125);
    expect(parseQuantity("0,001")).toBe(0.001);
    expect(parseQuantity("10000")).toBe(10000);
    expect(parseQuantity("10000,0")).toBe(10000);
    // Recusados: zero, negativo, mais de 3 casas, acima do limite, vazio e milhar.
    expect(parseQuantity("0")).toBeNull();
    expect(parseQuantity("0,000")).toBeNull();
    expect(parseQuantity("-1")).toBeNull();
    expect(parseQuantity("1,2345")).toBeNull();
    expect(parseQuantity("10000,001")).toBeNull();
    expect(parseQuantity("10001")).toBeNull();
    expect(parseQuantity("")).toBeNull();
    expect(parseQuantity("1,")).toBeNull();
    expect(parseQuantity("1.234,5")).toBeNull();
    expect(parseQuantity("abc")).toBeNull();
  });

  it("quantidade no formato brasileiro (ida e volta)", () => {
    expect(formatQuantity(1.5)).toBe("1,5");
    expect(formatQuantity(2)).toBe("2");
    expect(formatQuantity(0.25)).toBe("0,25");
    expect(formatQuantity(2.125)).toBe("2,125");
    expect(formatQuantity(10000)).toBe("10000");
    expect(formatQuantity(0.1 + 0.2)).toBe("0,3");
    expect(parseQuantity(formatQuantity(1.005))).toBe(1.005);
  });

  it("total da linha igual ao servidor: meio centavo arredonda para cima", () => {
    expect(itemTotalCents(1.5, 333)).toBe(500); // 1,5 x R$ 3,33 = 4,995 -> R$ 5,00
    expect(itemTotalCents(1.5, 3)).toBe(5); // 1,5 x 3 centavos = 4,5 -> 5 centavos
    expect(itemTotalCents(2, 1050)).toBe(2100);
    expect(itemTotalCents(0.333, 100)).toBe(33); // 33,3 -> 33
    expect(itemTotalCents(1.1, 3)).toBe(3); // 3,3 -> 3 (sem erro de ponto flutuante)
    expect(itemTotalCents(1, 0)).toBe(0);
    expect(draftTotal(item({ quantity: "1,5", price: "3,33" }))).toBe(500);
    // Total da OS = soma das linhas já arredondadas (5 + 5, não 4,5 + 4,5 = 9).
    expect(
      draftsTotal([
        item({ quantity: "1,5", price: "0,03" }),
        item({ quantity: "1.5", price: "0,03" }),
      ]),
    ).toBe(10);
  });

  it("preço a definir: total 0 enquanto vazio; preenchido passa a contar", () => {
    expect(isDraftPricePending(item({ pricePending: true, price: "" }))).toBe(true);
    expect(isDraftPricePending(item({ pricePending: true, price: "12,00" }))).toBe(false);
    expect(isDraftPricePending(item({ price: "" }))).toBe(false);
    expect(draftTotal(item({ pricePending: true, price: "" }))).toBe(0);
    expect(draftTotal(item({ pricePending: true, price: "12,00" }))).toBe(2400);
    expect(pendingPriceCount([{ pricePending: true }, { pricePending: false }])).toBe(1);
  });

  it("total da linha e da OS em centavos (inválido conta 0)", () => {
    expect(draftTotal(item())).toBe(2100);
    expect(draftTotal(item({ price: "abc" }))).toBe(0);
    expect(draftsTotal([item(), item({ quantity: "1", price: "R$ 1.000,00" })])).toBe(102100);
  });

  it("payload: item salvo leva id e não reenvia o serviço; item novo leva o serviço", () => {
    const payload = itemsPayload([
      item({ id: "salvo", kind: "SERVICE", serviceId: "s1", description: " Preventiva " }),
      item({ kind: "SERVICE", serviceId: "s2" }),
    ]);
    expect(payload[0]).toEqual({
      id: "salvo",
      kind: "SERVICE",
      description: "Preventiva",
      quantity: 2,
      unitPriceCents: 1050,
    });
    expect(payload[1]).toMatchObject({ serviceId: "s2", unitPriceCents: 1050 });
    expect(payload[1]).not.toHaveProperty("id");
  });

  it("payload: quantidade fracionada vai como número", () => {
    expect(itemsPayload([item({ quantity: "1,5" })])[0]!.quantity).toBe(1.5);
  });

  it("payload da gestão: item a definir em branco vai sem preço; preenchido vai com o valor", () => {
    const payload = itemsPayload([
      item({ id: "p1", pricePending: true, price: "" }),
      item({ id: "p2", pricePending: true, price: "8,90" }),
    ]);
    expect(payload[0]).not.toHaveProperty("unitPriceCents");
    expect(payload[1]).toMatchObject({ id: "p2", unitPriceCents: 890 });
  });

  it("compara os itens da tela com os gravados (iguais não pedem motivo)", () => {
    const saved = [
      {
        id: "i1",
        kind: "SERVICE" as const,
        description: "Preventiva",
        quantity: 1.5,
        unitPriceCents: 1050,
        pricePending: false,
      },
      {
        id: "i2",
        kind: "MATERIAL" as const,
        description: "Cabo",
        quantity: 2,
        unitPriceCents: 0,
        pricePending: true,
      },
    ];
    const same = [
      item({ id: "i1", kind: "SERVICE", description: " Preventiva ", quantity: "1.5" }),
      item({ id: "i2", description: "Cabo", quantity: "2", price: "", pricePending: true }),
    ];
    expect(itemsChanged(same, saved)).toBe(false);
    // Quantidade, preço, descrição, ordem, item novo ou removido: mudou.
    expect(itemsChanged([{ ...same[0]!, quantity: "2" }, same[1]!], saved)).toBe(true);
    expect(itemsChanged([{ ...same[0]!, price: "10,51" }, same[1]!], saved)).toBe(true);
    expect(itemsChanged([{ ...same[0]!, description: "Outra" }, same[1]!], saved)).toBe(true);
    expect(itemsChanged([same[1]!, same[0]!], saved)).toBe(true);
    expect(itemsChanged([same[0]!], saved)).toBe(true);
    expect(itemsChanged([...same, item()], saved)).toBe(true);
    // Preço a definir preenchido pela gestão: mudou.
    expect(itemsChanged([same[0]!, { ...same[1]!, price: "3,00" }], saved)).toBe(true);
    expect(itemsChanged([], [])).toBe(false);
  });
});

describe("validação do formulário de OS", () => {
  const base: OrderFormValues = {
    customerId: "c1",
    title: "Ar pingando",
    description: "",
    priority: "MEDIUM",
    address: "",
    serviceId: "",
    technicianId: "",
    start: "",
    end: "",
    items: [],
  };

  it("aceita o mínimo: cliente e resumo", () => {
    expect(validateOrderForm(base)).toEqual({});
  });

  it("aponta cada campo com problema usando as chaves da API", () => {
    const errors = validateOrderForm({
      ...base,
      customerId: "",
      title: "ab",
      start: "2026-12-06T14:00",
      end: "2026-12-06T13:00",
      items: [
        { key: "a", kind: "MATERIAL", serviceId: null, description: "", quantity: "0", price: "x" },
      ],
    });
    expect(errors).toMatchObject({
      customerId: expect.any(String),
      title: expect.any(String),
      scheduledEnd: "O fim precisa ser depois do início.",
      "items.0.description": expect.any(String),
      "items.0.quantity": expect.any(String),
      "items.0.unitPriceCents": expect.any(String),
    });
  });

  it("fim sem início é recusado", () => {
    expect(validateOrderForm({ ...base, end: "2026-12-06T13:00" }).scheduledStart).toBeTruthy();
  });

  // Linha de material com quantidade fracionada e valor vazio (para as regras de preço).
  const material = (over: Partial<ItemDraft> = {}): ItemDraft => ({
    key: "m",
    kind: "MATERIAL",
    serviceId: null,
    description: "Cabo",
    quantity: "1,5",
    price: "",
    ...over,
  });

  it("gestão: valor vazio é erro; item a definir pode ficar em branco", () => {
    expect(validateOrderForm({ ...base, items: [material()] })).toHaveProperty(
      "items.0.unitPriceCents",
    );
    expect(validateOrderForm({ ...base, items: [material({ pricePending: true })] })).toEqual({});
  });

  it("técnico (itens travados): os itens nem são validados (não vão na requisição)", () => {
    expect(
      validateOrderForm(
        { ...base, items: [material({ quantity: "1,2345", description: "" })] },
        { itemsLocked: true },
      ),
    ).toEqual({});
  });

  it("orçamento em rascunho: não deixa marcar data", () => {
    expect(
      validateOrderForm({ ...base, start: "2026-12-06T14:00" }, { scheduleBlocked: true })
        .scheduledStart,
    ).toMatch(/Aprove o orçamento/);
    expect(validateOrderForm(base, { scheduleBlocked: true })).toEqual({});
    expect(validateOrderForm({ ...base, start: "2026-12-06T14:00" })).toEqual({});
  });
});

describe("reabertura", () => {
  it("motivo obrigatório entre 3 e 500 caracteres (sem contar espaços das pontas)", () => {
    expect(validateReopenReason("")).toBeTruthy();
    expect(validateReopenReason("  ab  ")).toBeTruthy();
    expect(validateReopenReason("abc")).toBeNull();
    expect(validateReopenReason("x".repeat(500))).toBeNull();
    expect(validateReopenReason("x".repeat(501))).toBeTruthy();
  });
});

describe("agenda", () => {
  const day = local(2026, 12, 7);

  it("posiciona o bloco pela hora (06:00 = topo) com altura proporcional", () => {
    const block = agendaBlock(local(2026, 12, 7, 8), local(2026, 12, 7, 10), day);
    expect(block).toEqual({ top: 2 * AGENDA_HOUR_PX, height: 2 * AGENDA_HOUR_PX - 4 });
  });

  it("corta o que passa da grade e esconde o que é de outro dia", () => {
    const late = agendaBlock(local(2026, 12, 7, 21), local(2026, 12, 8, 2), day);
    expect(late).toEqual({ top: 15 * AGENDA_HOUR_PX, height: AGENDA_HOUR_PX - 4 });
    expect(agendaBlock(local(2026, 12, 8, 9), local(2026, 12, 8, 10), day)).toBeNull();
    // Madrugada do próprio dia (fora da grade) aparece encostada no topo.
    expect(agendaBlock(local(2026, 12, 7, 2), local(2026, 12, 7, 3), day)).toEqual({
      top: 0,
      height: 30,
    });
  });

  it("sabe se o atendimento toca o dia", () => {
    expect(touchesDay(local(2026, 12, 6, 22), local(2026, 12, 7, 1), day)).toBe(true);
    expect(touchesDay(local(2026, 12, 6, 22), local(2026, 12, 7, 0), day)).toBe(false);
    expect(touchesDay(local(2026, 12, 7, 9), local(2026, 12, 7, 10), addDays(day, 1))).toBe(false);
  });

  it("cores e horas", () => {
    expect(agendaColor("SCHEDULED")).toBe("blue");
    expect(agendaColor("IN_PROGRESS")).toBe("amber");
    expect(formatHours(150)).toBe("2h30");
    expect(formatHours(120)).toBe("2h");
  });
});

describe("histórico", () => {
  it("descreve cada tipo de evento em português", () => {
    expect(
      describeEvent({ type: "STATUS_CHANGED", fromValue: "OPEN", toValue: "IN_PROGRESS" }),
    ).toEqual({ title: "Status: Em andamento", detail: "Aberta → Em andamento" });
    expect(describeEvent({ type: "ASSIGNED", fromValue: null, toValue: "Carlos" }).detail).toBe(
      "Carlos foi vinculado à OS",
    );
    expect(describeEvent({ type: "ASSIGNED", fromValue: "Carlos", toValue: null }).title).toBe(
      "Técnico removido",
    );
    expect(describeEvent({ type: "RESCHEDULED", fromValue: null, toValue: null }).title).toBe(
      "Agendamento removido",
    );
    expect(describeEvent({ type: "CREATED", fromValue: null, toValue: "SCHEDULED" }).detail).toBe(
      "Status inicial: Agendada",
    );
    expect(
      describeEvent({
        type: "REOPENED",
        fromValue: "COMPLETED",
        toValue: "IN_PROGRESS",
        note: " Cliente pediu retorno ",
      }),
    ).toEqual({ title: "Reaberta", detail: "Motivo: Cliente pediu retorno" });
    expect(
      describeEvent({ type: "REOPENED", fromValue: "COMPLETED", toValue: "IN_PROGRESS" }).detail,
    ).toBe("Concluída → Em andamento");
  });

  it("descreve os eventos do PDF e da assinatura", () => {
    expect(describeEvent({ type: "REPORT_GENERATED", fromValue: null, toValue: "v2" })).toEqual({
      title: "PDF gerado",
      detail: "Versão 2",
    });
    expect(describeEvent({ type: "REPORT_FAILED", fromValue: null, toValue: "v1" })).toEqual({
      title: "Falha ao gerar o PDF",
      detail: "Versão 1 · use “Gerar de novo” no bloco Relatório PDF",
    });
    expect(
      describeEvent({
        type: "REPORT_SENT",
        fromValue: "EMAIL",
        toValue: "mariana@exemplo.com",
        note: "cópia para ana@empresa.com",
      }),
    ).toEqual({
      title: "Relatório enviado ao cliente",
      detail: "Por e-mail para mariana@exemplo.com (cópia para ana@empresa.com)",
    });
    expect(
      describeEvent({ type: "REPORT_SENT", fromValue: "EMAIL", toValue: "a@b.com", note: null })
        .detail,
    ).toBe("Por e-mail para a@b.com");
    expect(
      describeEvent({ type: "SIGNED", fromValue: null, toValue: "Cliente", note: "Mariana" }),
    ).toEqual({ title: "Assinatura do cliente", detail: "Assinado por Mariana" });
    expect(describeEvent({ type: "SIGNED", fromValue: null, toValue: "Técnico" })).toEqual({
      title: "Assinatura do técnico",
      detail: "Assinatura coletada",
    });
    expect(describeEvent({ type: "REPORT_GENERATED", fromValue: null, toValue: null }).detail).toBe(
      "Nova versão",
    );
  });

  it("descreve a falha de envio e os eventos do orçamento", () => {
    expect(
      describeEvent({
        type: "REPORT_SEND_FAILED",
        fromValue: "EMAIL",
        toValue: "mariana@exemplo.com",
        note: "Resend respondeu 500",
      }),
    ).toEqual({
      title: "Falha no envio do relatório",
      detail: "Por e-mail para mariana@exemplo.com · Motivo: Resend respondeu 500",
    });
    expect(
      describeEvent({ type: "QUOTE_APPROVED", fromValue: null, toValue: "R$ 250,00" }),
    ).toEqual({ title: "Orçamento aprovado", detail: "Total aprovado: R$ 250,00" });
    expect(
      describeEvent({
        type: "QUOTE_AMENDED",
        fromValue: "R$ 250,00",
        toValue: "R$ 310,00",
        note: " Cliente pediu mais uma peça ",
      }),
    ).toEqual({
      title: "Orçamento alterado (aditivo)",
      detail: "R$ 250,00 → R$ 310,00 · Motivo: Cliente pediu mais uma peça",
    });
    expect(describeEvent({ type: "QUOTE_AMENDED", fromValue: null, toValue: null }).detail).toBe(
      "Itens alterados",
    );
  });

  it("destaca falhas, aditivos e aprovações na linha do tempo", () => {
    expect(eventTone("REPORT_SEND_FAILED")).toBe("danger");
    expect(eventTone("REPORT_FAILED")).toBe("danger");
    expect(eventTone("QUOTE_AMENDED")).toBe("warn");
    expect(eventTone("QUOTE_APPROVED")).toBe("ok");
    expect(eventTone("REPORT_SENT")).toBe("ok");
    expect(eventTone("UPDATED")).toBe("done");
  });
});

describe("itens: só a gestão mexe", () => {
  it("gestão pode tudo", () => {
    const all = { canAdd: true, canRemove: true, canEdit: true };
    expect(itemEditRules()).toEqual(all);
    expect(itemEditRules({ itemsLocked: false })).toEqual(all);
  });

  it("técnico: só leitura em qualquer OS (sem adicionar, remover ou editar)", () => {
    expect(itemEditRules({ itemsLocked: true })).toEqual({
      canAdd: false,
      canRemove: false,
      canEdit: false,
    });
  });
});

describe("orçamento antes da execução", () => {
  const order = (over: Partial<Parameters<typeof quoteBlockedTransitions>[0]> = {}) => ({
    status: "OPEN" as const,
    quoteStatus: "DRAFT" as const,
    scheduledStart: null,
    permissions: { canEdit: true, transitions: ["CANCELED" as const] },
    ...over,
  });

  it("mostra o selo do orçamento", () => {
    expect(
      quoteBadge({ quoteStatus: "DRAFT", quoteApprovedAt: null, quoteApprovedBy: null }),
    ).toEqual({ label: "Orçamento (rascunho)", tone: "amber" });
    const at = new Date(2026, 11, 7, 10, 30).toISOString();
    expect(
      quoteBadge({ quoteStatus: "APPROVED", quoteApprovedAt: at, quoteApprovedBy: "Ana" }),
    ).toEqual({ label: "Orçamento aprovado em 07/12 por Ana", tone: "green" });
    expect(
      quoteBadge({ quoteStatus: "APPROVED", quoteApprovedAt: null, quoteApprovedBy: null })?.label,
    ).toBe("Orçamento aprovado");
    expect(
      quoteBadge({ quoteStatus: "NONE", quoteApprovedAt: null, quoteApprovedBy: null }),
    ).toBeNull();
  });

  it("rascunho: iniciar aparece travado (gestão e técnico)", () => {
    expect(quoteBlockedTransitions(order(), { isTechnician: false })).toEqual(["IN_PROGRESS"]);
    expect(quoteBlockedTransitions(order(), { isTechnician: true })).toEqual(["IN_PROGRESS"]);
    // Em andamento (reaberta) em rascunho: pausar e concluir também esperam.
    expect(
      quoteBlockedTransitions(order({ status: "IN_PROGRESS" }), { isTechnician: false }),
    ).toEqual(["WAITING", "COMPLETED"]);
  });

  it("nada travado fora do rascunho, sem poder editar ou se o servidor já liberou", () => {
    expect(
      quoteBlockedTransitions(order({ quoteStatus: "APPROVED" }), { isTechnician: false }),
    ).toEqual([]);
    expect(
      quoteBlockedTransitions(order({ quoteStatus: "NONE" }), { isTechnician: false }),
    ).toEqual([]);
    expect(
      quoteBlockedTransitions(order({ permissions: { canEdit: false, transitions: [] } }), {
        isTechnician: false,
      }),
    ).toEqual([]);
    expect(
      quoteBlockedTransitions(
        order({ permissions: { canEdit: true, transitions: ["IN_PROGRESS", "CANCELED"] } }),
        { isTechnician: false },
      ),
    ).toEqual([]);
  });

  it("explica o rascunho para a gestão e para o técnico", () => {
    expect(quoteDraftHint(false)).toMatch(/aprove o orçamento/);
    expect(quoteDraftHint(true)).toMatch(/Espere a gestão aprovar/);
  });

  it("motivo do aditivo: obrigatório, de 3 a 500 letras", () => {
    expect(validateItemsChangeReason("")).toMatch(/Informe o motivo/);
    expect(validateItemsChangeReason("  ab ")).toMatch(/3 letras/);
    expect(validateItemsChangeReason("x".repeat(501))).toMatch(/500/);
    expect(validateItemsChangeReason(" Cliente pediu mais uma peça ")).toBeNull();
  });
});

describe("permissões e erros da API", () => {
  it("técnico não abre OS; financeiro (sem escrita) também não", () => {
    expect(canOpenOrders("ADMIN", ["work-orders:write"])).toBe(true);
    expect(canOpenOrders("TECHNICIAN", ["work-orders:write"])).toBe(false);
    expect(canOpenOrders("FINANCE", ["work-orders:read"])).toBe(false);
  });

  it("mantém o caminho completo do campo com erro", () => {
    const err = {
      code: "VALIDATION_ERROR",
      details: [
        { path: "items.0.unitPriceCents", message: "Informe o valor." },
        { path: ["customerId"], message: "Cliente não encontrado ou arquivado." },
      ],
    };
    expect(orderFieldErrors(err)).toEqual({
      "items.0.unitPriceCents": "Informe o valor.",
      customerId: "Cliente não encontrado ou arquivado.",
    });
    expect(orderFieldErrors({ code: "FORBIDDEN" })).toEqual({});
    expect(orderFieldErrors(null)).toEqual({});
  });
});

describe("faixas da agenda", () => {
  it("horários encavalados dividem a coluna; separados ocupam a largura toda", () => {
    const h = (hour: number) => local(2026, 12, 7, hour);
    const lanes = layoutLanes([
      { id: "a", start: h(8), end: h(10) },
      { id: "b", start: h(9), end: h(11) },
      { id: "c", start: h(10), end: h(12) },
      { id: "d", start: h(14), end: h(15) },
    ]);
    expect(lanes.get("a")).toEqual({ lane: 0, lanes: 2 });
    expect(lanes.get("b")).toEqual({ lane: 1, lanes: 2 });
    // "c" começa quando "a" termina: reaproveita a faixa 0.
    expect(lanes.get("c")).toEqual({ lane: 0, lanes: 2 });
    expect(lanes.get("d")).toEqual({ lane: 0, lanes: 1 });
  });
});

describe("painel", () => {
  it("fatias do status somam e viram porcentagem", () => {
    const { total, slices } = statusShares({ COMPLETED: 6, IN_PROGRESS: 2, OPEN: 1, WAITING: 1 });
    expect(total).toBe(10);
    expect(slices.map((s) => s.percent)).toEqual([60, 20, 20, 0]);
  });

  it("gradiente da rosca pula fatias vazias; sem OS fica cinza", () => {
    expect(
      donutGradient([
        { color: "green", value: 1 },
        { color: "blue", value: 0 },
        { color: "amber", value: 1 },
      ]),
    ).toBe("conic-gradient(#28b87e 0.00% 50.00%, #f3ae3d 50.00% 100.00%)");
    expect(donutGradient([{ color: "green", value: 0 }])).toBe(
      "conic-gradient(var(--line) 0 100%)",
    );
  });

  it("linha do gráfico vai do primeiro ao último dia; maior valor no topo", () => {
    const { line, area } = chartPaths([0, 5, 10], 100, 110);
    expect(line).toBe("M0.0 100.0 L50.0 60.0 L100.0 20.0");
    expect(area.endsWith("L100.0 110 L0.0 110Z")).toBe(true);
    expect(chartPaths([])).toEqual({ line: "", area: "" });
  });
});
