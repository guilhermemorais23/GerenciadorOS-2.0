// OS direta sem itens: nasce aprovada, total zero, sem cobranças; os primeiros itens entram
// sem motivo de aditivo e geram a cobrança; a mudança seguinte já pede motivo.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { MemoryMailer } from "../src/modules/alerts/mailer.js";
import { formatMoney } from "../src/modules/reports/report-data.js";
import { MemoryStorage } from "../src/modules/storage/file-storage.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  ({ app, prisma } = await testApp(
    { LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000" },
    undefined,
    new MemoryMailer(),
    new MemoryStorage(),
  ));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const call = (cookie: string, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

async function setup() {
  const org = await createTestOrganization(prisma);
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "PERSON", name: "Mariana Lima" },
  });
  const { cookie } = await loginAs(app, owner.email);
  return { org, customer, cookie };
}

const newItem = { kind: "SERVICE", description: "Visita", quantity: 1, unitPriceCents: 15000 };
const receivablesOf = (workOrderId: string) =>
  prisma.receivable.findMany({ where: { workOrderId, status: { not: "CANCELED" } } });

describe("OS sem itens", () => {
  it("nasce aprovada, total zero e sem cobranças (itens ausentes ou vazios)", async () => {
    const c = await setup();
    for (const extra of [{}, { items: [] }]) {
      const res = await call(c.cookie, "POST", "/work-orders", {
        customerId: c.customer.id,
        title: "Avaliar defeito",
        ...extra,
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ quoteStatus: "APPROVED", totalCents: 0, items: [] });
      expect(await receivablesOf(res.json().id)).toHaveLength(0);
    }
  });

  it("primeiros itens entram sem motivo e criam a cobrança; a mudança seguinte exige motivo", async () => {
    const c = await setup();
    const os = (
      await call(c.cookie, "POST", "/work-orders", {
        customerId: c.customer.id,
        title: "Sem itens",
      })
    ).json();
    expect(os.permissions.itemsChangeNeedsReason).toBe(false);

    const first = await call(c.cookie, "PATCH", `/work-orders/${os.id}`, { items: [newItem] });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ totalCents: 15000 });
    expect(first.json().permissions.itemsChangeNeedsReason).toBe(true);
    const receivables = await receivablesOf(os.id);
    expect(receivables.map((r) => r.amountCents)).toEqual([15000]);
    // Preenchimento inicial: fica no histórico (R$ 0 -> R$ 150), sem motivo.
    expect(
      await prisma.workOrderEvent.count({ where: { workOrderId: os.id, type: "QUOTE_AMENDED" } }),
    ).toBe(1);

    const next = { items: [{ ...newItem, unitPriceCents: 20000 }] };
    const noReason = await call(c.cookie, "PATCH", `/work-orders/${os.id}`, next);
    expect(noReason.statusCode).toBe(400);
    const withReason = await call(c.cookie, "PATCH", `/work-orders/${os.id}`, {
      ...next,
      itemsChangeReason: "Peça extra",
    });
    expect(withReason.statusCode).toBe(200);
    expect((await receivablesOf(os.id)).reduce((t, r) => t + r.amountCents, 0)).toBe(20000);
  });

  it("concluir OS sem itens funciona e gera o PDF", async () => {
    const c = await setup();
    const os = (
      await call(c.cookie, "POST", "/work-orders", { customerId: c.customer.id, title: "Vazia" })
    ).json();
    for (const status of ["IN_PROGRESS", "COMPLETED"]) {
      const res = await call(c.cookie, "POST", `/work-orders/${os.id}/status`, { status });
      expect(res.statusCode, res.body).toBe(200);
    }
    const reports = await call(c.cookie, "GET", `/work-orders/${os.id}/reports`);
    expect(reports.statusCode).toBe(200);
    expect(reports.json().length ?? reports.json().data?.length).toBeGreaterThan(0);
  });

  it("esvaziar e recolocar itens não contorna o motivo do aditivo", async () => {
    const c = await setup();
    const os = (
      await call(c.cookie, "POST", "/work-orders", {
        customerId: c.customer.id,
        title: "Com itens",
        items: [newItem],
      })
    ).json();
    const emptied = await call(c.cookie, "PATCH", `/work-orders/${os.id}`, {
      items: [],
      itemsChangeReason: "Cliente desistiu",
    });
    expect(emptied.statusCode).toBe(200);
    // Vazia de novo, mas já teve itens: continua pedindo motivo (na tela e na API).
    expect(emptied.json().permissions.itemsChangeNeedsReason).toBe(true);
    const sneaky = await call(c.cookie, "PATCH", `/work-orders/${os.id}`, { items: [newItem] });
    expect(sneaky.statusCode).toBe(400);
    expect(sneaky.json().error.details[0].path).toBe("itemsChangeReason");
  });

  it("com R$ 500 pagos: esvaziar e recolocar R$ 900 deixa as cobranças coerentes", async () => {
    const c = await setup();
    const os = (
      await call(c.cookie, "POST", "/work-orders", {
        customerId: c.customer.id,
        title: "Pago",
        items: [{ ...newItem, unitPriceCents: 50000 }],
      })
    ).json();
    await prisma.receivable.updateMany({
      where: { workOrderId: os.id },
      data: { status: "PAID", paidAt: "2026-12-01" },
    });
    const reason = { itemsChangeReason: "Ajuste" };
    expect(
      (await call(c.cookie, "PATCH", `/work-orders/${os.id}`, { items: [], ...reason })).statusCode,
    ).toBe(200);
    const refill = await call(c.cookie, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...newItem, unitPriceCents: 90000 }],
      ...reason,
    });
    expect(refill.statusCode).toBe(200);
    const active = await receivablesOf(os.id);
    // Pago 500 + ajuste de 400 = 900, sem cobrança duplicada nem sobra.
    expect(active.reduce((t, r) => t + r.amountCents, 0)).toBe(90000);
    expect(active.filter((r) => r.status === "PAID").reduce((t, r) => t + r.amountCents, 0)).toBe(
      50000,
    );
  });

  it("1º preenchimento registra R$ 0 -> R$ X no histórico sem motivo", async () => {
    const c = await setup();
    const os = (
      await call(c.cookie, "POST", "/work-orders", { customerId: c.customer.id, title: "Vazia" })
    ).json();
    await call(c.cookie, "PATCH", `/work-orders/${os.id}`, { items: [newItem] });
    const events = await prisma.workOrderEvent.findMany({
      where: { workOrderId: os.id, type: "QUOTE_AMENDED" },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      fromValue: formatMoney(0),
      toValue: formatMoney(15000),
      note: null,
    });
  });
});
