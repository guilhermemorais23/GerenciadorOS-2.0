import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { hashPassword, verifyPassword } from "../src/modules/auth/password.js";
import { hashSessionToken } from "../src/modules/auth/session-token.js";
import {
  createTestOrganization,
  createTestUser,
  loginAs,
  TEST_PASSWORD,
  testApp,
} from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeEach(async () => {
  ({ app, prisma } = await testApp());
});
afterEach(async () => {
  await app.close();
  await prisma.$disconnect();
});

async function setupUser(data: Parameters<typeof createTestUser>[2] = {}) {
  const org = await createTestOrganization(prisma, "Empresa Login");
  const user = await createTestUser(prisma, org.id, data);
  return { org, user };
}

const login = (email: string, password: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password }, headers });

const me = (cookie?: string) =>
  app.inject({ method: "GET", url: "/api/v1/auth/me", headers: cookie ? { cookie } : {} });

describe("senhas", () => {
  it("usa Argon2id com salt (hashes diferentes para a mesma senha)", async () => {
    const a = await hashPassword("minha-senha");
    const b = await hashPassword("minha-senha");
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword(a, "minha-senha")).toBe(true);
    expect(await verifyPassword(a, "outra")).toBe(false);
    expect(await verifyPassword("hash-corrompido", "x")).toBe(false);
  });
});

describe("POST /api/v1/auth/login", () => {
  it("credenciais corretas -> 200, dados públicos e cookie de sessão seguro", async () => {
    const { org, user } = await setupUser({ role: "MANAGER", name: "Maria" });
    const res = await login(user.email, TEST_PASSWORD);

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user).toEqual({ id: user.id, name: "Maria", email: user.email, role: "MANAGER" });
    expect(body.organization).toMatchObject({ id: org.id, name: org.name });
    expect(body.permissions).toContain("customers:write");
    expect(body.permissions).not.toContain("users:manage");
    expect(res.body).not.toMatch(/passwordHash|argon2/);

    const cookie = res.cookies.find((c) => c.name === "gos_session");
    expect(cookie).toBeDefined();
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
    expect(cookie!.value.length).toBeGreaterThanOrEqual(43);
  });

  it("e-mail é aceito sem diferenciar maiúsculas e espaços", async () => {
    const { user } = await setupUser({ email: "ana.souza@teste.local" });
    const res = await login("  ANA.Souza@Teste.LOCAL ", TEST_PASSWORD);
    expect(res.statusCode).toBe(200);
    expect(res.json().user.id).toBe(user.id);
  });

  it("guarda apenas o hash do token no banco", async () => {
    const { user } = await setupUser();
    const { token } = await loginAs(app, user.email);
    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.tokenHash).toBe(hashSessionToken(token));
    expect(sessions[0]!.tokenHash).not.toBe(token);
  });

  it("senha errada, e-mail inexistente, usuário sem senha e arquivado -> mesma resposta 401", async () => {
    const { user } = await setupUser();
    const semSenha = await createTestUser(prisma, user.organizationId!, { password: null });
    const arquivado = await createTestUser(prisma, user.organizationId!);
    await prisma.user.update({ where: { id: arquivado.id }, data: { archivedAt: new Date() } });

    const attempts = [
      await login(user.email, "senha-errada"),
      await login("ninguem@teste.local", TEST_PASSWORD),
      await login(semSenha.email, TEST_PASSWORD),
      await login(arquivado.email, TEST_PASSWORD),
    ];
    for (const res of attempts) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({
        error: { code: "INVALID_CREDENTIALS", message: "E-mail ou senha inválidos." },
      });
      expect(res.cookies.find((c) => c.name === "gos_session")).toBeUndefined();
    }
  });

  it("dados malformados -> 400 VALIDATION_ERROR", async () => {
    const res = await login("nao-e-email", "");
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("bloqueia login vindo de outro site (CSRF) -> 403", async () => {
    const { user } = await setupUser();
    const res = await login(user.email, TEST_PASSWORD, { origin: "http://site-malicioso.example" });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("FORBIDDEN_ORIGIN");
  });

  it("aceita login vindo do frontend autorizado", async () => {
    const { user } = await setupUser();
    const res = await login(user.email, TEST_PASSWORD, { origin: "http://localhost:6001" });
    expect(res.statusCode).toBe(200);
  });

  it("limita tentativas de login por IP -> 429", async () => {
    await app.close();
    await prisma.$disconnect();
    ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "3" }));
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await login("x@teste.local", "errada")).statusCode);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
  });
});

describe("sessão: /me e /logout", () => {
  it("sem cookie -> 401 UNAUTHENTICATED", async () => {
    const res = await me();
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHENTICATED");
  });

  it("token inventado -> 401", async () => {
    expect((await me("gos_session=token-inventado")).statusCode).toBe(401);
  });

  it("com sessão válida -> devolve usuário, empresa e permissões", async () => {
    const { org, user } = await setupUser({ role: "TECHNICIAN" });
    const { cookie } = await loginAs(app, user.email);
    const res = await me(cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      user: { id: user.id, role: "TECHNICIAN" },
      organization: { id: org.id },
      // Técnico consulta a equipe (Fase C); no plano Equipe isso inclui technicians:read.
      permissions: [
        "customers:read",
        "technicians:read",
        "services:read",
        // Fase G: técnico consulta os equipamentos das OS dele.
        "equipment:read",
        "work-orders:read",
        "work-orders:write",
      ],
    });
  });

  it("sessão vencida -> 401 e a sessão é apagada", async () => {
    const { user } = await setupUser();
    const { cookie, token } = await loginAs(app, user.email);
    await prisma.session.update({
      where: { tokenHash: hashSessionToken(token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await me(cookie)).statusCode).toBe(401);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("usuário arquivado perde o acesso imediatamente, mesmo com sessão aberta", async () => {
    const { user } = await setupUser();
    const { cookie } = await loginAs(app, user.email);
    expect((await me(cookie)).statusCode).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { archivedAt: new Date() } });
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it("logout invalida a sessão no servidor e limpa o cookie", async () => {
    const { user } = await setupUser();
    const { cookie } = await loginAs(app, user.email);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(204);
    const cleared = res.cookies.find((c) => c.name === "gos_session");
    expect(cleared?.value).toBe("");

    // Reusar o token antigo não funciona mais.
    expect((await me(cookie)).statusCode).toBe(401);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("logout sem estar logado também responde 204", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/logout" });
    expect(res.statusCode).toBe(204);
  });

  it("logout em um dispositivo não derruba a sessão de outro", async () => {
    const { user } = await setupUser();
    const celular = await loginAs(app, user.email);
    const computador = await loginAs(app, user.email);
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie: celular.cookie },
    });
    expect((await me(celular.cookie)).statusCode).toBe(401);
    expect((await me(computador.cookie)).statusCode).toBe(200);
  });
});
