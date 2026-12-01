import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { resolveSqliteUrl } from "../src/database.js";

const base = { DATABASE_URL: "file:./prisma/dev.db" };

describe("configuração de ambiente", () => {
  it("aplica padrões seguros", () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: 3333,
      CORS_ORIGINS: ["http://localhost:6001"],
    });
  });

  it("aceita várias origens de CORS separadas por vírgula", () => {
    const config = loadConfig({ ...base, CORS_ORIGINS: "http://a.test, http://b.test" });
    expect(config.CORS_ORIGINS).toEqual(["http://a.test", "http://b.test"]);
  });

  it("recusa configuração inválida com mensagem clara", () => {
    expect(() => loadConfig({ ...base, PORT: "abc" })).toThrow(/PORT/);
    expect(() => loadConfig({ DATABASE_URL: "postgres://x" })).toThrow(/SQLite/);
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, CORS_ORIGINS: "*" })).toThrow(/CORS_ORIGINS/);
  });

  it("resolve o caminho do SQLite a partir da pasta backend/, não do diretório atual", () => {
    const resolved = resolveSqliteUrl("file:./prisma/dev.db");
    expect(resolved).toMatch(/^file:/);
    expect(resolved.replace(/\\/g, "/")).toMatch(/\/backend\/prisma\/dev\.db$/);
  });
});
