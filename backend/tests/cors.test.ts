import { describe, expect, it } from "vitest";
import { testApp } from "./helpers.js";

describe("CORS", () => {
  it("libera a origem do frontend configurada", async () => {
    const { app, prisma } = await testApp({ CORS_ORIGINS: "http://localhost:6001" });
    const res = await app.inject({
      method: "OPTIONS",
      url: "/health",
      headers: { origin: "http://localhost:6001", "access-control-request-method": "GET" },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:6001");
    await app.close();
    await prisma.$disconnect();
  });

  it("não libera origens fora da lista", async () => {
    const { app, prisma } = await testApp({ CORS_ORIGINS: "http://localhost:6001" });
    const res = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://site-malicioso.example" },
    });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
    await prisma.$disconnect();
  });
});
