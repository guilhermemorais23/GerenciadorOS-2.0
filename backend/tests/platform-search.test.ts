// Busca da barra do topo para o dono da plataforma (GET /api/v1/platform/search?q=):
// empresas (nome, responsável, e-mail, CNPJ) e erros do sistema, só para PLATFORM_ADMIN e
// sem nenhum dado de trabalho das empresas (clientes, OS...).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { hashPassword } from "../src/modules/auth/password.js";
import {
  createTestOrganization,
  createTestUser,
  loginAs,
  TEST_PASSWORD,
  testApp,
} from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;
let cookie: string;

const unique = () => Math.random().toString(36).slice(2, 10);

beforeAll(async () => {
  ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000" }));
  const email = `plataforma-${unique()}@teste.local`;
  await prisma.user.create({
    data: {
      name: "Dono da Plataforma",
      email,
      role: "PLATFORM_ADMIN",
      organizationId: null,
      passwordHash: await hashPassword(TEST_PASSWORD),
    },
  });
  cookie = (await loginAs(app, email)).cookie;
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

type Item = { type: string; id: string; label: string; detail: string; href: string };
type Body = { groups: { key: string; items: Item[] }[] };

const search = (q: string, headers: Record<string, string> = { cookie }) =>
  app.inject({
    method: "GET",
    url: `/api/v1/platform/search?q=${encodeURIComponent(q)}`,
    headers,
  });
const items = async (q: string, key: string) => {
  const res = await search(q);
  expect(res.statusCode).toBe(200);
  return res.json<Body>().groups.find((g) => g.key === key)!.items;
};

/** Empresa com nome, CNPJ e responsável escolhidos. */
async function company(name: string, ownerName: string, document: string | null = null) {
  const org = await createTestOrganization(prisma);
  await prisma.organization.update({ where: { id: org.id }, data: { name, document } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  await prisma.user.update({ where: { id: owner.id }, data: { name: ownerName } });
  return { org, owner };
}

describe("acesso", () => {
  it("sem login -> 401; usuário de empresa (mesmo OWNER) -> 403", async () => {
    expect((await search("alfa", {})).statusCode).toBe(401);
    const { owner } = await company("Empresa Comum", "Pessoa Comum");
    const session = await loginAs(app, owner.email);
    expect((await search("alfa", { cookie: session.cookie })).statusCode).toBe(403);
  });

  it("termo curto -> 400; só curingas -> grupos vazios", async () => {
    expect((await search("a")).statusCode).toBe(400);
    expect((await search("%%")).json()).toEqual({
      groups: [
        { key: "companies", items: [] },
        { key: "errors", items: [] },
      ],
    });
  });
});

describe("empresas", () => {
  it("acha por nome e responsável (sem acento), e-mail e CNPJ, e aponta para a ficha", async () => {
    const tag = unique();
    const { org, owner } = await company(`Refrigeração ${tag}`, `João ${tag}`, "12345678000199");
    const expected = {
      type: "company",
      id: org.id,
      label: `Refrigeração ${tag}`,
      href: `/plataforma/empresas/${org.id}`,
    };
    for (const term of [`REFRIGERACAO ${tag}`, `joao ${tag}`, owner.email.toUpperCase()]) {
      const found = await items(term, "companies");
      expect(found, term).toHaveLength(1);
      expect(found[0]).toMatchObject(expected);
      expect(found[0]!.detail).toContain(owner.email);
    }
    const byDocument = await items("12.345.678/0001-99", "companies");
    expect(byDocument.map((i) => i.id)).toContain(org.id);
  });

  it("mostra a suspensa como suspensa e limita a 5 resultados", async () => {
    const tag = unique();
    for (let i = 0; i < 6; i++) {
      const { org } = await company(`Lote ${tag} ${i}`, "Responsável");
      await prisma.organization.update({ where: { id: org.id }, data: { status: "SUSPENDED" } });
    }
    const found = await items(tag, "companies");
    expect(found).toHaveLength(5);
    expect(found[0]!.detail).toContain("Suspensa");
  });

  it("não traz cliente nem funcionário da empresa", async () => {
    const tag = unique();
    const { org } = await company("Empresa Fechada", "Responsável");
    await prisma.customer.create({
      data: {
        organizationId: org.id,
        type: "PERSON",
        name: `Cliente ${tag}`,
        phone: "11988887777",
      },
    });
    const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
    await prisma.user.update({ where: { id: finance.id }, data: { name: `Equipe ${tag}` } });
    const body = (await search(tag)).json<Body>();
    expect(body.groups.flatMap((g) => g.items)).toEqual([]);
  });
});

describe("erros do sistema", () => {
  it("acha por mensagem e rota, em aberto antes dos resolvidos", async () => {
    const tag = unique();
    const base = { method: "GET", errorName: "TypeError", message: `Falha ${tag}` };
    const resolved = await prisma.systemError.create({
      data: { ...base, fingerprint: `a-${tag}`, route: "/a", resolvedAt: new Date() },
    });
    const open = await prisma.systemError.create({
      data: {
        ...base,
        fingerprint: `b-${tag}`,
        route: `/rota-${tag}`,
        stack: "segredo do stack",
        lastSeenAt: new Date(Date.now() - 60_000),
      },
    });
    const found = await items(`FALHA ${tag}`, "errors");
    expect(found.map((i) => i.id)).toEqual([open.id, resolved.id]);
    expect(found[0]).toMatchObject({
      type: "systemError",
      label: `TypeError: Falha ${tag}`,
      href: `/plataforma/erros?erro=${open.id}`,
    });
    expect(JSON.stringify(found)).not.toContain("segredo do stack");
    expect((await items(`/rota-${tag}`, "errors")).map((i) => i.id)).toEqual([open.id]);
  });
});
