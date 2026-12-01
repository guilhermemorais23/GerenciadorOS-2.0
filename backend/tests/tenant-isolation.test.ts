import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  // Muitos logins neste arquivo: limite alto (o limite de login é testado em auth.test.ts).
  ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1000" }));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const listUsers = (cookie: string, query = "") =>
  app.inject({ method: "GET", url: `/api/v1/users${query}`, headers: { cookie } });

describe("isolamento entre empresas (tenant)", () => {
  it("cada empresa só enxerga os próprios usuários", async () => {
    const orgA = await createTestOrganization(prisma, "Empresa A");
    const orgB = await createTestOrganization(prisma, "Empresa B");
    const adminA = await createTestUser(prisma, orgA.id, { name: "Admin A" });
    await createTestUser(prisma, orgA.id, { name: "Colega A", role: "TECHNICIAN" });
    const adminB = await createTestUser(prisma, orgB.id, { name: "Admin B" });

    const { cookie: cookieA } = await loginAs(app, adminA.email);
    const resA = await listUsers(cookieA);
    expect(resA.statusCode).toBe(200);
    const namesA = resA.json().data.map((u: { name: string }) => u.name);
    expect(namesA.sort()).toEqual(["Admin A", "Colega A"]);
    expect(resA.json().meta).toMatchObject({ total: 2, page: 1 });

    const { cookie: cookieB } = await loginAs(app, adminB.email);
    const namesB = (await listUsers(cookieB)).json().data.map((u: { name: string }) => u.name);
    expect(namesB).toEqual(["Admin B"]);
  });

  it("enviar organizationId de outra empresa na query é ignorado", async () => {
    const orgA = await createTestOrganization(prisma, "Empresa A2");
    const orgB = await createTestOrganization(prisma, "Empresa B2");
    const adminA = await createTestUser(prisma, orgA.id, { name: "Somente A" });
    await createTestUser(prisma, orgB.id, { name: "Segredo de B" });

    const { cookie } = await loginAs(app, adminA.email);
    const res = await listUsers(cookie, `?organizationId=${orgB.id}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("Segredo de B");
  });

  it("busca também respeita a empresa", async () => {
    const orgA = await createTestOrganization(prisma, "Empresa A3");
    const orgB = await createTestOrganization(prisma, "Empresa B3");
    const adminA = await createTestUser(prisma, orgA.id, { name: "Carlos de A" });
    await createTestUser(prisma, orgB.id, { name: "Carlos de B" });

    const { cookie } = await loginAs(app, adminA.email);
    const names = (await listUsers(cookie, "?search=Carlos"))
      .json()
      .data.map((u: { name: string }) => u.name);
    expect(names).toEqual(["Carlos de A"]);
  });

  it("nunca devolve hash de senha", async () => {
    const org = await createTestOrganization(prisma);
    const admin = await createTestUser(prisma, org.id);
    const { cookie } = await loginAs(app, admin.email);
    const res = await listUsers(cookie);
    expect(res.body).not.toMatch(/passwordHash|argon2/);
  });
});

describe("permissões por papel", () => {
  it("sem login -> 401", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/users" });
    expect(res.statusCode).toBe(401);
  });

  it.each([
    ["OWNER", 200],
    ["ADMIN", 200],
    ["MANAGER", 200],
    ["TECHNICIAN", 403],
    ["FINANCE", 403],
  ])("%s ao listar usuários -> %i", async (role, expected) => {
    const org = await createTestOrganization(prisma);
    const user = await createTestUser(prisma, org.id, { role });
    const { cookie } = await loginAs(app, user.email);
    const res = await listUsers(cookie);
    expect(res.statusCode).toBe(expected);
    if (expected === 403) expect(res.json().error.code).toBe("FORBIDDEN");
  });

  it("paginação valida parâmetros", async () => {
    const org = await createTestOrganization(prisma);
    const user = await createTestUser(prisma, org.id);
    const { cookie } = await loginAs(app, user.email);
    expect((await listUsers(cookie, "?pageSize=1000")).statusCode).toBe(400);
    expect((await listUsers(cookie, "?page=0")).statusCode).toBe(400);
  });
});
