import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { AppError } from "../src/errors/app-error.js";
import { parse } from "../src/shared/validation.js";
import type { PrismaClient } from "../src/database.js";
import { testApp } from "./helpers.js";

let app: FastifyInstance | undefined;
let prisma: PrismaClient | undefined;

/** Rotas criadas só no teste, para exercitar o tratamento central de erros. */
async function appWithTestRoutes(overrides: Record<string, string> = {}) {
  const built = await testApp(overrides);
  app = built.app;
  prisma = built.prisma;
  const bodySchema = z.object({ name: z.string().min(2), age: z.number().int().positive() });
  app.post("/__test/validate", async (request) => {
    const data = parse(bodySchema, request.body);
    return { ok: true, data };
  });
  app.get("/__test/app-error", async () => {
    throw new AppError(409, "CUSTOMER_DOCUMENT_TAKEN", "Já existe um cliente com este documento.");
  });
  app.get("/__test/crash", async () => {
    throw new Error("detalhe interno secreto: senha=123 em /srv/app/x.ts");
  });
  return app;
}

afterEach(async () => {
  await app?.close();
  await prisma?.$disconnect();
  app = undefined;
  prisma = undefined;
});

describe("formato de erro da API", () => {
  it("rota inexistente -> 404 ROUTE_NOT_FOUND", async () => {
    const app = await appWithTestRoutes();
    const res = await app.inject({ method: "GET", url: "/nao-existe" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "ROUTE_NOT_FOUND", message: "Rota GET /nao-existe não existe." },
    });
  });

  it("validação Zod -> 400 VALIDATION_ERROR com campo e mensagem", async () => {
    const app = await appWithTestRoutes();
    const res = await app.inject({
      method: "POST",
      url: "/__test/validate",
      payload: { name: "A", age: -1 },
    });
    expect(res.statusCode).toBe(400);
    const { error } = res.json();
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.details.map((d: { path: string }) => d.path).sort()).toEqual(["age", "name"]);
  });

  it("entrada válida passa pela validação", async () => {
    const app = await appWithTestRoutes();
    const res = await app.inject({
      method: "POST",
      url: "/__test/validate",
      payload: { name: "Ana", age: 30 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, data: { name: "Ana", age: 30 } });
  });

  it("AppError mantém status, código e mensagem", async () => {
    const app = await appWithTestRoutes();
    const res = await app.inject({ method: "GET", url: "/__test/app-error" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toEqual({
      code: "CUSTOMER_DOCUMENT_TAKEN",
      message: "Já existe um cliente com este documento.",
    });
  });

  it("erro inesperado -> 500 genérico, sem vazar mensagem interna nem stack", async () => {
    const app = await appWithTestRoutes();
    const res = await app.inject({ method: "GET", url: "/__test/crash" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Erro interno. Tente novamente em instantes." },
    });
    expect(res.body).not.toMatch(/secreto|senha|stack|\.ts/);
  });

  it("JSON malformado -> 400 BAD_REQUEST", async () => {
    const app = await appWithTestRoutes();
    const res = await app.inject({
      method: "POST",
      url: "/__test/validate",
      headers: { "content-type": "application/json" },
      payload: "{ isso nao e json",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("BAD_REQUEST");
  });
});

describe("segurança HTTP", () => {
  it("envia cabeçalhos de segurança (Helmet)", async () => {
    const app = await appWithTestRoutes();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("limita requisições por IP -> 429 RATE_LIMITED", async () => {
    const app = await appWithTestRoutes({ RATE_LIMIT_MAX: "2" });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await app.inject({ method: "GET", url: "/health" })).statusCode);
    }
    expect(statuses).toEqual([200, 200, 429]);
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.json().error.code).toBe("RATE_LIMITED");
  });
});
