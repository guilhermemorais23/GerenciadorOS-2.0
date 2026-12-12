// Relatórios (Fase G): regras puras do período e agregações reais por empresa, com permissão.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  average,
  bucketKeys,
  bucketSize,
  rangeInstants,
  top,
  volumeSeries,
} from "../src/modules/analytics/analytics-rules.js";
import { addDays } from "../src/modules/contracts/contract-rules.js";
import { localDayKey } from "../src/shared/day.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

describe("regras puras", () => {
  it("período em dias locais vira instantes UTC (Brasília)", () => {
    const r = rangeInstants("2026-12-01", "2026-12-01", -180);
    expect(r.gte.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(r.lt.toISOString()).toBe("2026-12-02T03:00:00.000Z");
  });

  it("por dia até 62 dias; por mês acima", () => {
    expect(bucketSize("2026-01-01", "2026-03-03")).toBe("day");
    expect(bucketSize("2026-01-01", "2026-03-04")).toBe("month");
    expect(bucketKeys("2026-11-29", "2026-12-02", "day")).toEqual([
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
    ]);
    expect(bucketKeys("2026-11-15", "2027-02-01", "month")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
  });

  it("série com baldes vazios em zero; média; ranking", () => {
    expect(volumeSeries(["a", "b"], ["a", "a", "x"], ["b"])).toEqual([
      { key: "a", opened: 2, completed: 0 },
      { key: "b", opened: 0, completed: 1 },
    ]);
    expect(average([])).toBeNull();
    expect(average([10, 21])).toBe(16);
    const rows = Array.from({ length: 12 }, (_, i) => ({ name: `S${i}`, n: i }));
    const ranked = top(rows, (r) => r.n);
    expect(ranked).toHaveLength(10);
    expect(ranked[0]!.name).toBe("S11");
  });
});

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000" }));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const today = localDayKey(new Date());
const period = `from=${addDays(today, -29)}&to=${today}`;

async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma, "Climatiza Relatórios");
  await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const tech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Marcos Lima", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "PERSON", name: "Cliente Relatório" },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Limpeza de split", basePriceCents: 20000 },
  });
  const equipment = await prisma.equipment.create({
    data: { organizationId: org.id, code: 1, customerId: customer.id, name: "Split Sala" },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    tech: (await loginAs(app, techUser.email)).cookie,
  };
  return { org, tech, customer, service, equipment, cookies, plan };
}
type Company = Awaited<ReturnType<typeof company>>;

const get = (cookie: string, query = period) =>
  app.inject({
    method: "GET",
    url: `/api/v1/analytics/overview?${query}`,
    headers: { cookie },
  });

/** OS criada pela API; `complete` passa por "em andamento" e conclui; `paid` dá baixa nas parcelas. */
async function order(c: Company, opts: { complete?: boolean; paid?: boolean; qty?: number } = {}) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/work-orders",
    headers: { cookie: c.cookies.owner },
    payload: {
      customerId: c.customer.id,
      title: "Limpeza",
      ...(c.plan === "TEAM" ? { technicianId: c.tech.id } : {}),
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: opts.qty ?? 1 }],
      equipmentIds: [c.equipment.id],
    },
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  const id = res.json().id as string;
  if (opts.complete) {
    for (const status of ["IN_PROGRESS", "COMPLETED"]) {
      await app.inject({
        method: "POST",
        url: `/api/v1/work-orders/${id}/status`,
        headers: { cookie: c.cookies.owner },
        payload: { status },
      });
    }
  }
  if (opts.paid) {
    // Fase H: o recebido vem das baixas das cobranças.
    const rows = await prisma.receivable.findMany({ where: { workOrderId: id } });
    for (const row of rows) {
      await app.inject({
        method: "POST",
        url: `/api/v1/finance/receivables/${row.id}/settle`,
        headers: { cookie: c.cookies.owner },
        payload: { paymentMethod: "PIX" },
      });
    }
  }
  return id;
}

describe("agregações", () => {
  it("volume, status, serviços, técnico, faturamento, ticket, equipamentos e contratos", async () => {
    const c = await company();
    await order(c, { complete: true, paid: true, qty: 2 }); // R$ 400 pago
    await order(c, { complete: true }); // R$ 200 a receber
    await order(c); // aberta
    // Contrato ativo (vigência longa) e um vencendo.
    for (const endDate of [addDays(today, 300), addDays(today, 10)]) {
      await prisma.contract.create({
        data: {
          organizationId: c.org.id,
          number: endDate === addDays(today, 10) ? 2 : 1,
          customerId: c.customer.id,
          title: "Preventiva",
          startDate: addDays(today, -10),
          endDate,
          monthlyCents: 10000,
          frequency: "MONTHLY",
          serviceId: c.service.id,
        },
      });
    }
    // Cobrança avulsa vencida há 2 dias: entra no a receber e na inadimplência do período.
    await prisma.receivable.create({
      data: {
        organizationId: c.org.id,
        source: "MANUAL",
        customerId: c.customer.id,
        description: "Venda de peça",
        amountCents: 7000,
        dueDate: addDays(today, -2),
      },
    });
    // Outra empresa com OS: não pode aparecer.
    const other = await company();
    await order(other, { complete: true, paid: true });

    const res = await get(c.cookies.owner);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.period.bucket).toBe("day");
    expect(body.volume).toHaveLength(30);
    expect(body.totals).toEqual({ opened: 3, completed: 2 });
    const todayRow = body.volume.find((v: { key: string }) => v.key === today);
    expect(todayRow).toMatchObject({ opened: 3, completed: 2 });
    expect(body.statuses).toEqual(
      expect.arrayContaining([
        { status: "COMPLETED", count: 2 },
        { status: "OPEN", count: 1 },
      ]),
    );
    expect(body.services).toEqual([{ name: "Limpeza de split", quantity: 3, totalCents: 60000 }]);
    expect(body.technicians).toHaveLength(1);
    expect(body.technicians[0]).toMatchObject({ name: "Marcos Lima", completed: 2 });
    expect(body.technicians[0].averageMinutes).toBeGreaterThanOrEqual(0);
    // Fase H: recebido = baixas no período; a receber = em aberto vencendo no período (a OS
    // aberta ainda vence "na conclusão", sem data); inadimplência = vencidas do período.
    expect(body.revenue).toEqual({
      receivedCents: 40000,
      receivedCount: 1,
      receivableCents: 27000,
      receivableCount: 2,
      overdueCents: 7000,
      overdueCount: 1,
    });
    // Ticket médio: recebido / vendas pagas (a OS paga conta uma vez).
    expect(body.ticket).toEqual({ averageCents: 40000, count: 1, totalCents: 40000 });
    expect(body.equipment).toEqual([
      expect.objectContaining({ code: "EQ-0001", name: "Split Sala", workOrders: 3 }),
    ]);
    expect(body.contracts).toEqual({ active: 1, expiring: 1, monthlyCents: 20000 });
  });

  it("período sem dados devolve zeros; agrupamento mensal acima de 62 dias", async () => {
    const c = await company();
    const empty = (await get(c.cookies.owner, "from=2024-01-01&to=2024-06-30")).json();
    expect(empty.period.bucket).toBe("month");
    expect(empty.volume).toHaveLength(6);
    expect(empty.totals).toEqual({ opened: 0, completed: 0 });
    expect(empty.ticket.averageCents).toBe(0);
    expect(empty.technicians).toEqual([]);
  });

  it("valida o período (fim antes do início, mais de 1 ano, data inválida)", async () => {
    const c = await company();
    for (const q of [
      "from=2026-12-10&to=2026-12-01",
      "from=2025-01-01&to=2026-12-31",
      "from=2026-02-30&to=2026-03-01",
      "",
    ]) {
      expect((await get(c.cookies.owner, q)).statusCode, q).toBe(400);
    }
  });
});

describe("permissões", () => {
  it("gestão vê (Básico e Equipe); técnico e financeiro não (403)", async () => {
    const team = await company();
    const basic = await company("BASIC");
    await order(basic, { complete: true });
    expect((await get(team.cookies.manager)).statusCode).toBe(200);
    const basicBody = await get(basic.cookies.owner);
    expect(basicBody.statusCode).toBe(200);
    expect(basicBody.json().totals.completed).toBe(1);
    expect((await get(team.cookies.tech)).statusCode).toBe(403);
    expect((await get(team.cookies.finance)).statusCode).toBe(403);
  });
});
