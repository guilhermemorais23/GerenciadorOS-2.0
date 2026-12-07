// Testes das Ordens de Serviço e da Agenda (Fase D; data sem hora na Fase F).
// Cobrem: CRUD, numeração sequencial (inclusive simultânea), transições de status válidas e
// inválidas, cópia de preço e total calculado no servidor, isolamento entre empresas,
// técnico só nas OS dele, Financeiro só consulta, plano Básico sem atribuição, cadastros
// arquivados fora dos seletores, agenda por dia (sem hora), notificações, histórico e painel.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  allowedTransitions,
  canTransition,
  isOverdue,
  orderTotal,
  scheduledDayOf,
  STATUS_TRANSITIONS,
} from "../src/modules/work-orders/work-order-rules.js";
import { WORK_ORDER_STATUSES } from "../src/shared/constants.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  // Muitos logins neste arquivo: limites altos (os limites são testados em outros arquivos).
  ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000" }));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

type Method = "GET" | "POST" | "PATCH";
const call = (cookie: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

/**
 * Empresa completa: dono (com login), gestor, financeiro, dois técnicos com login, um
 * cliente, um serviço de R$ 250,00 e os cookies prontos.
 */
async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma);
  if (plan !== "TEAM") await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER", name: "Dona Ana" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUserA = await createTestUser(prisma, org.id, { role: "TECHNICIAN", name: "Carlos" });
  const techUserB = await createTestUser(prisma, org.id, { role: "TECHNICIAN", name: "Mariana" });
  const techA = await prisma.technician.create({
    data: {
      organizationId: org.id,
      name: "Carlos Silva",
      phone: "11988887777",
      userId: techUserA.id,
    },
  });
  const techB = await prisma.technician.create({
    data: {
      organizationId: org.id,
      name: "Mariana Costa",
      phone: "11988886666",
      userId: techUserB.id,
    },
  });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "COMPANY", name: "Padaria Central", phone: "1133334444" },
  });
  const service = await prisma.service.create({
    data: {
      organizationId: org.id,
      name: "Manutenção preventiva",
      category: "Climatização",
      estimatedMinutes: 90,
      basePriceCents: 25000,
    },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    techA: (await loginAs(app, techUserA.email)).cookie,
    techB: (await loginAs(app, techUserB.email)).cookie,
  };
  return {
    org,
    owner,
    manager,
    finance,
    techUserA,
    techUserB,
    techA,
    techB,
    customer,
    service,
    cookies,
  };
}

type Company = Awaited<ReturnType<typeof company>>;

/**
 * Cria pela API. A "Nova OS" direta nasce com o orçamento aprovado e precisa de pelo menos
 * 1 item (Fase F): sem itens no corpo, entra o serviço do cadastro como item.
 */
async function createOrder(c: Company, body: Record<string, unknown> = {}) {
  const res = await call(c.cookies.owner, "POST", "/work-orders", {
    customerId: c.customer.id,
    title: "Ar-condicionado pingando",
    items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`criar OS falhou: ${res.statusCode} ${res.body}`);
  return res.json();
}

/** OS com orçamento aprovado (desde a Fase F, toda OS criada direto já nasce assim). */
async function approvedOrder(c: Company, body: Record<string, unknown> = {}) {
  return createOrder(c, body);
}

const at = (iso: string) => new Date(iso).toISOString();

// ------------------------------------------------------------------ regras puras
describe("regras de status (tabela)", () => {
  it("COMPLETED e CANCELED são finais; toda transição leva a um status conhecido", () => {
    expect(STATUS_TRANSITIONS.COMPLETED).toEqual([]);
    expect(STATUS_TRANSITIONS.CANCELED).toEqual([]);
    for (const targets of Object.values(STATUS_TRANSITIONS)) {
      for (const t of targets) expect(WORK_ORDER_STATUSES).toContain(t);
    }
  });

  it("não conclui sem passar por Em andamento; não agenda sem data", () => {
    const gestao = { isTechnician: false, hasSchedule: false };
    expect(canTransition("OPEN", "COMPLETED", gestao)).toBe(false);
    expect(canTransition("OPEN", "SCHEDULED", gestao)).toBe(false);
    expect(canTransition("OPEN", "SCHEDULED", { ...gestao, hasSchedule: true })).toBe(true);
    expect(canTransition("IN_PROGRESS", "COMPLETED", gestao)).toBe(true);
  });

  it("técnico só inicia, pausa e conclui (não cancela nem desagenda)", () => {
    const tecnico = { isTechnician: true, hasSchedule: true };
    expect(allowedTransitions("SCHEDULED", tecnico)).toEqual(["IN_PROGRESS", "WAITING"]);
    expect(allowedTransitions("IN_PROGRESS", tecnico)).toEqual(["WAITING", "COMPLETED"]);
    expect(canTransition("OPEN", "CANCELED", tecnico)).toBe(false);
  });

  it("total, atraso (dia sem hora e OS antiga com hora) e dia marcado", () => {
    expect(
      orderTotal([
        { quantityMilli: 2000, unitPriceCents: 1050 },
        { quantityMilli: 1000, unitPriceCents: 99 },
      ]),
    ).toBe(2199);
    const now = new Date("2026-12-06T12:00:00Z"); // 09:00 em Brasília
    const legacy = (end: Date | null) => ({ scheduledDate: null, scheduledEnd: end });
    expect(
      isOverdue({ status: "SCHEDULED", ...legacy(new Date("2026-12-06T11:00:00Z")) }, now),
    ).toBe(true);
    expect(
      isOverdue({ status: "COMPLETED", ...legacy(new Date("2026-12-06T11:00:00Z")) }, now),
    ).toBe(false);
    expect(isOverdue({ status: "OPEN", ...legacy(null) }, now)).toBe(false);
    // Data sem hora: o dia todo vale; atrasa só no dia seguinte (no fuso de Brasília).
    const day = (scheduledDate: string) => ({ scheduledDate, scheduledEnd: null });
    expect(isOverdue({ status: "SCHEDULED", ...day("2026-12-06") }, now)).toBe(false);
    expect(isOverdue({ status: "SCHEDULED", ...day("2026-12-05") }, now)).toBe(true);
    expect(isOverdue({ status: "COMPLETED", ...day("2026-12-05") }, now)).toBe(false);
    // 01:30 UTC do dia 7 ainda é dia 6 em Brasília.
    expect(
      isOverdue({ status: "OPEN", ...day("2026-12-06") }, new Date("2026-12-07T01:30:00Z")),
    ).toBe(false);
    // Dia marcado: o gravado ou, na OS antiga, o dia local do início.
    expect(scheduledDayOf({ scheduledDate: "2027-01-02", scheduledStart: null })).toBe(
      "2027-01-02",
    );
    expect(
      scheduledDayOf({ scheduledDate: null, scheduledStart: new Date("2027-01-03T01:00:00Z") }),
    ).toBe("2027-01-02");
    expect(scheduledDayOf({ scheduledDate: null, scheduledStart: null })).toBeNull();
  });
});

// ------------------------------------------------------------------ CRUD
describe("CRUD da OS", () => {
  it("cria com número OS-00001, status Aberta e histórico de criação", async () => {
    const c = await company();
    const res = await call(c.cookies.owner, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "  Ar-condicionado pingando ",
      priority: "HIGH",
      address: "Rua A, 10",
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    });
    expect(res.statusCode).toBe(201);
    const os = res.json();
    expect(os).toMatchObject({
      number: 1,
      code: "OS-00001",
      title: "Ar-condicionado pingando",
      status: "OPEN",
      priority: "HIGH",
      totalCents: 25000,
      // Nova OS direta: orçamento aprovado por quem abriu, sem data e sem orçamento ligado.
      quoteStatus: "APPROVED",
      quote: null,
      scheduledDate: null,
      scheduledDay: null,
      customer: { id: c.customer.id, name: "Padaria Central", archived: false },
      technician: null,
    });
    expect(os.events).toHaveLength(2);
    expect(os.events[0]).toMatchObject({ type: "CREATED", toValue: "OPEN", userName: "Dona Ana" });
    expect(os.events[1]).toMatchObject({ type: "QUOTE_APPROVED", userName: "Dona Ana" });
  });

  it("valida campos obrigatórios", async () => {
    const c = await company();
    const res = await call(c.cookies.owner, "POST", "/work-orders", { title: "x" });
    expect(res.statusCode).toBe(400);
    const paths = res.json().error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(["customerId", "title"]));
  });

  it("lê, edita e lista com busca, filtros e paginação", async () => {
    const c = await company();
    const a = await createOrder(c, { title: "Troca de compressor", technicianId: c.techA.id });
    await createOrder(c, { title: "Revisão elétrica", priority: "URGENT" });
    await createOrder(c, { title: "Vazamento", technicianId: c.techB.id });

    const edit = await call(c.cookies.owner, "PATCH", `/work-orders/${a.id}`, {
      title: "Troca de compressor do split",
      description: "Cliente pediu orçamento antes.",
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json()).toMatchObject({
      title: "Troca de compressor do split",
      description: "Cliente pediu orçamento antes.",
    });

    const get = await call(c.cookies.manager, "GET", `/work-orders/${a.id}`);
    expect(get.json().events.map((e: { type: string }) => e.type)).toEqual([
      "CREATED",
      "QUOTE_APPROVED",
      "ASSIGNED",
      "UPDATED",
    ]);

    const all = (await call(c.cookies.owner, "GET", "/work-orders")).json();
    expect(all.meta.total).toBe(3);
    // Mais novas primeiro.
    expect(all.data.map((o: { number: number }) => o.number)).toEqual([3, 2, 1]);

    const byText = (await call(c.cookies.owner, "GET", "/work-orders?search=compressor")).json();
    expect(byText.data.map((o: { id: string }) => o.id)).toEqual([a.id]);
    const byNumber = (await call(c.cookies.owner, "GET", "/work-orders?search=OS-00002")).json();
    expect(byNumber.data.map((o: { number: number }) => o.number)).toEqual([2]);
    const byTech = (
      await call(c.cookies.owner, "GET", `/work-orders?technicianId=${c.techB.id}`)
    ).json();
    expect(byTech.data.map((o: { number: number }) => o.number)).toEqual([3]);
    const byPriority = (await call(c.cookies.owner, "GET", "/work-orders?priority=URGENT")).json();
    expect(byPriority.meta.total).toBe(1);
    const byCustomer = (
      await call(c.cookies.owner, "GET", `/work-orders?customerId=${c.customer.id}`)
    ).json();
    expect(byCustomer.meta.total).toBe(3);

    const page2 = (await call(c.cookies.owner, "GET", "/work-orders?pageSize=2&page=2")).json();
    expect(page2.meta).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    expect(page2.data).toHaveLength(1);
  });

  it("filtra por período (data marcada; sem agenda, data de abertura) e por atrasadas", async () => {
    const c = await company();
    // Data sem hora (Fase F): só o dia.
    const past = await approvedOrder(c, { scheduledDate: "2026-01-10" });
    expect(past).toMatchObject({ status: "SCHEDULED", scheduledDate: "2026-01-10" });
    await createOrder(c); // sem agenda: aberta agora
    const jan = (
      await call(
        c.cookies.owner,
        "GET",
        "/work-orders?from=2026-01-01T03:00:00.000Z&to=2026-02-01T03:00:00.000Z",
      )
    ).json();
    expect(jan.data.map((o: { id: string }) => o.id)).toEqual([past.id]);
    const overdue = (await call(c.cookies.owner, "GET", "/work-orders?overdue=true")).json();
    expect(overdue.data.map((o: { id: string }) => o.id)).toEqual([past.id]);
    expect(overdue.data[0].overdue).toBe(true);
  });
});

// ------------------------------------------------------------------ numeração
describe("numeração sequencial", () => {
  it("10 OS criadas ao mesmo tempo pela API recebem 1..10 sem repetir", async () => {
    const c = await company();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        call(c.cookies.owner, "POST", "/work-orders", {
          customerId: c.customer.id,
          title: `Chamado ${i}`,
          items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
        }),
      ),
    );
    expect(results.every((r) => r.statusCode === 201)).toBe(true);
    const numbers = results.map((r) => r.json().number).sort((a: number, b: number) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("cada empresa começa do 1", async () => {
    const a = await company();
    const b = await company();
    await createOrder(a);
    await createOrder(a);
    expect((await createOrder(b)).code).toBe("OS-00001");
  });
});

// ------------------------------------------------------------------ status
describe("mudança de status", () => {
  it("caminho completo grava datas, histórico e trava a OS concluída", async () => {
    const c = await company();
    const os = await approvedOrder(c);
    for (const status of ["IN_PROGRESS", "WAITING", "IN_PROGRESS", "COMPLETED"]) {
      const res = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status });
      expect(res.statusCode, status).toBe(200);
    }
    const done = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(done.status).toBe("COMPLETED");
    expect(done.completedAt).not.toBeNull();
    expect(done.permissions).toMatchObject({ canEdit: false, transitions: [] });
    const statusEvents = done.events.filter((e: { type: string }) => e.type === "STATUS_CHANGED");
    expect(statusEvents.map((e: { toValue: string }) => e.toValue)).toEqual([
      "IN_PROGRESS",
      "WAITING",
      "IN_PROGRESS",
      "COMPLETED",
    ]);

    // Concluída não muda mais: nem status, nem edição.
    const reopen = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, {
      status: "IN_PROGRESS",
    });
    expect(reopen.statusCode).toBe(409);
    expect(reopen.json().error.code).toBe("INVALID_STATUS_TRANSITION");
    const edit = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, { title: "Outro" });
    expect(edit.statusCode).toBe(409);
    expect(edit.json().error.code).toBe("WORK_ORDER_LOCKED");
  });

  it("recusa pular etapas, status desconhecido e agendar sem data", async () => {
    const c = await company();
    const os = await approvedOrder(c);
    const skip = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, {
      status: "COMPLETED",
    });
    expect(skip.statusCode).toBe(409);
    const unknown = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, {
      status: "DONE",
    });
    expect(unknown.statusCode).toBe(400);
    const noDate = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, {
      status: "SCHEDULED",
    });
    expect(noDate.statusCode).toBe(409);
    expect(noDate.json().error.message).toContain("Marque a data");
  });

  it("cancelar grava a data; desagendar volta para Aberta sem data", async () => {
    const c = await company();
    const os = await approvedOrder(c, { scheduledDate: "2027-03-01" });
    expect(os.status).toBe("SCHEDULED");
    const unschedule = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, {
      status: "OPEN",
    });
    expect(unschedule.json()).toMatchObject({
      status: "OPEN",
      scheduledDate: null,
      scheduledStart: null,
      scheduledEnd: null,
    });
    const cancel = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, {
      status: "CANCELED",
    });
    expect(cancel.json().status).toBe("CANCELED");
    expect(cancel.json().canceledAt).not.toBeNull();
  });

  it("dois cliques ao mesmo tempo concluem uma vez só", async () => {
    const c = await company();
    const os = await approvedOrder(c);
    await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status: "IN_PROGRESS" });
    const results = await Promise.all(
      [1, 2].map(() =>
        call(c.cookies.manager, "POST", `/work-orders/${os.id}/status`, { status: "COMPLETED" }),
      ),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const completedEvents = await prisma.workOrderEvent.count({
      where: { workOrderId: os.id, toValue: "COMPLETED" },
    });
    expect(completedEvents).toBe(1);
  });
});

// ------------------------------------------------------------------ preço e itens
describe("itens, preço e total", () => {
  it("copia preço e nome do serviço; total calculado no servidor (ignora total enviado)", async () => {
    const c = await company();
    const res = await call(c.cookies.owner, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Preventiva",
      totalCents: 1, // tentativa de forjar o total: ignorada
      items: [
        { kind: "SERVICE", serviceId: c.service.id, quantity: 2 },
        { kind: "MATERIAL", description: "Gás R-410A (kg)", quantity: 3, unitPriceCents: 4590 },
      ],
    });
    expect(res.statusCode).toBe(201);
    const os = res.json();
    expect(os.items).toEqual([
      expect.objectContaining({
        kind: "SERVICE",
        serviceId: c.service.id,
        description: "Manutenção preventiva",
        quantity: 2,
        unitPriceCents: 25000,
        totalCents: 50000,
      }),
      expect.objectContaining({ kind: "MATERIAL", serviceId: null, totalCents: 13770 }),
    ]);
    expect(os.totalCents).toBe(63770);
  });

  it("serviço principal sem itens vira o primeiro item; data sem hora agenda a OS", async () => {
    const c = await company();
    const os = await createOrder(c, {
      serviceId: c.service.id,
      items: [],
      scheduledDate: "2027-01-05",
    });
    expect(os.service).toMatchObject({ id: c.service.id, name: "Manutenção preventiva" });
    expect(os.items).toHaveLength(1);
    expect(os.totalCents).toBe(25000);
    // Só o dia: nada de horário de início/fim.
    expect(os).toMatchObject({
      status: "SCHEDULED",
      scheduledDate: "2027-01-05",
      scheduledDay: "2027-01-05",
      scheduledStart: null,
      scheduledEnd: null,
    });
  });

  it("valor editado vale; mudar o preço do cadastro depois não mexe na OS", async () => {
    const c = await company();
    const os = await createOrder(c, {
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1, unitPriceCents: 19900 }],
    });
    expect(os.totalCents).toBe(19900);
    const priceChange = await call(c.cookies.owner, "PATCH", `/services/${c.service.id}`, {
      basePriceCents: 99900,
    });
    expect(priceChange.statusCode).toBe(200);
    const again = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(again.totalCents).toBe(19900);
    expect(again.items[0].unitPriceCents).toBe(19900);
  });

  it("edição troca a lista inteira, mantém itens existentes e recalcula o total", async () => {
    const c = await company();
    const os = await createOrder(c, {
      items: [
        { kind: "SERVICE", serviceId: c.service.id, quantity: 1 },
        { kind: "MATERIAL", description: "Filtro", quantity: 1, unitPriceCents: 3000 },
      ],
    });
    const [serviceItem] = os.items;
    const res = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      items: [
        { ...serviceItem, quantity: 3 },
        { kind: "MATERIAL", description: "Dreno", quantity: 2, unitPriceCents: 1500 },
      ],
      // A OS nasce aprovada: mudar os itens pede o motivo (aditivo).
      itemsChangeReason: "Cliente pediu mais duas unidades",
    });
    expect(res.statusCode).toBe(200);
    const updated = res.json();
    expect(updated.items.map((i: { description: string }) => i.description)).toEqual([
      "Manutenção preventiva",
      "Dreno",
    ]);
    expect(updated.items[0].id).toBe(serviceItem.id);
    expect(updated.totalCents).toBe(3 * 25000 + 2 * 1500);
  });

  it("recusa item de outra OS, material sem valor e valor negativo", async () => {
    const c = await company();
    const a = await createOrder(c, {
      items: [{ kind: "MATERIAL", description: "Fita", quantity: 1, unitPriceCents: 500 }],
    });
    const b = await createOrder(c);
    const foreign = await call(c.cookies.owner, "PATCH", `/work-orders/${b.id}`, {
      items: [{ ...a.items[0] }],
    });
    expect(foreign.statusCode).toBe(400);
    const noPrice = await call(c.cookies.owner, "PATCH", `/work-orders/${b.id}`, {
      items: [{ kind: "MATERIAL", description: "Cabo", quantity: 1 }],
    });
    expect(noPrice.statusCode).toBe(400);
    expect(noPrice.json().error.details[0].path).toBe("items.0.unitPriceCents");
    const negative = await call(c.cookies.owner, "PATCH", `/work-orders/${b.id}`, {
      items: [{ kind: "MATERIAL", description: "Cabo", quantity: 1, unitPriceCents: -1 }],
    });
    expect(negative.statusCode).toBe(400);
  });
});

// ------------------------------------------------------------------ isolamento
describe("isolamento entre empresas", () => {
  it("OS de outra empresa não existe (404) e não aparece na lista nem no painel", async () => {
    const a = await company();
    const b = await company();
    const osA = await createOrder(a);
    expect((await call(b.cookies.owner, "GET", `/work-orders/${osA.id}`)).statusCode).toBe(404);
    expect(
      (await call(b.cookies.owner, "PATCH", `/work-orders/${osA.id}`, { title: "Invadido" }))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await call(b.cookies.owner, "POST", `/work-orders/${osA.id}/status`, {
          status: "CANCELED",
        })
      ).statusCode,
    ).toBe(404);
    expect((await call(b.cookies.owner, "GET", "/work-orders")).json().meta.total).toBe(0);
  });

  it("não usa cliente, técnico ou serviço de outra empresa", async () => {
    const a = await company();
    const b = await company();
    const bad = [
      { customerId: b.customer.id },
      { customerId: a.customer.id, technicianId: b.techA.id },
      { customerId: a.customer.id, serviceId: b.service.id },
      {
        customerId: a.customer.id,
        items: [{ kind: "SERVICE", serviceId: b.service.id, quantity: 1 }],
      },
    ];
    for (const body of bad) {
      const res = await call(a.cookies.owner, "POST", "/work-orders", { title: "Teste", ...body });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
  });
});

// ------------------------------------------------------------------ papéis
describe("técnico, financeiro e plano Básico", () => {
  it("técnico vê só as OS atribuídas a ele", async () => {
    const c = await company();
    const mine = await createOrder(c, { technicianId: c.techA.id });
    const other = await createOrder(c, { technicianId: c.techB.id });
    await createOrder(c); // sem técnico

    const list = (await call(c.cookies.techA, "GET", "/work-orders")).json();
    expect(list.data.map((o: { id: string }) => o.id)).toEqual([mine.id]);
    expect((await call(c.cookies.techA, "GET", `/work-orders/${other.id}`)).statusCode).toBe(404);
    const summary = (
      await call(
        c.cookies.techA,
        "GET",
        `/work-orders/summary?from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`,
      )
    ).json();
    expect(summary.total).toBe(1);
  });

  it("técnico inicia e conclui a própria OS, mas não cancela, não cria e não reatribui", async () => {
    const c = await company();
    const os = await approvedOrder(c, { technicianId: c.techA.id });
    const detail = (await call(c.cookies.techA, "GET", `/work-orders/${os.id}`)).json();
    expect(detail.permissions).toMatchObject({
      canEdit: true,
      canEditAll: false,
      canAssign: false,
      canEditItems: false,
      canApproveQuote: false,
      transitions: ["IN_PROGRESS"],
    });

    const cancel = await call(c.cookies.techA, "POST", `/work-orders/${os.id}/status`, {
      status: "CANCELED",
    });
    expect(cancel.statusCode).toBe(409);
    const reassign = await call(c.cookies.techA, "PATCH", `/work-orders/${os.id}`, {
      technicianId: c.techB.id,
    });
    expect(reassign.statusCode).toBe(403);
    const create = await call(c.cookies.techA, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Aberta pelo técnico",
    });
    expect(create.statusCode).toBe(403);

    // Itens e preços são da gestão: com o orçamento aprovado o técnico recebe QUOTE_LOCKED.
    const items = await call(c.cookies.techA, "PATCH", `/work-orders/${os.id}`, {
      items: [{ kind: "MATERIAL", description: "Capacitor", quantity: 1 }],
    });
    expect(items.statusCode).toBe(403);
    expect(items.json().error.code).toBe("QUOTE_LOCKED");
    for (const status of ["IN_PROGRESS", "COMPLETED"]) {
      const res = await call(c.cookies.techA, "POST", `/work-orders/${os.id}/status`, { status });
      expect(res.statusCode).toBe(200);
    }
    // O outro técnico não alcança esta OS.
    expect(
      (await call(c.cookies.techB, "PATCH", `/work-orders/${os.id}`, { description: "x" }))
        .statusCode,
    ).toBe(404);
  });

  it("técnico sem cadastro vinculado não vê OS nenhuma", async () => {
    const c = await company();
    await createOrder(c, { technicianId: c.techA.id });
    const loose = await createTestUser(prisma, c.org.id, { role: "TECHNICIAN" });
    const { cookie } = await loginAs(app, loose.email);
    expect((await call(cookie, "GET", "/work-orders")).json().meta.total).toBe(0);
  });

  it("financeiro consulta tudo, mas não cria nem muda status", async () => {
    const c = await company();
    const os = await createOrder(c, { technicianId: c.techA.id });
    expect((await call(c.cookies.finance, "GET", "/work-orders")).json().meta.total).toBe(1);
    const detail = (await call(c.cookies.finance, "GET", `/work-orders/${os.id}`)).json();
    expect(detail.permissions).toMatchObject({ canEdit: false, transitions: [] });
    expect(
      (
        await call(c.cookies.finance, "POST", "/work-orders", {
          customerId: c.customer.id,
          title: "Teste",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await call(c.cookies.finance, "POST", `/work-orders/${os.id}/status`, {
          status: "IN_PROGRESS",
        })
      ).statusCode,
    ).toBe(403);
  });

  it("plano Básico: o dono abre e toca a OS sem atribuir técnico", async () => {
    const c = await company("BASIC");
    const withTech = await call(c.cookies.owner, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Com técnico",
      technicianId: c.techA.id,
    });
    expect(withTech.statusCode).toBe(403);
    const os = await approvedOrder(c);
    expect(os.permissions.canAssign).toBe(false);
    for (const status of ["IN_PROGRESS", "COMPLETED"]) {
      const res = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status });
      expect(res.statusCode).toBe(200);
    }
  });
});

// ------------------------------------------------------------------ arquivados
describe("cadastros arquivados", () => {
  it("cliente, técnico e serviço arquivados não entram em OS nova", async () => {
    const c = await company();
    await prisma.customer.update({
      where: { id: c.customer.id },
      data: { archivedAt: new Date() },
    });
    await prisma.technician.update({ where: { id: c.techA.id }, data: { archivedAt: new Date() } });
    await prisma.service.update({ where: { id: c.service.id }, data: { archivedAt: new Date() } });
    const active = await prisma.customer.create({
      data: { organizationId: c.org.id, type: "PERSON", name: "Maria", phone: "11977776666" },
    });
    const cases = [
      [{ customerId: c.customer.id }, "customerId"],
      [{ customerId: active.id, technicianId: c.techA.id }, "technicianId"],
      [{ customerId: active.id, serviceId: c.service.id }, "serviceId"],
      [
        {
          customerId: active.id,
          items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
        },
        "items.0.serviceId",
      ],
    ] as const;
    for (const [body, path] of cases) {
      const res = await call(c.cookies.owner, "POST", "/work-orders", { title: "Teste", ...body });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details[0].path).toBe(path);
    }
    // A lista de seleção (cadastros ativos) também não traz os arquivados.
    const customers = (await call(c.cookies.owner, "GET", "/customers?status=active")).json();
    expect(customers.data.map((x: { id: string }) => x.id)).toEqual([active.id]);
  });

  it("OS antiga continua mostrando o nome e aceita edição sem trocar o cadastro arquivado", async () => {
    const c = await company();
    const os = await createOrder(c, {
      technicianId: c.techA.id,
      serviceId: c.service.id,
    });
    await prisma.customer.update({
      where: { id: c.customer.id },
      data: { archivedAt: new Date() },
    });
    await prisma.technician.update({ where: { id: c.techA.id }, data: { archivedAt: new Date() } });
    await prisma.service.update({ where: { id: c.service.id }, data: { archivedAt: new Date() } });

    const detail = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(detail.customer).toMatchObject({ name: "Padaria Central", archived: true });
    expect(detail.technician).toMatchObject({ name: "Carlos Silva", archived: true });
    expect(detail.service).toMatchObject({ name: "Manutenção preventiva", archived: true });

    // Reenviar os mesmos ids (e o item do serviço arquivado) é permitido.
    const res = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      customerId: c.customer.id,
      technicianId: c.techA.id,
      serviceId: c.service.id,
      title: "Título novo",
      items: detail.items,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0].serviceId).toBe(c.service.id);
  });
});

// ------------------------------------------------------------------ agenda
describe("agenda", () => {
  it("mostra as OS do dia (sem hora), inclusive as antigas com hora, e filtra por técnico", async () => {
    const c = await company();
    const first = await approvedOrder(c, { technicianId: c.techA.id, scheduledDate: "2027-02-01" });
    const second = await approvedOrder(c, {
      technicianId: c.techA.id,
      scheduledDate: "2027-02-01",
    });
    const otherTech = await approvedOrder(c, {
      technicianId: c.techB.id,
      scheduledDate: "2027-02-01",
    });
    const nextDay = await approvedOrder(c, {
      technicianId: c.techA.id,
      scheduledDate: "2027-02-02",
    });
    // OS antiga (antes da Fase F): agendada com hora, 23h30 de Brasília do dia 1 (02h30 UTC
    // do dia 2). Aparece no dia 1, o dia local do início.
    const legacy = await approvedOrder(c, { technicianId: c.techA.id });
    await prisma.workOrder.update({
      where: { id: legacy.id },
      data: {
        status: "SCHEDULED",
        scheduledStart: new Date("2027-02-02T02:30:00.000Z"),
        scheduledEnd: new Date("2027-02-02T03:30:00.000Z"),
      },
    });
    // Cancelada e sem data não aparecem.
    const canceled = await approvedOrder(c, { scheduledDate: "2027-02-01" });
    await call(c.cookies.owner, "POST", `/work-orders/${canceled.id}/status`, {
      status: "CANCELED",
    });
    await approvedOrder(c);

    const agenda = (
      await call(
        c.cookies.owner,
        "GET",
        "/work-orders/agenda?from=2027-02-01T03:00:00.000Z&to=2027-02-02T03:00:00.000Z&utcOffsetMinutes=-180",
      )
    ).json();
    expect(agenda.data.map((x: { id: string }) => x.id).sort()).toEqual(
      [first.id, second.id, otherTech.id, legacy.id].sort(),
    );
    for (const row of agenda.data) expect(row.scheduledDay).toBe("2027-02-01");
    // Sem horário não existe mais "conflito de horário".
    expect(agenda.data[0].conflictIds).toBeUndefined();
    const twoDays = (
      await call(
        c.cookies.owner,
        "GET",
        "/work-orders/agenda?from=2027-02-01T03:00:00.000Z&to=2027-02-03T03:00:00.000Z",
      )
    ).json();
    expect(twoDays.data.map((x: { id: string }) => x.id)).toContain(nextDay.id);
    // A rota antiga de conflitos de horário saiu.
    const gone = await call(c.cookies.owner, "GET", `/work-orders/conflicts?technicianId=x`);
    expect(gone.statusCode).toBe(404);

    // Filtro por técnico.
    const onlyB = (
      await call(
        c.cookies.owner,
        "GET",
        `/work-orders/agenda?from=2027-02-01T03:00:00.000Z&to=2027-02-02T03:00:00.000Z&technicianId=${c.techB.id}`,
      )
    ).json();
    expect(onlyB.data.map((x: { id: string }) => x.id)).toEqual([otherTech.id]);
  });

  it("reagendar troca o dia, registra no histórico e agenda uma OS aberta", async () => {
    const c = await company();
    const os = await approvedOrder(c, { technicianId: c.techA.id });
    const scheduled = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: "2027-02-03",
    });
    expect(scheduled.json().status).toBe("SCHEDULED");
    const moved = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: "2027-02-04",
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({ scheduledDate: "2027-02-04", scheduledStart: null });
    const events = moved.json().events.filter((e: { type: string }) => e.type === "RESCHEDULED");
    expect(
      events.map((e: { fromValue: string; toValue: string }) => [e.fromValue, e.toValue]),
    ).toEqual([
      [null, "2027-02-03"],
      ["2027-02-03", "2027-02-04"],
    ]);
    expect(moved.json().events.map((e: { type: string }) => e.type)).toContain("STATUS_CHANGED");
    // Mandar o mesmo dia (formulário inteiro) não grava nada.
    const same = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: "2027-02-04",
    });
    expect(same.json().events).toHaveLength(moved.json().events.length);

    // Técnico não reagenda.
    const byTech = await call(c.cookies.techA, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: "2027-02-05",
    });
    expect(byTech.statusCode).toBe(403);
    // Data inválida, com hora ou fora do calendário é recusada; o horário antigo não existe mais.
    for (const bad of ["2027-02-30", "2027-02-04T10:00", "04/02/2027", "1999-12-31"]) {
      const res = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
        scheduledDate: bad,
      });
      expect(res.statusCode, bad).toBe(400);
    }
    // Tirar a data volta a OS para "Aberta".
    const cleared = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: null,
    });
    expect(cleared.json()).toMatchObject({ status: "OPEN", scheduledDate: null });
  });

  it("OS antiga com hora: mostra o dia; mesmo dia não muda; outro dia vira data sem hora", async () => {
    const c = await company();
    const os = await approvedOrder(c);
    await prisma.workOrder.update({
      where: { id: os.id },
      data: {
        status: "SCHEDULED",
        scheduledStart: new Date("2027-03-10T13:00:00.000Z"),
        scheduledEnd: new Date("2027-03-10T15:00:00.000Z"),
      },
    });
    const detail = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(detail).toMatchObject({ scheduledDate: null, scheduledDay: "2027-03-10" });
    expect(detail.permissions.transitions).toContain("IN_PROGRESS");
    const same = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: "2027-03-10",
    });
    expect(same.json().scheduledStart).toBe(at("2027-03-10T13:00:00.000Z"));
    const moved = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: "2027-03-12",
    });
    expect(moved.json()).toMatchObject({
      scheduledDate: "2027-03-12",
      scheduledStart: null,
      scheduledEnd: null,
      status: "SCHEDULED",
    });
  });

  it("agenda recusa período maior que 6 semanas", async () => {
    const c = await company();
    const res = await call(
      c.cookies.owner,
      "GET",
      "/work-orders/agenda?from=2027-01-01T00:00:00.000Z&to=2027-03-01T00:00:00.000Z",
    );
    expect(res.statusCode).toBe(400);
  });
});

// ------------------------------------------------------------------ notificações
describe("notificações da OS", () => {
  it("atribuir avisa o técnico com login; concluir avisa dono e gestor (menos quem concluiu)", async () => {
    const c = await company();
    const os = await approvedOrder(c, { technicianId: c.techA.id });
    const assigned = await prisma.notification.findMany({ where: { workOrderId: os.id } });
    expect(assigned).toHaveLength(1);
    expect(assigned[0]).toMatchObject({
      userId: c.techUserA.id,
      type: "WORK_ORDER_ASSIGNED",
      level: "INFO",
      title: "OS-00001 atribuída a você",
    });

    // Reatribuir avisa o novo técnico.
    await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, { technicianId: c.techB.id });
    expect(
      await prisma.notification.count({
        where: { userId: c.techUserB.id, type: "WORK_ORDER_ASSIGNED" },
      }),
    ).toBe(1);

    await call(c.cookies.techB, "POST", `/work-orders/${os.id}/status`, { status: "IN_PROGRESS" });
    await call(c.cookies.techB, "POST", `/work-orders/${os.id}/status`, { status: "COMPLETED" });
    const completed = await prisma.notification.findMany({
      where: { workOrderId: os.id, type: "WORK_ORDER_COMPLETED" },
    });
    expect(completed.map((n) => n.userId).sort()).toEqual([c.owner.id, c.manager.id].sort());
    expect(completed[0]!.message).toContain("por Mariana Costa");

    // O sino do dono mostra o aviso.
    const bell = (await call(c.cookies.owner, "GET", "/notifications")).json();
    expect(bell.items[0]).toMatchObject({ type: "WORK_ORDER_COMPLETED", workOrderId: os.id });
  });

  it("quem conclui não recebe o próprio aviso; técnico sem login não gera aviso", async () => {
    const c = await company();
    const noLogin = await prisma.technician.create({
      data: { organizationId: c.org.id, name: "Terceirizado", phone: "11955554444" },
    });
    const os = await approvedOrder(c, { technicianId: noLogin.id });
    expect(await prisma.notification.count({ where: { workOrderId: os.id } })).toBe(0);
    await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status: "IN_PROGRESS" });
    await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status: "COMPLETED" });
    const recipients = (await prisma.notification.findMany({ where: { workOrderId: os.id } })).map(
      (n) => n.userId,
    );
    expect(recipients).toEqual([c.manager.id]);
  });
});

// ------------------------------------------------------------------ painel e contadores
describe("painel e contadores dos cadastros", () => {
  it("números reais: abertas, em andamento, concluídas no período, atrasadas", async () => {
    const c = await company();
    await createOrder(c); // aberta
    await approvedOrder(c, {
      technicianId: c.techA.id,
      scheduledDate: "2026-01-10", // agendada no passado = atrasada
    });
    const running = await approvedOrder(c, { technicianId: c.techA.id });
    await call(c.cookies.owner, "POST", `/work-orders/${running.id}/status`, {
      status: "IN_PROGRESS",
    });
    const done = await approvedOrder(c, { technicianId: c.techB.id });
    await call(c.cookies.owner, "POST", `/work-orders/${done.id}/status`, {
      status: "IN_PROGRESS",
    });
    await call(c.cookies.owner, "POST", `/work-orders/${done.id}/status`, { status: "COMPLETED" });

    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const res = await call(
      c.cookies.owner,
      "GET",
      `/work-orders/summary?from=${from}&to=${to}&utcOffsetMinutes=-180`,
    );
    expect(res.statusCode).toBe(200);
    const s = res.json();
    expect(s).toMatchObject({
      total: 4,
      open: 2,
      inProgress: 1,
      completedInPeriod: 1,
      overdue: 1,
      unassigned: 1,
      createdInPeriod: 4,
    });
    expect(s.daily.reduce((n: number, d: { created: number }) => n + d.created, 0)).toBe(4);
    const carlos = s.team.find((t: { id: string }) => t.id === c.techA.id);
    expect(carlos).toMatchObject({ inProgress: 1 });

    // Contadores da Fase C agora com OS reais.
    const tech = (await call(c.cookies.owner, "GET", `/technicians/${c.techA.id}`)).json();
    expect(tech).toMatchObject({ activeWorkOrders: 2, completedWorkOrders: 0 });
    const techB = (await call(c.cookies.owner, "GET", `/technicians/${c.techB.id}`)).json();
    expect(techB).toMatchObject({ activeWorkOrders: 0, completedWorkOrders: 1 });
    const customer = (await call(c.cookies.owner, "GET", `/customers/${c.customer.id}`)).json();
    expect(customer.workOrderCount).toBe(4);
  });
});
