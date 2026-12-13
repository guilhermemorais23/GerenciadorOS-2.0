import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { testApp } from "./helpers.js";

// Na hospedagem, todo pedido chega à API pelo mesmo endereço interno (o do frontend). Sem
// olhar o IP de verdade, todos os clientes dividiriam um limite de requisições e de login só.
describe("limite por IP atrás do proxy da hospedagem", () => {
  let close: () => Promise<void>;
  afterEach(() => close());

  async function statuses(env: Record<string, string>, ips: string[]) {
    const { app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1", ...env });
    close = async () => {
      await app.close();
      await prisma.$disconnect();
    };
    const result: number[] = [];
    for (const ip of ips) {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { "x-real-ip": ip },
        payload: { email: "ninguem@teste.local", password: "senha-errada-123" },
      });
      result.push(res.statusCode);
    }
    return result;
  }

  it("ligado: cada IP tem o próprio limite", async () => {
    const env = { TRUST_X_REAL_IP: "true" };
    expect(await statuses(env, ["203.0.113.1", "203.0.113.2", "203.0.113.1"])).toEqual([
      401, 401, 429,
    ]);
  });

  it("ligado: endereços IPv6 da mesma rede (/64) dividem o limite", async () => {
    const env = { TRUST_X_REAL_IP: "true" };
    // Uma conexão comum recebe a rede /64 inteira: trocar o final não pode zerar o limite.
    const ips = ["2001:db8:1:2::1", "2001:db8:1:2::ffff", "2001:db8:1:3::1"];
    expect(await statuses(env, ips)).toEqual([401, 429, 401]);
  });

  it("ligado: cabeçalho que não é um IP não cria um limite novo", async () => {
    const env = { TRUST_X_REAL_IP: "true" };
    expect(await statuses(env, ["texto-1", "texto-2"])).toEqual([401, 429]);
  });

  it("desligado (padrão): ignora o cabeçalho, que qualquer um pode inventar", async () => {
    expect(loadConfig({ DATABASE_URL: "file:./x.db" }).TRUST_X_REAL_IP).toBe(false);
    expect(await statuses({}, ["203.0.113.1", "203.0.113.2"])).toEqual([401, 429]);
  });
});
