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

const listCustomers = (cookie: string, query = "") =>
  app.inject({ method: "GET", url: `/api/v1/customers${query}`, headers: { cookie } });

const addCustomer = (organizationId: string, name: string) =>
  prisma.customer.create({ data: { organizationId, type: "PERSON", name } });

const namesOf = (res: { json: () => { data: { name: string }[] } }) =>
  res.json().data.map((c) => c.name);

describe("isolamento entre empresas (tenant)", () => {
  it("cada empresa só enxerga os próprios clientes", async () => {
    const orgA = await createTestOrganization(prisma, "Empresa A");
    const orgB = await createTestOrganization(prisma, "Empresa B");
    const adminA = await createTestUser(prisma, orgA.id, { name: "Admin A" });
    const adminB = await createTestUser(prisma, orgB.id, { name: "Admin B" });
    await addCustomer(orgA.id, "Cliente A1");
    await addCustomer(orgA.id, "Cliente A2");
    await addCustomer(orgB.id, "Cliente B1");

    const { cookie: cookieA } = await loginAs(app, adminA.email);
    const resA = await listCustomers(cookieA);
    expect(resA.statusCode).toBe(200);
    expect(namesOf(resA).sort()).toEqual(["Cliente A1", "Cliente A2"]);
    expect(resA.json().meta).toMatchObject({ total: 2, page: 1 });

    const { cookie: cookieB } = await loginAs(app, adminB.email);
    expect(namesOf(await listCustomers(cookieB))).toEqual(["Cliente B1"]);
  });

  it("enviar organizationId de outra empresa na query é ignorado", async () => {
    const orgA = await createTestOrganization(prisma, "Empresa A2");
    const orgB = await createTestOrganization(prisma, "Empresa B2");
    const adminA = await createTestUser(prisma, orgA.id, { name: "Somente A" });
    await addCustomer(orgB.id, "Segredo de B");

    const { cookie } = await loginAs(app, adminA.email);
    const res = await listCustomers(cookie, `?organizationId=${orgB.id}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("Segredo de B");
  });

  it("busca também respeita a empresa", async () => {
    const orgA = await createTestOrganization(prisma, "Empresa A3");
    const orgB = await createTestOrganization(prisma, "Empresa B3");
    const adminA = await createTestUser(prisma, orgA.id, { name: "Admin A3" });
    await addCustomer(orgA.id, "Carlos de A");
    await addCustomer(orgB.id, "Carlos de B");

    const { cookie } = await loginAs(app, adminA.email);
    expect(namesOf(await listCustomers(cookie, "?search=Carlos"))).toEqual(["Carlos de A"]);
  });
});

describe("permissões por papel", () => {
  it("sem login -> 401", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/customers" });
    expect(res.statusCode).toBe(401);
  });

  // Orçamentos: técnico não vê (quotes:read); os demais papéis sim.
  it.each([
    ["OWNER", 200],
    ["ADMIN", 200],
    ["MANAGER", 200],
    ["TECHNICIAN", 403],
    ["FINANCE", 200],
  ])("%s ao listar orçamentos -> %i", async (role, expected) => {
    const org = await createTestOrganization(prisma);
    const user = await createTestUser(prisma, org.id, { role });
    const { cookie } = await loginAs(app, user.email);
    const res = await app.inject({ method: "GET", url: "/api/v1/quotes", headers: { cookie } });
    expect(res.statusCode).toBe(expected);
    if (expected === 403) expect(res.json().error.code).toBe("FORBIDDEN");
  });

  it("paginação valida parâmetros", async () => {
    const org = await createTestOrganization(prisma);
    const user = await createTestUser(prisma, org.id);
    const { cookie } = await loginAs(app, user.email);
    expect((await listCustomers(cookie, "?pageSize=1000")).statusCode).toBe(400);
    expect((await listCustomers(cookie, "?page=0")).statusCode).toBe(400);
  });
});
