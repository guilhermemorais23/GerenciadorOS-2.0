// Financeiro (Fase F): valores a receber e recebidos a partir das OS (as de orçamento aprovado
// e as abertas direto). Cobrem: o que entra em cada aba, totais, marcar como pago (e desfazer)
// com histórico, quem pode (técnico fora; gestão e financeiro marcam), planos, isolamento
// entre empresas (nada vaza nem é marcado em outra empresa) e o "Para hoje" do painel.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000" }));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

type Method = "GET" | "POST" | "PATCH";
const call = (cookie: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma);
  if (plan !== "TEAM") await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER", name: "Dona Ana" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER", name: "Gestor Bruno" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE", name: "Fin Carla" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Silva", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "PERSON", name: "Mariana Lima" },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Limpeza de split", basePriceCents: 25000 },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    tech: (await loginAs(app, techUser.email)).cookie,
  };
  return { org, customer, service, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

/** OS aberta direto (nasce aprovada) com o serviço x quantidade. */
async function directOrder(c: Company, quantity = 1) {
  const res = await call(c.cookies.owner, "POST", "/work-orders", {
    customerId: c.customer.id,
    title: "Atendimento",
    items: [{ kind: "SERVICE", serviceId: c.service.id, quantity }],
  });
  if (res.statusCode !== 201) throw new Error(`OS: ${res.statusCode} ${res.body}`);
  return res.json() as { id: string; code: string };
}

/** Orçamento (rascunho) com o serviço x quantidade. */
async function quote(c: Company, quantity = 1) {
  const res = await call(c.cookies.owner, "POST", "/quotes", {
    customerId: c.customer.id,
    items: [{ kind: "SERVICE", serviceId: c.service.id, quantity }],
  });
  if (res.statusCode !== 201) throw new Error(`orçamento: ${res.statusCode} ${res.body}`);
  return res.json() as { id: string; code: string };
}

const pay = (cookie: string, id: string, body: unknown) =>
  call(cookie, "POST", `/finance/work-orders/${id}/payment`, body);

describe("financeiro: a receber e recebidos", () => {
  it("a receber = aprovado e não pago; recebido = pago; rascunho, recusado e cancelada fora", async () => {
    const c = await company();
    const direct = await directOrder(c, 2); // R$ 500,00
    const approved = await quote(c, 1); // R$ 250,00 -> vira OS
    const approvedRes = await call(c.cookies.owner, "POST", `/quotes/${approved.id}/approve`, {});
    const fromQuote = approvedRes.json().workOrder as { id: string; code: string };
    await quote(c, 3); // rascunho: ainda não é dinheiro a receber
    const rejected = await quote(c, 4);
    await call(c.cookies.owner, "POST", `/quotes/${rejected.id}/reject`, {});
    const canceled = await directOrder(c, 5);
    await call(c.cookies.owner, "POST", `/work-orders/${canceled.id}/status`, {
      status: "CANCELED",
    });

    const receivable = (await call(c.cookies.owner, "GET", "/finance")).json();
    expect(receivable.data.map((r: { id: string }) => r.id).sort()).toEqual(
      [direct.id, fromQuote.id].sort(),
    );
    expect(receivable.totals).toEqual({
      receivable: { count: 2, totalCents: 75000 },
      received: { count: 0, totalCents: 0 },
    });
    const row = receivable.data.find((r: { id: string }) => r.id === fromQuote.id);
    expect(row).toMatchObject({
      code: fromQuote.code,
      quote: { id: approved.id, code: approved.code },
      customer: { name: "Mariana Lima" },
      totalCents: 25000,
      paymentStatus: null,
      paidAt: null,
    });
    expect(receivable.permissions).toEqual({ canMarkPaid: true });

    // Marca como pago (com a forma): sai de "a receber" e entra em "recebidos".
    const paid = await pay(c.cookies.manager, direct.id, { paid: true, paymentMethod: "PIX" });
    expect(paid.statusCode).toBe(200);
    expect(paid.json()).toMatchObject({ paymentStatus: "PAID", paymentMethod: "PIX" });
    expect(paid.json().paidAt).not.toBeNull();
    const received = (await call(c.cookies.owner, "GET", "/finance?view=received")).json();
    expect(received.data.map((r: { id: string }) => r.id)).toEqual([direct.id]);
    expect(received.totals).toEqual({
      receivable: { count: 1, totalCents: 25000 },
      received: { count: 1, totalCents: 50000 },
    });
    // Histórico da OS registra quem marcou.
    const os = (await call(c.cookies.owner, "GET", `/work-orders/${direct.id}`)).json();
    expect(os.events.at(-1)).toMatchObject({
      type: "PAYMENT_UPDATED",
      fromValue: "A receber",
      toValue: "Pago",
      note: "PIX",
      userName: "Gestor Bruno",
    });

    // Desfazer volta para "a receber" e apaga a data do pagamento.
    const undo = await pay(c.cookies.owner, direct.id, { paid: false });
    expect(undo.json()).toMatchObject({ paymentStatus: "PENDING", paidAt: null });
    const after = (await call(c.cookies.owner, "GET", "/finance")).json();
    expect(after.totals.receivable).toEqual({ count: 2, totalCents: 75000 });

    // Busca por cliente, número da OS ou do orçamento.
    const byQuote = (await call(c.cookies.owner, "GET", `/finance?search=${approved.code}`)).json();
    expect(byQuote.data.map((r: { id: string }) => r.id)).toEqual([fromQuote.id]);
    const byName = (await call(c.cookies.owner, "GET", "/finance?search=mariana")).json();
    expect(byName.meta.total).toBe(2);
  });

  it("clique duplo no pago registra uma vez; cancelada e rascunho antigo não recebem", async () => {
    const c = await company();
    const os = await directOrder(c);
    const results = await Promise.all(
      [1, 2].map(() => pay(c.cookies.owner, os.id, { paid: true, paymentMethod: "CASH" })),
    );
    expect(results.every((r) => r.statusCode === 200 || r.statusCode === 409)).toBe(true);
    expect(
      await prisma.workOrderEvent.count({ where: { workOrderId: os.id, type: "PAYMENT_UPDATED" } }),
    ).toBe(1);

    const canceled = await directOrder(c);
    await call(c.cookies.owner, "POST", `/work-orders/${canceled.id}/status`, {
      status: "CANCELED",
    });
    const res = await pay(c.cookies.owner, canceled.id, { paid: true });
    expect(res.statusCode).toBe(409);
    // OS em rascunho (gravada na Fase E) ainda não tem valor combinado.
    const draft = await directOrder(c);
    await prisma.workOrder.update({ where: { id: draft.id }, data: { quoteStatus: "DRAFT" } });
    const draftPay = await pay(c.cookies.owner, draft.id, { paid: true });
    expect(draftPay.statusCode).toBe(409);
    expect(draftPay.json().error.code).toBe("QUOTE_NOT_APPROVED");
    const list = (await call(c.cookies.owner, "GET", "/finance")).json();
    expect(list.data.map((r: { id: string }) => r.id)).not.toContain(draft.id);
    // Forma de pagamento inválida: 400.
    expect(
      (await pay(c.cookies.owner, os.id, { paid: true, paymentMethod: "BITCOIN" })).statusCode,
    ).toBe(400);
  });

  it("marcar pago pela tela da OS (relatório de conclusão) também grava a data", async () => {
    const c = await company();
    const os = await directOrder(c);
    const res = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      paymentStatus: "PAID",
      paymentMethod: "BOLETO",
    });
    expect(res.json().paidAt).not.toBeNull();
    const received = (await call(c.cookies.owner, "GET", "/finance?view=received")).json();
    expect(received.data.map((r: { id: string }) => r.id)).toEqual([os.id]);
  });
});

describe("financeiro: permissões, planos e isolamento", () => {
  it("técnico: 403 (ver e marcar); financeiro e gestão veem e marcam", async () => {
    const c = await company();
    const os = await directOrder(c);
    expect((await call(c.cookies.tech, "GET", "/finance")).statusCode).toBe(403);
    expect((await pay(c.cookies.tech, os.id, { paid: true })).statusCode).toBe(403);
    for (const cookie of [c.cookies.finance, c.cookies.manager, c.cookies.owner]) {
      const res = await call(cookie, "GET", "/finance");
      expect(res.statusCode).toBe(200);
      expect(res.json().permissions.canMarkPaid).toBe(true);
    }
    const byFinance = await pay(c.cookies.finance, os.id, { paid: true, paymentMethod: "PIX" });
    expect(byFinance.statusCode).toBe(200);
  });

  it("plano Básico: o dono vê e marca (o financeiro existe nos dois planos)", async () => {
    const c = await company("BASIC");
    const os = await directOrder(c);
    const list = await call(c.cookies.owner, "GET", "/finance");
    expect(list.statusCode).toBe(200);
    expect(list.json().totals.receivable).toEqual({ count: 1, totalCents: 25000 });
    expect((await pay(c.cookies.owner, os.id, { paid: true })).statusCode).toBe(200);
  });

  it("outra empresa: não vê os valores, não entra nos totais e não marca (404)", async () => {
    const a = await company();
    const b = await company();
    const osA = await directOrder(a, 4); // R$ 1.000,00
    await directOrder(b, 1);
    const listB = (await call(b.cookies.owner, "GET", "/finance")).json();
    expect(listB.totals.receivable).toEqual({ count: 1, totalCents: 25000 });
    expect(listB.data.map((r: { id: string }) => r.id)).not.toContain(osA.id);
    const searchB = (await call(b.cookies.owner, "GET", "/finance?search=OS-00001")).json();
    expect(searchB.data.every((r: { id: string }) => r.id !== osA.id)).toBe(true);
    const res = await pay(b.cookies.owner, osA.id, { paid: true });
    expect(res.statusCode).toBe(404);
    const still = await prisma.workOrder.findUniqueOrThrow({ where: { id: osA.id } });
    expect(still).toMatchObject({ paymentStatus: null, paidAt: null });
  });
});

describe("painel: atendimentos de hoje (data sem hora)", () => {
  it("conta as OS marcadas para hoje e as atrasadas pelo dia", async () => {
    const c = await company();
    // Hoje no fuso de Brasília.
    const today = new Date(Date.now() - 180 * 60_000).toISOString().slice(0, 10);
    const create = (scheduledDate: string) =>
      call(c.cookies.owner, "POST", "/work-orders", {
        customerId: c.customer.id,
        title: "Visita",
        scheduledDate,
        items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
      });
    expect((await create(today)).statusCode).toBe(201);
    expect((await create("2026-01-10")).statusCode).toBe(201);
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const s = (
      await call(
        c.cookies.owner,
        "GET",
        `/work-orders/summary?from=${from}&to=${to}&utcOffsetMinutes=-180`,
      )
    ).json();
    expect(s).toMatchObject({ upcoming: 1, overdue: 1 });
  });
});
