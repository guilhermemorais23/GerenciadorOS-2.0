import helmet from "@fastify/helmet";
import rateLimit, { normalizeIP } from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { isIP } from "node:net";

/**
 * IP usado no limite de requisições. Atrás do proxy da hospedagem, request.ip é o endereço
 * interno do proxy (igual para todo mundo); o do visitante vem em X-Real-IP. Valor que não é
 * um IP é ignorado, para ninguém ganhar um limite novo inventando texto.
 * normalizeIP junta os endereços IPv6 da mesma rede (/64): uma conexão comum recebe todos eles.
 */
function clientIp(request: FastifyRequest): string {
  const realIp = request.headers["x-real-ip"];
  return normalizeIP(typeof realIp === "string" && isIP(realIp) ? realIp : request.ip);
}

/**
 * Cabeçalhos de segurança (Helmet) e limite de requisições por IP.
 * A API só responde JSON, então a política de conteúdo é a mais restritiva possível.
 */
export async function registerSecurity(
  app: FastifyInstance,
  options: { rateLimitMax: number; rateLimitWindow: string; trustRealIp: boolean },
) {
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
  });

  await app.register(rateLimit, {
    max: options.rateLimitMax,
    timeWindow: options.rateLimitWindow,
    // Sem proxy, o cabeçalho é ignorado: qualquer um poderia inventar o próprio IP.
    ...(options.trustRealIp ? { keyGenerator: clientIp } : {}),
  });
}
