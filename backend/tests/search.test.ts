// Busca global (GET /api/v1/search?q=): escopo por empresa, técnico só com as OS dele,
// permissão por tipo, plano Básico x Equipe, termo curto, códigos de OS/orçamento e
// protocolo do PDF, acento e maiúscula.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  allowedGroups,
  documentDigits,
  formatDocument,
  formatPhone,
  mergeById,
  parseQuoteNumber,
  parseWorkOrderNumber,
} from "../src/modules/search/search-rules.js";
import { foldText } from "../src/shared/registry.js";
import { effectivePermissions } from "../src/shared/plans.js";
import { permissionsFor } from "../src/shared/permissions.js";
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

type Item = {
  type: string;
  id: string;
  code: string | null;
  label: string;
  detail: string;
  href: string;
};
type Body = { groups: { key: string; items: Item[] }[] };

const search = (cookie: string, q: string) =>
  app.inject({
    method: "GET",
    url: `/api/v1/search?q=${encodeURIComponent(q)}`,
    headers: { cookie },
  });

/** Resultados de um grupo (undefined = grupo nem veio, ou seja, sem permissão). */
const group = (body: Body, key: string) => body.groups.find((g) => g.key === key)?.items;

let seq = 0;
/**
 * Empresa com dono, financeiro e dois técnicos com login; clientes com acento, documento e
 * telefone; um serviço; OS do técnico 1 e do técnico 2; um orçamento; um PDF com protocolo.
 */
async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma);
  if (plan !== "TEAM") await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const otherTechUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const tech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Silva", userId: techUser.id },
  });
  const otherTech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Paulo Souza", userId: otherTechUser.id },
  });
  const joao = await prisma.customer.create({
    data: {
      organizationId: org.id,
      type: "PERSON",
      name: "João Ávila",
      document: "52998224725",
      phone: "11988887777",
      city: "Recife",
    },
  });
  const padaria = await prisma.customer.create({
    data: { organizationId: org.id, type: "COMPANY", name: "Padaria Pão Quente" },
  });
  const archived = await prisma.customer.create({
    data: {
      organizationId: org.id,
      type: "PERSON",
      name: "João Arquivado",
      archivedAt: new Date(),
    },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Manutenção de Split", category: "Climatização" },
  });
  const mine = await prisma.workOrder.create({
    data: {
      organizationId: org.id,
      number: 12,
      customerId: joao.id,
      technicianId: tech.id,
      title: "Instalação do ar",
      priority: "MEDIUM",
      status: "OPEN",
    },
  });
  const notMine = await prisma.workOrder.create({
    data: {
      organizationId: org.id,
      number: 13,
      customerId: padaria.id,
      technicianId: otherTech.id,
      title: "Limpeza do forno",
      priority: "MEDIUM",
      status: "COMPLETED",
    },
  });
  const quote = await prisma.quote.create({
    data: { organizationId: org.id, number: 7, customerId: padaria.id, status: "DRAFT" },
  });
  // Protocolo único por teste (verifyCode é único no banco inteiro).
  seq += 1;
  const verifyCode = `7F3K92QA${String(seq).padStart(4, "0")}`;
  await prisma.workOrderReport.create({
    data: {
      organizationId: org.id,
      workOrderId: notMine.id,
      version: 1,
      status: "READY",
      template: "CLASSIC",
      verifyCode,
    },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    tech: (await loginAs(app, techUser.email)).cookie,
  };
  return { org, joao, padaria, archived, service, mine, notMine, quote, verifyCode, cookies };
}

describe("GET /api/v1/search", () => {
  it("sem login -> 401", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/search?q=ab" });
    expect(res.statusCode).toBe(401);
  });

  it("termo com menos de 2 caracteres -> 400", async () => {
    const c = await company();
    expect((await search(c.cookies.owner, "a")).statusCode).toBe(400);
    expect((await search(c.cookies.owner, "  a  ")).statusCode).toBe(400);
    expect((await search(c.cookies.owner, "x".repeat(101))).statusCode).toBe(400);
  });

  it("acha OS pelo código (OS-00012 ou só 12), título e cliente, com link da tela", async () => {
    const c = await company();
    for (const q of ["OS-00012", "os 12", "12"]) {
      const items = group((await search(c.cookies.owner, q)).json(), "workOrders")!;
      expect(items[0]).toMatchObject({
        type: "workOrder",
        id: c.mine.id,
        code: "OS-00012",
        label: "Instalação do ar",
        href: `/os/${c.mine.id}`,
      });
    }
    // Título e nome do cliente, sem acento e em maiúsculas.
    const byTitle = group((await search(c.cookies.owner, "INSTALACAO")).json(), "workOrders")!;
    expect(byTitle.map((i) => i.id)).toEqual([c.mine.id]);
    const byCustomer = group((await search(c.cookies.owner, "pao quente")).json(), "workOrders")!;
    expect(byCustomer.map((i) => i.id)).toEqual([c.notMine.id]);
  });

  it("acha orçamento pelo código ORC-00007 e pelo cliente", async () => {
    const c = await company();
    for (const q of ["ORC-00007", "orc 7"]) {
      const items = group((await search(c.cookies.owner, q)).json(), "quotes")!;
      expect(items[0]).toMatchObject({
        type: "quote",
        code: "ORC-00007",
        label: "Padaria Pão Quente",
        detail: "Rascunho",
        href: `/orcamentos/${c.quote.id}`,
      });
    }
    const byCustomer = group((await search(c.cookies.owner, "PADARIA")).json(), "quotes")!;
    expect(byCustomer.map((i) => i.id)).toEqual([c.quote.id]);
  });

  it("acha cliente por nome (acento/maiúscula), CPF com ou sem pontuação e telefone; sem arquivados", async () => {
    const c = await company();
    for (const q of ["joao avila", "JOÃO", "529.982.247-25", "52998224725", "(11) 98888"]) {
      const items = group((await search(c.cookies.owner, q)).json(), "customers")!;
      expect(
        items.map((i) => i.id),
        q,
      ).toEqual([c.joao.id]);
      expect(items[0]).toMatchObject({
        label: "João Ávila",
        detail: "529.982.247-25 · (11) 98888-7777 · Recife",
        href: `/clientes/${c.joao.id}`,
      });
    }
  });

  it("acha serviço pelo nome sem acento", async () => {
    const c = await company();
    const items = group((await search(c.cookies.owner, "manutencao")).json(), "services")!;
    expect(items).toEqual([
      {
        type: "service",
        id: c.service.id,
        code: null,
        label: "Manutenção de Split",
        detail: "Climatização",
        href: `/servicos/${c.service.id}`,
      },
    ]);
  });

  it("protocolo do PDF (com ou sem traços) leva à OS", async () => {
    const c = await company();
    const formatted = c.verifyCode.match(/.{4}/g)!.join("-").toLowerCase();
    for (const q of [c.verifyCode, formatted]) {
      const items = group((await search(c.cookies.owner, q)).json(), "workOrders")!;
      expect(items[0]).toMatchObject({ id: c.notMine.id, code: "OS-00013" });
      expect(items[0]!.detail).toContain("Protocolo");
    }
  });

  it("não vaza nada de outra empresa (OS, orçamento, cliente, serviço e protocolo)", async () => {
    const a = await company();
    const b = await company();
    for (const q of ["João", "12", "ORC-00007", "Manutenção", "Padaria", b.verifyCode]) {
      const res = await search(a.cookies.owner, q);
      expect(res.statusCode).toBe(200);
      const ids = (res.json() as Body).groups.flatMap((g) => g.items.map((i) => i.id));
      for (const id of [
        b.joao.id,
        b.padaria.id,
        b.service.id,
        b.mine.id,
        b.notMine.id,
        b.quote.id,
      ]) {
        expect(ids, q).not.toContain(id);
      }
    }
    // O protocolo de B, buscado por A, não acha nada.
    expect(group((await search(a.cookies.owner, b.verifyCode)).json(), "workOrders")).toEqual([]);
  });

  it("técnico só vê as OS dele (código, texto e protocolo) e não vê orçamentos", async () => {
    const c = await company();
    const body13 = (await search(c.cookies.tech, "13")).json() as Body;
    expect(group(body13, "workOrders")).toEqual([]);
    const byText = group((await search(c.cookies.tech, "do")).json(), "workOrders")!;
    expect(byText.map((i) => i.id)).toEqual([c.mine.id]);
    expect(group((await search(c.cookies.tech, c.verifyCode)).json(), "workOrders")).toEqual([]);
    // Orçamento exige quotes:read (o técnico não tem); clientes e serviços ele consulta.
    const body = (await search(c.cookies.tech, "padaria")).json() as Body;
    // Equipamentos: só os das OS dele (Fase G). Contratos: o técnico não vê.
    expect(body.groups.map((g) => g.key)).toEqual([
      "workOrders",
      "customers",
      "services",
      "equipment",
    ]);
    expect(group(body, "customers")!.map((i) => i.id)).toEqual([c.padaria.id]);
  });

  it("financeiro vê orçamentos e todas as OS da empresa", async () => {
    const c = await company();
    const body = (await search(c.cookies.finance, "padaria")).json() as Body;
    expect(body.groups.map((g) => g.key)).toEqual([
      "workOrders",
      "quotes",
      "customers",
      "services",
    ]);
    expect(group(body, "workOrders")!.map((i) => i.id)).toEqual([c.notMine.id]);
  });

  it("plano Básico: o dono pesquisa os 7 grupos (OS, orçamentos, clientes, serviços, equipamentos, contratos e chamados)", async () => {
    const c = await company("BASIC");
    const body = (await search(c.cookies.owner, "padaria")).json() as Body;
    expect(body.groups.map((g) => g.key)).toEqual([
      "workOrders",
      "quotes",
      "customers",
      "services",
      "equipment",
      "contracts",
      "tickets",
    ]);
    expect(group(body, "quotes")!.map((i) => i.id)).toEqual([c.quote.id]);
  });

  it("no máximo 5 resultados por grupo", async () => {
    const c = await company();
    await prisma.customer.createMany({
      data: Array.from({ length: 8 }, (_, i) => ({
        organizationId: c.org.id,
        type: "PERSON",
        name: `Cliente Repetido ${i}`,
      })),
    });
    const items = group((await search(c.cookies.owner, "repetido")).json(), "customers")!;
    expect(items).toHaveLength(5);
  });

  it("limite próprio: a 121ª busca no mesmo minuto recebe 429", async () => {
    // App novo: o contador de requisições começa do zero (o geral fica bem alto).
    const { app: fresh, prisma: freshPrisma } = await testApp({
      LOGIN_RATE_LIMIT_MAX: "1000",
      RATE_LIMIT_MAX: "10000",
    });
    try {
      const org = await createTestOrganization(freshPrisma);
      const owner = await createTestUser(freshPrisma, org.id, { role: "OWNER" });
      const { cookie } = await loginAs(fresh, owner.email);
      const hit = () =>
        fresh.inject({ method: "GET", url: "/api/v1/search?q=ab", headers: { cookie } });
      for (let i = 0; i < 120; i++) expect((await hit()).statusCode).toBe(200);
      expect((await hit()).statusCode).toBe(429);
    } finally {
      await fresh.close();
      await freshPrisma.$disconnect();
    }
  });

  it("% e _ não viram curinga", async () => {
    const c = await company();
    const body = (await search(c.cookies.owner, "%%")).json() as Body;
    expect(body.groups.every((g) => g.items.length === 0)).toBe(true);
  });
});

describe("regras puras da busca", () => {
  it("lê número de OS e de orçamento", () => {
    expect(parseWorkOrderNumber("OS-00012")).toBe(12);
    expect(parseWorkOrderNumber("os 12")).toBe(12);
    expect(parseWorkOrderNumber("#12")).toBe(12);
    expect(parseWorkOrderNumber("12")).toBe(12);
    expect(parseWorkOrderNumber("ORC-12")).toBeNull();
    expect(parseWorkOrderNumber("ar 12")).toBeNull();
    expect(parseQuoteNumber("ORC-00003")).toBe(3);
    expect(parseQuoteNumber("3")).toBe(3);
    expect(parseQuoteNumber("OS-3")).toBeNull();
  });

  it("dígitos de documento só quando o termo parece número", () => {
    expect(documentDigits("529.982.247-25")).toBe("52998224725");
    expect(documentDigits("(11) 9888")).toBe("119888");
    expect(documentDigits("OS-12")).toBeNull();
    expect(documentDigits("joao")).toBeNull();
    // Poucos dígitos = provável número de OS/orçamento, não documento.
    expect(documentDigits("12")).toBeNull();
    expect(documentDigits("1122")).toBe("1122");
  });

  it("dobra acento, maiúscula e espaços", () => {
    expect(foldText("  JOÃO   Ávila ")).toBe("joao avila");
    expect(foldText("Manutenção")).toBe("manutencao");
  });

  it("formata documento e telefone", () => {
    expect(formatDocument("52998224725")).toBe("529.982.247-25");
    expect(formatDocument("11222333000181")).toBe("11.222.333/0001-81");
    expect(formatPhone("11988887777")).toBe("(11) 98888-7777");
    expect(formatPhone("1133334444")).toBe("(11) 3333-4444");
  });

  it("grupos seguem a permissão efetiva (papel ∩ plano)", () => {
    const tech = effectivePermissions(permissionsFor("TECHNICIAN"), "TEAM", []);
    expect(allowedGroups(tech)).toEqual(["workOrders", "customers", "services", "equipment"]);
    const owner = effectivePermissions(permissionsFor("OWNER"), "BASIC", []);
    expect(allowedGroups(owner)).toEqual([
      "workOrders",
      "quotes",
      "customers",
      "services",
      "equipment",
      "contracts",
      "tickets",
    ]);
    // Plano desconhecido não libera nada.
    expect(allowedGroups(effectivePermissions(permissionsFor("OWNER"), "XYZ", []))).toEqual([]);
  });

  it("junta listas sem repetir e corta no máximo", () => {
    const a = [{ id: "1" }, { id: "2" }];
    const b = [{ id: "2" }, { id: "3" }, { id: "4" }];
    expect(mergeById(a, b, 3).map((r) => r.id)).toEqual(["1", "2", "3"]);
  });
});
