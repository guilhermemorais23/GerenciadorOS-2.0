import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config/env.js";
import { createPrismaClient, type PrismaClient } from "../src/database.js";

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
): Promise<{ app: FastifyInstance; prisma: PrismaClient }> {
  const app = await buildApp({ config: testConfig(overrides), prisma });
  return { app, prisma };
}

/** Cria uma empresa isolada para o teste (slug único evita colisão entre testes). */
export async function createTestOrganization(prisma: PrismaClient, name = "Empresa Teste") {
  return prisma.organization.create({
    data: { name, slug: `teste-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
  });
}
