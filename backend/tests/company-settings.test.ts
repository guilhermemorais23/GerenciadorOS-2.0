// Configurações › Empresa e boas-vindas: GET/PATCH /settings/company e needsSetup na sessão.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  TEST_PASSWORD,
  createTestOrganization,
  createTestUser,
  loginAs,
  testApp,
} from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1000" }));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const get = (cookie?: string) =>
  app.inject({ method: "GET", url: "/api/v1/settings/company", headers: cookie ? { cookie } : {} });
const patch = (cookie: string, payload: unknown) =>
  app.inject({
    method: "PATCH",
    url: "/api/v1/settings/company",
    headers: { cookie },
    payload: payload as object,
  });

async function createPlatformAdmin() {
  const { hashPassword } = await import("../src/modules/auth/password.js");
  return prisma.user.create({
    data: {
      name: "Plataforma",
      email: `plat-${Math.random().toString(36).slice(2, 10)}@teste.local`,
      role: "PLATFORM_ADMIN",
      organizationId: null,
      passwordHash: await hashPassword(TEST_PASSWORD),
    },
  });
}

async function asRole(role: string, orgId?: string) {
  const id = orgId ?? (await createTestOrganization(prisma)).id;
  const user = await createTestUser(prisma, id, { role });
  return { orgId: id, ...(await loginAs(app, user.email)) };
}

describe("needsSetup na sessão", () => {
  it.each([
    ["OWNER", true],
    ["ADMIN", true],
    ["MANAGER", false],
    ["TECHNICIAN", false],
  ])("%s -> %s", async (role, expected) => {
    const { response, cookie } = await asRole(role);
    expect(response.json().organization.needsSetup).toBe(expected);
    const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } });
    expect(me.json().organization.needsSetup).toBe(expected);
  });

  it("some depois de finishSetup; plataforma não tem empresa", async () => {
    const { cookie } = await asRole("OWNER");
    await patch(cookie, { finishSetup: true });
    const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } });
    expect(me.json().organization.needsSetup).toBe(false);

    const admin = await createPlatformAdmin();
    const platform = await loginAs(app, admin.email);
    expect(platform.response.json().kind).toBe("platform");
    expect(platform.response.json().organization).toBeUndefined();
  });
});

describe("GET/PATCH /settings/company", () => {
  it("dono lê e grava; slug não muda com o nome", async () => {
    const { cookie, orgId } = await asRole("OWNER");
    const before = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect((await get(cookie)).json()).toMatchObject({ hasLogo: false, needsSetup: true });

    const res = await patch(cookie, {
      name: "  Frio Total  ",
      document: "12.345.678/0001-95",
      phone: "(11) 91234-5678",
      email: "CONTATO@Frio.com",
      address: "Rua A, 10",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      name: "Frio Total",
      document: "12345678000195",
      phone: "11912345678",
      email: "contato@frio.com",
      address: "Rua A, 10",
      userName: "Usuário Teste",
      hasLogo: false,
      needsSetup: true,
    });
    const after = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(after.slug).toBe(before.slug);

    const cleared = await patch(cookie, { phone: null });
    expect(cleared.json().phone).toBeNull();
  });

  it("administrador também pode", async () => {
    const { cookie } = await asRole("ADMIN");
    expect((await get(cookie)).statusCode).toBe(200);
    expect((await patch(cookie, { name: "Nova Empresa" })).statusCode).toBe(200);
  });

  it.each(["MANAGER", "TECHNICIAN", "FINANCE"])("%s -> 403", async (role) => {
    const { cookie } = await asRole(role);
    expect((await get(cookie)).statusCode).toBe(403);
    expect((await patch(cookie, { name: "Invasão" })).statusCode).toBe(403);
  });

  it("sem login -> 401; plataforma -> 403", async () => {
    expect((await get()).statusCode).toBe(401);
    const admin = await createPlatformAdmin();
    const { cookie } = await loginAs(app, admin.email);
    expect((await get(cookie)).statusCode).toBe(403);
  });

  it("isolamento: cada empresa só mexe na própria", async () => {
    const a = await asRole("OWNER");
    const b = await asRole("OWNER");
    await patch(a.cookie, { name: "Empresa Alfa" });
    await patch(b.cookie, { name: "Empresa Beta", organizationId: a.orgId, id: a.orgId });
    expect((await get(a.cookie)).json().name).toBe("Empresa Alfa");
    expect((await get(b.cookie)).json().name).toBe("Empresa Beta");
  });

  it("campos extras (plan, status, slug) não alteram nada", async () => {
    const { cookie, orgId } = await asRole("OWNER");
    const before = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const res = await patch(cookie, {
      name: "Ok Ltda",
      plan: "TEAM",
      status: "SUSPENDED",
      slug: "x",
    });
    expect(res.statusCode).toBe(200);
    const after = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(after).toMatchObject({ plan: before.plan, status: before.status, slug: before.slug });
    // Só campos desconhecidos = nada para alterar.
    expect((await patch(cookie, { plan: "TEAM" })).statusCode).toBe(400);
  });

  it("valida nome, documento e corpo vazio", async () => {
    const { cookie } = await asRole("OWNER");
    for (const body of [
      { name: "" },
      { name: "   " },
      { name: null },
      { name: "A" },
      {},
      { document: "123" },
    ]) {
      expect((await patch(cookie, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it("finishSetup é idempotente", async () => {
    const { cookie, orgId } = await asRole("OWNER");
    const first = await patch(cookie, { finishSetup: true });
    expect(first.json().needsSetup).toBe(false);
    const stamp = (await prisma.organization.findUniqueOrThrow({ where: { id: orgId } }))
      .setupCompletedAt;
    expect(stamp).not.toBeNull();
    const second = await patch(cookie, { finishSetup: true });
    expect(second.statusCode).toBe(200);
    expect(
      (await prisma.organization.findUniqueOrThrow({ where: { id: orgId } })).setupCompletedAt,
    ).toEqual(stamp);
  });
});

describe("userName", () => {
  it("muda só o usuário da sessão e aparece em /auth/me e no GET", async () => {
    const { cookie, orgId } = await asRole("OWNER");
    const colleague = await createTestUser(prisma, orgId, { name: "Colega" });
    const other = await asRole("OWNER");
    const otherBefore = await prisma.user.findFirstOrThrow({
      where: { organizationId: other.orgId },
    });

    const res = await patch(cookie, { userName: "  Maria Souza ", name: "Frio Total" });
    expect(res.statusCode).toBe(200);
    expect(res.json().userName).toBe("Maria Souza");
    expect((await get(cookie)).json().userName).toBe("Maria Souza");
    const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } });
    expect(me.json().user.name).toBe("Maria Souza");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: colleague.id } })).name).toBe(
      "Colega",
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id: otherBefore.id } })).name).toBe(
      otherBefore.name,
    );
  });

  it("name e userName recusam caracteres de controle", async () => {
    const { cookie } = await asRole("OWNER");
    for (const body of [
      { name: "Frio\u0000Total" },
      { userName: "Ana\nSouza" },
      { name: "A\tB" },
    ]) {
      const res = await patch(cookie, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it("nome vazio -> 400 sem gravar nada da empresa", async () => {
    const { cookie } = await asRole("OWNER");
    const before = (await get(cookie)).json();
    const res = await patch(cookie, { userName: "  ", name: "Outro Nome" });
    expect(res.statusCode).toBe(400);
    expect((await get(cookie)).json()).toEqual(before);
  });
});

describe("rota de usuários removida", () => {
  it("GET /api/v1/users -> 404", async () => {
    const { cookie } = await asRole("OWNER");
    const res = await app.inject({ method: "GET", url: "/api/v1/users", headers: { cookie } });
    expect(res.statusCode).toBe(404);
  });
});
