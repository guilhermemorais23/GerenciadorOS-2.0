import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { hashPassword } from "../src/modules/auth/password.js";
import { notifyWorkOrderSent } from "../src/modules/notifications/notifications.service.js";
import {
  createTestOrganization,
  createTestUser,
  loginAs,
  TEST_PASSWORD,
  testApp,
} from "./helpers.js";

// Testes do aviso "OS enviada para o cliente" e da API do sino.

let app: FastifyInstance;
let prisma: PrismaClient;

beforeEach(async () => {
  ({ app, prisma } = await testApp());
});
afterEach(async () => {
  await app.close();
  await prisma.$disconnect();
});

/** Empresa com dono, gestor, financeiro, técnico com login e uma OS atribuída a ele. */
async function scenario() {
  const org = await createTestOrganization(prisma, "Empresa Avisos");
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const otherTechUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const archivedAdmin = await createTestUser(prisma, org.id, { role: "ADMIN" });
  await prisma.user.update({ where: { id: archivedAdmin.id }, data: { archivedAt: new Date() } });

  const technician = await prisma.technician.create({
    data: { organizationId: org.id, name: "Técnico", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "COMPANY", name: "Padaria Central" },
  });
  const workOrder = await prisma.workOrder.create({
    data: {
      organizationId: org.id,
      number: 42,
      customerId: customer.id,
      technicianId: technician.id,
      title: "Manutenção do ar",
      priority: "MEDIUM",
      status: "COMPLETED",
    },
  });
  return { org, owner, manager, finance, techUser, otherTechUser, archivedAdmin, workOrder };
}

const list = (cookie: string) =>
  app.inject({ method: "GET", url: "/api/v1/notifications", headers: { cookie } });

describe("notifyWorkOrderSent", () => {
  it("avisa dono, gestor e técnico da OS; não avisa financeiro, outro técnico nem arquivado", async () => {
    const s = await scenario();
    const count = await prisma.$transaction((tx) =>
      notifyWorkOrderSent(tx, { organizationId: s.org.id, workOrderId: s.workOrder.id }),
    );
    expect(count).toBe(3);

    const recipients = (
      await prisma.notification.findMany({ where: { workOrderId: s.workOrder.id } })
    ).map((n) => n.userId);
    expect(recipients.sort()).toEqual([s.owner.id, s.manager.id, s.techUser.id].sort());

    const notification = await prisma.notification.findFirstOrThrow({
      where: { userId: s.owner.id },
    });
    expect(notification).toMatchObject({
      type: "WORK_ORDER_SENT",
      level: "SUCCESS",
      title: "OS-00042 enviada para o cliente",
      message: '"Manutenção do ar" foi enviada para Padaria Central.',
      readAt: null,
    });
  });

  it("não gera aviso de OS de outra empresa", async () => {
    const s = await scenario();
    const other = await createTestOrganization(prisma, "Outra");
    await expect(
      prisma.$transaction((tx) =>
        notifyWorkOrderSent(tx, { organizationId: other.id, workOrderId: s.workOrder.id }),
      ),
    ).rejects.toMatchObject({ code: "WORK_ORDER_NOT_FOUND" });
    expect(await prisma.notification.count({ where: { workOrderId: s.workOrder.id } })).toBe(0);
  });
});

describe("API /api/v1/notifications", () => {
  it("sem login -> 401; dono da plataforma -> 403", async () => {
    expect((await app.inject({ method: "GET", url: "/api/v1/notifications" })).statusCode).toBe(
      401,
    );
    const email = `plat-${Date.now()}@teste.local`;
    await prisma.user.create({
      data: {
        name: "Plataforma",
        email,
        role: "PLATFORM_ADMIN",
        organizationId: null,
        passwordHash: await hashPassword(TEST_PASSWORD),
      },
    });
    const { cookie } = await loginAs(app, email);
    expect((await list(cookie)).statusCode).toBe(403);
  });

  it("lista só os avisos do próprio usuário, com contador de não lidos", async () => {
    const s = await scenario();
    await prisma.$transaction((tx) =>
      notifyWorkOrderSent(tx, { organizationId: s.org.id, workOrderId: s.workOrder.id }),
    );

    const { cookie } = await loginAs(app, s.owner.email);
    const res = await list(cookie);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.unread).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ level: "SUCCESS", workOrderId: s.workOrder.id });
    expect(body.items[0].userId).toBeUndefined();

    const { cookie: financeCookie } = await loginAs(app, s.finance.email);
    expect((await list(financeCookie)).json()).toEqual({ items: [], unread: 0 });
  });

  it("marca um aviso como lido; aviso de outra pessoa responde 404", async () => {
    const s = await scenario();
    await prisma.$transaction((tx) =>
      notifyWorkOrderSent(tx, { organizationId: s.org.id, workOrderId: s.workOrder.id }),
    );
    const managerNotification = await prisma.notification.findFirstOrThrow({
      where: { userId: s.manager.id },
    });

    const { cookie } = await loginAs(app, s.owner.email);
    const foreign = await app.inject({
      method: "POST",
      url: `/api/v1/notifications/${managerNotification.id}/read`,
      headers: { cookie },
    });
    expect(foreign.statusCode).toBe(404);
    expect(
      (await prisma.notification.findUniqueOrThrow({ where: { id: managerNotification.id } }))
        .readAt,
    ).toBeNull();

    const own = (await list(cookie)).json().items[0];
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/notifications/${own.id}/read`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(204);
    expect((await list(cookie)).json().unread).toBe(0);

    // Marcar de novo não dá erro.
    const again = await app.inject({
      method: "POST",
      url: `/api/v1/notifications/${own.id}/read`,
      headers: { cookie },
    });
    expect(again.statusCode).toBe(204);
  });

  it("marcar todas como lidas afeta só o próprio usuário", async () => {
    const s = await scenario();
    for (let i = 0; i < 2; i++) {
      await prisma.$transaction((tx) =>
        notifyWorkOrderSent(tx, { organizationId: s.org.id, workOrderId: s.workOrder.id }),
      );
    }
    const { cookie } = await loginAs(app, s.owner.email);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/read-all",
      headers: { cookie },
    });
    expect(res.json()).toEqual({ updated: 2 });
    expect((await list(cookie)).json().unread).toBe(0);
    expect(await prisma.notification.count({ where: { userId: s.manager.id, readAt: null } })).toBe(
      2,
    );
  });
});
