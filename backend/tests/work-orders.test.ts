// Testes das Ordens de Serviço e da Agenda (Fase D).
// Cobrem: CRUD, numeração sequencial (inclusive simultânea), transições de status válidas e
// inválidas, cópia de preço e total calculado no servidor, isolamento entre empresas,
// técnico só nas OS dele, Financeiro só consulta, plano Básico sem atribuição, cadastros
// arquivados fora dos seletores, conflito de agenda, notificações, histórico e painel.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  allowedTransitions,
  canTransition,
  isOverdue,
  orderTotal,
  overlaps,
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

async function createOrder(c: Company, body: Record<string, unknown> = {}) {
  const res = await call(c.cookies.owner, "POST", "/work-orders", {
    customerId: c.customer.id,
    title: "Ar-condicionado pingando",
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`criar OS falhou: ${res.statusCode} ${res.body}`);
  return res.json();
}

/**
 * OS com orçamento aprovado na criação (etapa 4): sem aprovação a OS não é agendada, iniciada
 * nem concluída. Sem itens no corpo, entra o serviço do cadastro como item.
 */
async function approvedOrder(c: Company, body: Record<string, unknown> = {}) {
  return createOrder(c, {
    items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    approveQuote: true,
    ...body,
  });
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

  it("total, atraso e sobreposição de horários", () => {
    expect(
      orderTotal([
        { quantityMilli: 2000, unitPriceCents: 1050 },
        { quantityMilli: 1000, unitPriceCents: 99 },
      ]),
    ).toBe(2199);
    const now = new Date("2026-12-06T12:00:00Z");
    expect(
      isOverdue({ status: "SCHEDULED", scheduledEnd: new Date("2026-12-06T11:00:00Z") }, now),
    ).toBe(true);
    expect(
      isOverdue({ status: "COMPLETED", scheduledEnd: new Date("2026-12-06T11:00:00Z") }, now),
    ).toBe(false);
    expect(isOverdue({ status: "OPEN", scheduledEnd: null }, now)).toBe(false);
    const d = (h: number) => new Date(Date.UTC(2026, 11, 6, h));
    expect(overlaps(d(9), d(11), d(10), d(12))).toBe(true);
    expect(overlaps(d(9), d(10), d(10), d(11))).toBe(false); // encostar não é conflito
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
    });
    expect(res.statusCode).toBe(201);
    const os = res.json();
    expect(os).toMatchObject({
      number: 1,
      code: "OS-00001",
      title: "Ar-condicionado pingando",
      status: "OPEN",
      priority: "HIGH",
      totalCents: 0,
      customer: { id: c.customer.id, name: "Padaria Central", archived: false },
      technician: null,
      scheduleConflicts: [],
    });
    expect(os.events).toHaveLength(1);
    expect(os.events[0]).toMatchObject({ type: "CREATED", toValue: "OPEN", userName: "Dona Ana" });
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
    const past = await approvedOrder(c, {
      scheduledStart: "2026-01-10T13:00:00.000Z",
      scheduledEnd: "2026-01-10T14:00:00.000Z",
    });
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
    const os = await approvedOrder(c, { scheduledStart: "2027-03-01T12:00:00.000Z" });
    expect(os.status).toBe("SCHEDULED");
    const unschedule = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, {
      status: "OPEN",
    });
    expect(unschedule.json()).toMatchObject({
      status: "OPEN",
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

  it("serviço principal sem itens vira o primeiro item; agenda usa o tempo estimado", async () => {
    const c = await company();
    const os = await createOrder(c, {
      serviceId: c.service.id,
      approveQuote: true,
      scheduledStart: "2027-01-05T12:00:00.000Z",
    });
    expect(os.service).toMatchObject({ id: c.service.id, name: "Manutenção preventiva" });
    expect(os.items).toHaveLength(1);
    expect(os.totalCents).toBe(25000);
    expect(os.scheduledEnd).toBe(at("2027-01-05T13:30:00.000Z")); // 90 min do serviço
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
  it("avisa conflito do mesmo técnico (sem bloquear) e marca na agenda", async () => {
    const c = await company();
    const first = await approvedOrder(c, {
      technicianId: c.techA.id,
      scheduledStart: "2027-02-01T12:00:00.000Z",
      scheduledEnd: "2027-02-01T14:00:00.000Z",
    });
    expect(first.scheduleConflicts).toEqual([]);
    const clash = await approvedOrder(c, {
      technicianId: c.techA.id,
      scheduledStart: "2027-02-01T13:00:00.000Z",
      scheduledEnd: "2027-02-01T15:00:00.000Z",
    });
    expect(clash.scheduleConflicts.map((x: { id: string }) => x.id)).toEqual([first.id]);
    // Outro técnico no mesmo horário e horário encostado não são conflito.
    const otherTech = await approvedOrder(c, {
      technicianId: c.techB.id,
      scheduledStart: "2027-02-01T13:00:00.000Z",
    });
    expect(otherTech.scheduleConflicts).toEqual([]);
    const touching = await approvedOrder(c, {
      technicianId: c.techA.id,
      scheduledStart: "2027-02-01T15:00:00.000Z",
      scheduledEnd: "2027-02-01T16:00:00.000Z",
    });
    expect(touching.scheduleConflicts).toEqual([]);

    const agenda = (
      await call(
        c.cookies.owner,
        "GET",
        "/work-orders/agenda?from=2027-02-01T03:00:00.000Z&to=2027-02-02T03:00:00.000Z",
      )
    ).json();
    const byId = new Map(agenda.data.map((x: { id: string }) => [x.id, x]));
    expect(agenda.data).toHaveLength(4);
    expect((byId.get(first.id) as { conflictIds: string[] }).conflictIds).toEqual([clash.id]);
    expect((byId.get(otherTech.id) as { conflictIds: string[] }).conflictIds).toEqual([]);

    const check = (
      await call(
        c.cookies.owner,
        "GET",
        `/work-orders/conflicts?technicianId=${c.techA.id}&start=2027-02-01T13:30:00.000Z&end=2027-02-01T13:45:00.000Z&excludeId=${clash.id}`,
      )
    ).json();
    expect(check.data.map((x: { code: string }) => x.code)).toEqual([first.code]);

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

  it("reagendar mantém a duração, registra no histórico e agenda uma OS aberta", async () => {
    const c = await company();
    const os = await approvedOrder(c, { technicianId: c.techA.id });
    const scheduled = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      scheduledStart: "2027-02-03T12:00:00.000Z",
      scheduledEnd: "2027-02-03T14:00:00.000Z",
    });
    expect(scheduled.json().status).toBe("SCHEDULED");
    const moved = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      scheduledStart: "2027-02-04T15:00:00.000Z",
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({
      scheduledStart: at("2027-02-04T15:00:00.000Z"),
      scheduledEnd: at("2027-02-04T17:00:00.000Z"),
    });
    const types = moved.json().events.map((e: { type: string }) => e.type);
    expect(types.filter((t: string) => t === "RESCHEDULED")).toHaveLength(2);
    expect(types).toContain("STATUS_CHANGED");

    // Técnico não reagenda.
    const byTech = await call(c.cookies.techA, "PATCH", `/work-orders/${os.id}`, {
      scheduledStart: "2027-02-05T12:00:00.000Z",
    });
    expect(byTech.statusCode).toBe(403);
    // Fim antes do início é recusado.
    const bad = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      scheduledEnd: "2027-02-04T10:00:00.000Z",
    });
    expect(bad.statusCode).toBe(400);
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
      scheduledStart: "2026-01-10T13:00:00.000Z", // agendada no passado = atrasada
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
