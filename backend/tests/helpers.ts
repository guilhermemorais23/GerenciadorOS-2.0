import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config/env.js";
import { createPrismaClient, type PrismaClient } from "../src/database.js";
import type { Mailer } from "../src/modules/alerts/mailer.js";
import type { DeliveryQueueOptions } from "../src/modules/reports/delivery-queue.js";
import { MemoryStorage, type FileStorage } from "../src/modules/storage/file-storage.js";

export const TEST_DATABASE_URL = "file:./prisma/test.db";

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: TEST_DATABASE_URL,
    CORS_ORIGINS: "http://localhost:6001",
    ...overrides,
  });
}

export function testPrisma(): PrismaClient {
  return createPrismaClient(TEST_DATABASE_URL);
}

export async function testApp(
  overrides: Record<string, string> = {},
  prisma: PrismaClient = testPrisma(),
  mailer?: Mailer,
  // Arquivos em memória: os testes nunca gravam na pasta storage/ de verdade.
  storage: FileStorage = new MemoryStorage(),
  // Fila de envio do PDF: nos testes as novas tentativas saem quase na hora.
  deliveryQueue: DeliveryQueueOptions = { retryDelaysMs: [5, 10] },
): Promise<{ app: FastifyInstance; prisma: PrismaClient; storage: FileStorage }> {
  const app = await buildApp({
    config: testConfig(overrides),
    prisma,
    mailer,
    storage,
    deliveryQueue,
  });
  return { app, prisma, storage };
}

/** Cria uma empresa isolada para o teste (slug único evita colisão entre testes). */
export async function createTestOrganization(prisma: PrismaClient, name = "Empresa Teste") {
  return prisma.organization.create({
    data: { name, slug: `teste-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
  });
}

export const TEST_PASSWORD = "senha-de-teste-123";

/** Cria usuário com senha (hash real Argon2id) numa empresa. */
export async function createTestUser(
  prisma: PrismaClient,
  organizationId: string,
  data: { role?: string; email?: string; name?: string; password?: string | null } = {},
) {
  const { hashPassword } = await import("../src/modules/auth/password.js");
  const password = data.password === undefined ? TEST_PASSWORD : data.password;
  return prisma.user.create({
    data: {
      organizationId,
      name: data.name ?? "Usuário Teste",
      email: data.email ?? `user-${Math.random().toString(36).slice(2, 10)}@teste.local`,
      role: data.role ?? "ADMIN",
      passwordHash: password === null ? null : await hashPassword(password),
    },
  });
}

/** Faz login e devolve o cabeçalho Cookie pronto para as próximas requisições. */
export async function loginAs(app: FastifyInstance, email: string, password = TEST_PASSWORD) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password },
  });
  if (res.statusCode !== 200) throw new Error(`login falhou: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === "gos_session");
  if (!cookie) throw new Error("login não retornou cookie de sessão");
  return { cookie: `gos_session=${cookie.value}`, token: cookie.value, response: res };
}
