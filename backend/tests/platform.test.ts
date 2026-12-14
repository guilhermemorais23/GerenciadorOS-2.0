import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

// Testes da camada da plataforma: painel do dono, empresas, convites, planos e suspensão.

let app: FastifyInstance;
let prisma: PrismaClient;

beforeEach(async () => {
  ({ app, prisma } = await testApp({ APP_URL: "http://app.teste" }));
});
afterEach(async () => {
  await app.close();
  await prisma.$disconnect();
});

const uniqueEmail = (prefix: string) =>
  `${prefix}-${Math.random().toString(36).slice(2, 10)}@teste.local`;

/** Cria um dono da plataforma (sem empresa) e devolve o cookie de sessão dele. */
async function platformAdminCookie() {
  const email = uniqueEmail("plataforma");
  await prisma.user.create({
    data: {
      name: "Dono da Plataforma",
      email,
      role: "PLATFORM_ADMIN",
      organizationId: null,
      passwordHash: await hashPassword(TEST_PASSWORD),
    },
  });
  return (await loginAs(app, email)).cookie;
}

/** Cria uma empresa pela API da plataforma e devolve o corpo da resposta + token do convite. */
async function createCompany(
  cookie: string,
  overrides: Partial<{ name: string; ownerEmail: string; plan: string; addons: string[] }> = {},
) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/platform/organizations",
    headers: { cookie },
    payload: {
      name: "Refrigeração Alfa",
      ownerName: "Carlos Dono",
      ownerEmail: uniqueEmail("dono"),
      plan: "TEAM",
      addons: [],
      ...overrides,
    },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  const token = String(body.invitationUrl).split("/convite/")[1]!;
  return { body, token, organizationId: body.organization.id as string };
}

const inspect = (token: string) =>
  app.inject({ method: "GET", url: `/api/v1/invitations/${token}` });

const accept = (token: string, password = "senha-nova-123", name?: string) =>
  app.inject({
    method: "POST",
    url: `/api/v1/invitations/${token}/accept`,
    payload: name ? { password, name } : { password },
  });

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

describe("acesso às rotas da plataforma", () => {
  it("sem login -> 401", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/platform/organizations" });
    expect(res.statusCode).toBe(401);
  });

  it("usuário de empresa (mesmo OWNER) não acessa a plataforma -> 403", async () => {
    const org = await createTestOrganization(prisma);
    const user = await createTestUser(prisma, org.id, { role: "OWNER" });
    const { cookie } = await loginAs(app, user.email);
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/platform/organizations",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(403);
  });

  it("dono da plataforma não acessa rotas de negócio da empresa -> 403", async () => {
    const cookie = await platformAdminCookie();
    const res = await app.inject({ method: "GET", url: "/api/v1/customers", headers: { cookie } });
    expect(res.statusCode).toBe(403);
  });

  it("login do dono da plataforma devolve sessão do tipo plataforma, sem empresa", async () => {
    const email = uniqueEmail("plataforma");
    await prisma.user.create({
      data: {
        name: "Admin",
        email,
        role: "PLATFORM_ADMIN",
        organizationId: null,
        passwordHash: await hashPassword(TEST_PASSWORD),
      },
    });
    const { response } = await loginAs(app, email);
    const body = response.json();
    expect(body.kind).toBe("platform");
    expect(body.organization).toBeUndefined();
  });
});

describe("cadastro de empresa", () => {
  it("cria empresa, dono sem senha e convite (só o hash do token fica no banco)", async () => {
    const cookie = await platformAdminCookie();
    const { body, token, organizationId } = await createCompany(cookie, { addons: ["TIME_CLOCK"] });

    expect(body.invitationUrl).toMatch(/^http:\/\/app\.teste\/convite\/[\w-]{40,}$/);
    expect(body.organization).toMatchObject({
      name: "Refrigeração Alfa",
      plan: "TEAM",
      status: "ACTIVE",
      addons: ["TIME_CLOCK"],
      invitationPending: true,
      activeUsers: 1,
    });

    const owner = await prisma.user.findFirstOrThrow({ where: { organizationId } });
    expect(owner.role).toBe("OWNER");
    expect(owner.passwordHash).toBeNull();

    const invitations = await prisma.invitation.findMany({ where: { organizationId } });
    expect(invitations).toHaveLength(1);
    expect(invitations[0]!.tokenHash).toBe(sha256(token));
    expect(invitations[0]!.tokenHash).not.toContain(token);
    // Expira em ~7 dias.
    const days = (invitations[0]!.expiresAt.getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
  });

  it("e-mail já usado -> 409 e nada é criado", async () => {
    const cookie = await platformAdminCookie();
    const org = await createTestOrganization(prisma);
    const existing = await createTestUser(prisma, org.id);
    const before = await prisma.organization.count();

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/platform/organizations",
      headers: { cookie },
      payload: {
        name: "Duplicada",
        ownerName: "X",
        ownerEmail: existing.email.toUpperCase(),
        plan: "BASIC",
      },
    });
    expect(res.statusCode).toBe(409);
    expect(await prisma.organization.count()).toBe(before);
  });

  it("lista com contadores e busca por e-mail do dono", async () => {
    const cookie = await platformAdminCookie();
    const ownerEmail = uniqueEmail("buscavel");
    await createCompany(cookie, { name: "Empresa Buscável", ownerEmail });

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/platform/organizations?search=${encodeURIComponent(ownerEmail)}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(1);
    expect(body.items[0]).toMatchObject({
      name: "Empresa Buscável",
      displayStatus: "INVITATION_PENDING",
    });
    expect(body.counters.total).toBeGreaterThanOrEqual(1);
    expect(body.counters.invitationsPending).toBeGreaterThanOrEqual(1);
    // A lista não expõe hash de senha.
    expect(res.body).not.toMatch(/passwordHash/);
  });
});

describe("convites", () => {
  it("consulta mostra empresa e e-mail; aceite grava a senha e já abre sessão", async () => {
    const cookie = await platformAdminCookie();
    const { token, body } = await createCompany(cookie);

    const info = await inspect(token);
    expect(info.statusCode).toBe(200);
    expect(info.json()).toMatchObject({
      organization: { name: "Refrigeração Alfa" },
      email: body.organization.owner.email,
      ownerName: "Carlos Dono",
    });

    const res = await accept(token, "senha-nova-123", "Carlos Atualizado");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ kind: "organization", user: { name: "Carlos Atualizado" } });
    const sessionCookie = res.cookies.find((c) => c.name === "gos_session");
    expect(sessionCookie).toBeDefined();

    // A sessão aberta no aceite funciona numa rota de negócio.
    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { cookie: `gos_session=${sessionCookie!.value}` },
    });
    expect(me.statusCode).toBe(200);

    // E a senha definida permite login normal depois.
    await loginAs(app, body.organization.owner.email, "senha-nova-123");
  });

  it("convite só pode ser aceito uma vez", async () => {
    const cookie = await platformAdminCookie();
    const { token } = await createCompany(cookie);
    expect((await accept(token)).statusCode).toBe(200);

    const again = await accept(token, "outra-senha-999");
    expect(again.statusCode).toBe(400);
    expect(again.json().error.code).toBe("INVITATION_INVALID");
    expect((await inspect(token)).statusCode).toBe(400);
  });

  it("aceites simultâneos do mesmo convite: só um conclui", async () => {
    const cookie = await platformAdminCookie();
    const { token, organizationId } = await createCompany(cookie);

    const results = await Promise.all([
      accept(token, "senha-aaa-111"),
      accept(token, "senha-bbb-222"),
    ]);
    const ok = results.filter((r) => r.statusCode === 200);
    expect(ok).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 400)).toHaveLength(1);

    const owner = await prisma.user.findFirstOrThrow({ where: { organizationId } });
    expect(await prisma.session.count({ where: { userId: owner.id } })).toBe(1);
  });

  it("convite expirado é inválido (mesma mensagem)", async () => {
    const cookie = await platformAdminCookie();
    const { token, organizationId } = await createCompany(cookie);
    await prisma.invitation.updateMany({
      where: { organizationId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await accept(token);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe(
      "Convite inválido ou expirado. Peça um novo link a quem te convidou.",
    );
  });

  it("token inexistente ou malformado -> mesma resposta de convite inválido", async () => {
    for (const token of ["x", "a".repeat(43)]) {
      const res = await inspect(token);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("INVITATION_INVALID");
    }
  });

  it("gerar novo link revoga o anterior", async () => {
    const cookie = await platformAdminCookie();
    const { token: oldToken, organizationId } = await createCompany(cookie);

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/platform/organizations/${organizationId}/invitations`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const newToken = String(res.json().invitationUrl).split("/convite/")[1]!;

    expect((await accept(oldToken)).statusCode).toBe(400);
    expect((await accept(newToken)).statusCode).toBe(200);
  });

  it("servidor recusa senha com menos de 8 caracteres", async () => {
    const cookie = await platformAdminCookie();
    const { token, organizationId } = await createCompany(cookie);
    expect((await accept(token, "1234567")).statusCode).toBe(400);
    // O convite continua válido depois da tentativa recusada.
    const owner = await prisma.user.findFirstOrThrow({ where: { organizationId } });
    expect(owner.passwordHash).toBeNull();
    expect((await inspect(token)).statusCode).toBe(200);
  });
});

describe("suspensão", () => {
  it("convite de empresa suspensa é inválido", async () => {
    const cookie = await platformAdminCookie();
    const { token, organizationId } = await createCompany(cookie);
    await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/organizations/${organizationId}`,
      headers: { cookie },
      payload: { status: "SUSPENDED" },
    });
    expect((await inspect(token)).statusCode).toBe(400);
    expect((await accept(token)).statusCode).toBe(400);
  });

  it("suspender derruba sessões abertas e bloqueia novo login; reativar libera", async () => {
    const adminCookie = await platformAdminCookie();
    const org = await createTestOrganization(prisma);
    const user = await createTestUser(prisma, org.id, { role: "OWNER" });
    const { cookie } = await loginAs(app, user.email);

    const setStatus = (status: string) =>
      app.inject({
        method: "PATCH",
        url: `/api/v1/platform/organizations/${org.id}`,
        headers: { cookie: adminCookie },
        payload: { status },
      });

    expect((await setStatus("SUSPENDED")).statusCode).toBe(200);
    const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(401);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: user.email, password: TEST_PASSWORD },
    });
    expect(login.statusCode).toBe(403);
    expect(login.json().error.code).toBe("ORGANIZATION_SUSPENDED");

    expect((await setStatus("ACTIVE")).statusCode).toBe(200);
    await loginAs(app, user.email);
  });
});

describe("planos", () => {
  it("empresa existente sem plano informado fica em TEAM/ACTIVE (padrão da migração)", async () => {
    const org = await createTestOrganization(prisma);
    expect(org.plan).toBe("TEAM");
    expect(org.status).toBe("ACTIVE");
  });

  it("plano Básico remove permissões de equipe mesmo para o OWNER", async () => {
    const cookie = await platformAdminCookie();
    const org = await createTestOrganization(prisma);
    const user = await createTestUser(prisma, org.id, { role: "OWNER" });
    await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/organizations/${org.id}`,
      headers: { cookie },
      payload: { plan: "BASIC" },
    });

    const { cookie: ownerCookie, response } = await loginAs(app, user.email);
    const permissions: string[] = response.json().permissions;
    expect(permissions).toContain("work-orders:write");
    expect(permissions).not.toContain("users:read");
    expect(permissions).not.toContain("time-clock:read");

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/technicians",
      headers: { cookie: ownerCookie },
    });
    expect(res.statusCode).toBe(403);
  });

  it("extra Ponto libera as permissões de ponto", async () => {
    const cookie = await platformAdminCookie();
    const org = await createTestOrganization(prisma);
    const user = await createTestUser(prisma, org.id, { role: "OWNER" });
    await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/organizations/${org.id}`,
      headers: { cookie },
      payload: { addons: ["TIME_CLOCK"] },
    });
    const { response } = await loginAs(app, user.email);
    expect(response.json().permissions).toContain("time-clock:read");
  });

  it("não deixa rebaixar para Básico com mais de um usuário ativo", async () => {
    const cookie = await platformAdminCookie();
    const org = await createTestOrganization(prisma);
    await createTestUser(prisma, org.id, { role: "OWNER" });
    await createTestUser(prisma, org.id, { role: "TECHNICIAN" });

    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/organizations/${org.id}`,
      headers: { cookie },
      payload: { plan: "BASIC" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("PLAN_DOWNGRADE_BLOCKED");
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).plan).toBe(
      "TEAM",
    );
  });

  it("usuário arquivado não conta para o bloqueio de rebaixamento", async () => {
    const cookie = await platformAdminCookie();
    const org = await createTestOrganization(prisma);
    await createTestUser(prisma, org.id, { role: "OWNER" });
    const tech = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
    await prisma.user.update({ where: { id: tech.id }, data: { archivedAt: new Date() } });

    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/organizations/${org.id}`,
      headers: { cookie },
      payload: { plan: "BASIC" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().plan).toBe("BASIC");
  });
});
