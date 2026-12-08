// Testes das regras puras dos Chamados (lib/chamados.ts): registro rápido, corpo da API,
// selo "há X horas", histórico, ida/volta do "Cadastrar cliente" e o menu.
import { describe, expect, it } from "vitest";
import {
  EMPTY_TICKET_FORM,
  consumeNewCustomerMark,
  customerReturnHref,
  markNewCustomer,
  describeTicketEvent,
  descriptionPreview,
  isTicketOpen,
  newCustomerHref,
  readCustomerPrefill,
  requesterPhone,
  safeReturnTo,
  ticketFormValues,
  ticketListPath,
  ticketPayload,
  validateCancelReason,
  validateTicketForm,
  waitingBadge,
  type TicketFormValues,
  type TicketRow,
} from "../lib/chamados";
import { navGroups, requiredPermission } from "../lib/navigation";

const form = (over: Partial<TicketFormValues> = {}): TicketFormValues => ({
  ...EMPTY_TICKET_FORM,
  description: "Ar pingando na sala",
  ...over,
});

describe("chamados: registro rápido", () => {
  it("cliente do cadastro OU nome avulso", () => {
    expect(validateTicketForm(form({ customerId: "c1" }))).toEqual({});
    expect(validateTicketForm(form({ contactName: "Dona Maria" }))).toEqual({});
    expect(validateTicketForm(form()).customerId).toMatch(/cliente ou digite o nome/);
    expect(validateTicketForm(form({ contactName: "   " })).customerId).toBeTruthy();
  });

  it("telefone avulso é opcional, mas com DDD quando preenchido", () => {
    expect(validateTicketForm(form({ contactName: "Ana", contactPhone: "" }))).toEqual({});
    expect(
      validateTicketForm(form({ contactName: "Ana", contactPhone: "(11) 98888-1234" })),
    ).toEqual({});
    expect(
      validateTicketForm(form({ contactName: "Ana", contactPhone: "98888-1234" })).contactPhone,
    ).toMatch(/DDD/);
    // Com cliente do cadastro, o telefone avulso nem é usado.
    expect(validateTicketForm(form({ customerId: "c1", contactPhone: "123" }))).toEqual({});
  });

  it("descrição de 3 a 2000 letras (sem contar espaços nas pontas)", () => {
    expect(validateTicketForm(form({ customerId: "c1", description: " ab " })).description).toMatch(
      /3 letras/,
    );
    expect(validateTicketForm(form({ customerId: "c1", description: "abc" }))).toEqual({});
    expect(
      validateTicketForm(form({ customerId: "c1", description: "x".repeat(2001) })).description,
    ).toMatch(/2000/);
    expect(validateTicketForm(form({ customerId: "c1", description: "x".repeat(2000) }))).toEqual(
      {},
    );
  });

  it("corpo da API: novo com cliente, sem nome avulso nem endereço vazio", () => {
    expect(
      ticketPayload(
        form({ customerId: "c1", contactName: "x", equipmentId: "e1", urgency: "URGENT" }),
        "create",
      ),
    ).toEqual({
      customerId: "c1",
      equipmentId: "e1",
      description: "Ar pingando na sala",
      urgency: "URGENT",
      channel: "PHONE",
    });
  });

  it("corpo da API: novo avulso com telefone só em dígitos", () => {
    expect(
      ticketPayload(
        form({ contactName: " Ana ", contactPhone: "(11) 98888-1234", channel: "WHATSAPP" }),
        "create",
      ),
    ).toEqual({
      contactName: "Ana",
      contactPhone: "11988881234",
      description: "Ar pingando na sala",
      urgency: "NORMAL",
      channel: "WHATSAPP",
    });
  });

  it("corpo da API: edição manda os vazios como null (limpa o campo)", () => {
    expect(ticketPayload(form({ customerId: "c1" }), "edit")).toMatchObject({
      customerId: "c1",
      equipmentId: null,
      address: null,
    });
    expect(ticketPayload(form({ contactName: "Ana" }), "edit")).toMatchObject({
      customerId: null,
      equipmentId: null,
      contactName: "Ana",
      contactPhone: null,
    });
  });

  it("motivo do cancelamento obrigatório", () => {
    expect(validateCancelReason("  ")).toMatch(/3 letras/);
    expect(validateCancelReason("Cliente desistiu")).toBeNull();
    expect(validateCancelReason("x".repeat(501))).toMatch(/500/);
  });
});

describe("chamados: selo de espera (Novos parados)", () => {
  const created = "2026-12-07T10:00:00.000Z";
  const at = (iso: string) => new Date(iso);

  it("minutos, horas e dias", () => {
    expect(waitingBadge(at("2026-12-07T10:00:30.000Z"), created)).toEqual({
      text: "agora",
      tone: "recent",
    });
    expect(waitingBadge(at("2026-12-07T10:05:00.000Z"), created).text).toBe("há 5 min");
    expect(waitingBadge(at("2026-12-07T11:00:00.000Z"), created)).toEqual({
      text: "há 1 hora",
      tone: "waiting",
    });
    expect(waitingBadge(at("2026-12-07T13:59:00.000Z"), created).text).toBe("há 3 horas");
    expect(waitingBadge(at("2026-12-08T10:00:00.000Z"), created)).toEqual({
      text: "há 1 dia",
      tone: "late",
    });
    expect(waitingBadge(at("2026-12-11T09:00:00.000Z"), created).text).toBe("há 3 dias");
  });

  it("relógio adiantado ou data inválida não quebra", () => {
    expect(waitingBadge(at("2026-12-07T09:00:00.000Z"), created).text).toBe("agora");
    expect(waitingBadge(Date.parse(created), "x").text).toBe("agora");
  });
});

describe("chamados: lista e histórico", () => {
  it("caminho da lista só com o que foi usado", () => {
    expect(ticketListPath({ page: 1, status: "NEW" })).toBe(
      "/api/v1/tickets?page=1&pageSize=20&status=NEW",
    );
    expect(ticketListPath({ page: 2, pageSize: 1, search: " ar " })).toBe(
      "/api/v1/tickets?page=2&pageSize=1&search=ar",
    );
  });

  it("começo da descrição corta na palavra", () => {
    expect(descriptionPreview("curto")).toBe("curto");
    const long = descriptionPreview("palavra ".repeat(30), 40);
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(41);
    expect(descriptionPreview("linha 1\n\nlinha 2")).toBe("linha 1 linha 2");
  });

  it("situações em aberto", () => {
    expect(isTicketOpen("NEW")).toBe(true);
    expect(isTicketOpen("ANALYZING")).toBe(true);
    expect(isTicketOpen("CONVERTED")).toBe(false);
    expect(isTicketOpen("CANCELED")).toBe(false);
  });

  it("frases do histórico", () => {
    expect(
      describeTicketEvent({
        type: "CREATED",
        fromValue: null,
        toValue: "NEW",
        note: "Canal: WhatsApp",
      }),
    ).toEqual({
      title: "Chamado registrado",
      detail: "Canal: WhatsApp",
    });
    expect(
      describeTicketEvent({
        type: "STATUS_CHANGED",
        fromValue: "NEW",
        toValue: "ANALYZING",
        note: null,
      }).title,
    ).toBe("Novo → Em análise");
    expect(
      describeTicketEvent({
        type: "STATUS_CHANGED",
        fromValue: "NEW",
        toValue: "CANCELED",
        note: "Duplicado",
      }),
    ).toEqual({ title: "Cancelado", detail: "Motivo: Duplicado" });
    expect(
      describeTicketEvent({
        type: "UPDATED",
        fromValue: "Normal",
        toValue: "Urgente",
        note: "Urgência",
      }),
    ).toEqual({ title: "Urgência alterada", detail: "Normal → Urgente" });
    expect(
      describeTicketEvent({ type: "UPDATED", fromValue: null, toValue: null, note: "Descrição" })
        .detail,
    ).toBe("Mudou: Descrição");
    expect(
      describeTicketEvent({
        type: "CONVERTED",
        fromValue: "NEW",
        toValue: "CONVERTED",
        note: "ORC-00003",
      }),
    ).toEqual({ title: "Convertido", detail: "Criado: ORC-00003" });
  });

  const row: TicketRow = {
    id: "t1",
    number: 1,
    code: "CH-0001",
    customerId: null,
    contactName: "Ana",
    contactPhone: "11988881234",
    address: null,
    description: "Ar pingando",
    urgency: "HIGH",
    channel: "WHATSAPP",
    status: "NEW",
    cancelReason: null,
    convertedAt: null,
    createdAt: "2026-12-07T10:00:00.000Z",
    updatedAt: "2026-12-07T10:00:00.000Z",
    customer: null,
    requesterName: "Ana",
    equipment: null,
    quote: null,
    workOrder: null,
  };

  it("telefone de quem pediu e valores do formulário de edição", () => {
    expect(requesterPhone(row)).toBe("(11) 98888-1234");
    expect(
      requesterPhone({
        contactPhone: null,
        customer: { id: "c1", name: "X", phone: "1133334444", archivedAt: null },
      }),
    ).toBe("(11) 3333-4444");
    expect(ticketFormValues(row)).toEqual({
      customerId: "",
      contactName: "Ana",
      contactPhone: "(11) 98888-1234",
      address: "",
      description: "Ar pingando",
      urgency: "HIGH",
      channel: "WHATSAPP",
      equipmentId: "",
    });
  });
});

describe("chamados: cadastrar cliente a partir do chamado avulso", () => {
  it("ida com nome, telefone e volta", () => {
    expect(
      newCustomerHref({ name: "Ana Paula", phone: "(11) 98888-1234", returnTo: "/chamados/t1" }),
    ).toBe("/clientes/novo?name=Ana+Paula&phone=11988881234&returnTo=%2Fchamados%2Ft1");
    expect(newCustomerHref({ returnTo: "/chamados/t1" })).toBe(
      "/clientes/novo?returnTo=%2Fchamados%2Ft1",
    );
  });

  it("lê a query e só volta para uma tela do sistema", () => {
    const params = new URLSearchParams("name=Ana&phone=11%2098888-1234&returnTo=/chamados/t1");
    expect(readCustomerPrefill(params)).toEqual({
      name: "Ana",
      phone: "11988881234",
      returnTo: "/chamados/t1",
    });
    expect(safeReturnTo("https://outro.site")).toBeNull();
    expect(safeReturnTo("//outro.site")).toBeNull();
    expect(safeReturnTo("/\\outro.site")).toBeNull();
    expect(safeReturnTo("/chamados/t1")).toBe("/chamados/t1");
    expect(readCustomerPrefill(new URLSearchParams("")).returnTo).toBeNull();
  });

  it("volta com o id do cliente criado", () => {
    expect(customerReturnHref("/chamados/t1", "c9")).toBe("/chamados/t1?novoCliente=c9");
    expect(customerReturnHref("/chamados/t1?x=1", "c9")).toBe("/chamados/t1?x=1&novoCliente=c9");
  });
});

describe("chamados: menu", () => {
  it("Chamados logo depois do Dashboard, com tickets:read", () => {
    const principal = navGroups[0]!.items.map((i) => i.label);
    expect(principal.slice(0, 5)).toEqual([
      "Dashboard",
      "Chamados",
      "Ordens de Serviço",
      "Orçamentos",
      "Agenda",
    ]);
    expect(principal).not.toContain("Atendimentos");
    expect(requiredPermission("/chamados")).toBe("tickets:read");
    expect(requiredPermission("/chamados/novo")).toBe("tickets:read");
    expect(requiredPermission("/relatorios")).toBe("reports:read");
  });
});

describe("marca do Cadastrar cliente (sessionStorage)", () => {
  it("só aceita a volta do mesmo chamado e uma vez; sem marca, recusa", () => {
    // sessionStorage falso (os testes rodam no Node).
    const store = new Map<string, string>();
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    const g = globalThis as { sessionStorage?: unknown };
    const before = g.sessionStorage;
    g.sessionStorage = fake;
    try {
      expect(consumeNewCustomerMark("t1")).toBe(false); // link mandado por outra pessoa
      markNewCustomer("t1");
      expect(consumeNewCustomerMark("t2")).toBe(false); // outro chamado
      expect(consumeNewCustomerMark("t1")).toBe(true);
      expect(consumeNewCustomerMark("t1")).toBe(false); // uma vez só
    } finally {
      g.sessionStorage = before;
    }
  });
});
