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
  formatHours,
  formatSchedule,
  formatWeekRange,
  itemsPayload,
  layoutLanes,
  localDateToDate,
  localInputToDate,
  orderListPath,
  parseQuantity,
  priorityClass,
  startOfWeek,
  touchesDay,
  validateOrderForm,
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

  it("quantidade inteira de 1 a 10.000", () => {
    expect(parseQuantity("3")).toBe(3);
    expect(parseQuantity("0")).toBeNull();
    expect(parseQuantity("1,5")).toBeNull();
    expect(parseQuantity("10001")).toBeNull();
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
