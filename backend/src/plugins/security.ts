import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";

/**
 * Cabeçalhos de segurança (Helmet) e limite de requisições por IP.
 * A API só responde JSON, então a política de conteúdo é a mais restritiva possível.
 */
export async function registerSecurity(
  app: FastifyInstance,
  options: { rateLimitMax: number; rateLimitWindow: string },
) {
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
  });

  await app.register(rateLimit, {
    max: options.rateLimitMax,
    timeWindow: options.rateLimitWindow,
  });
}
