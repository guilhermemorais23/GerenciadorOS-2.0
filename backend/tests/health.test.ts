import { describe, expect, it } from "vitest";
import { createPrismaClient } from "../src/database.js";
import { testApp } from "./helpers.js";

describe("GET /health", () => {
  it("responde 200 com o banco disponível", async () => {
    const { app, prisma } = await testApp();
    const res = await app.inject({ method: "GET", url: "/health" });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ status: "ok", database: "ok" });
    expect(typeof body.uptimeSeconds).toBe("number");
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);

    await app.close();
    await prisma.$disconnect();
  });

  it("responde 503 quando o banco não pode ser aberto, sem expor detalhes", async () => {
    const broken = createPrismaClient("file:./pasta-que-nao-existe/x.db");
    const { app } = await testApp({}, broken);
    const res = await app.inject({ method: "GET", url: "/health" });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: "degraded", database: "unavailable" });
    expect(res.body).not.toMatch(/pasta-que-nao-existe|SQLITE|stack/i);

    await app.close();
  });
});
