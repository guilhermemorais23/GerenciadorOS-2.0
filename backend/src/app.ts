import Fastify, { type FastifyInstance } from "fastify";
import type { AppConfig } from "./config/env.js";
import type { PrismaClient } from "./database.js";
import { registerErrorHandler } from "./errors/error-handler.js";
import { healthRoutes } from "./modules/health/health.routes.js";
import { registerCors } from "./plugins/cors.js";
import { registerSecurity } from "./plugins/security.js";

export type BuildAppOptions = {
  config: AppConfig;
  prisma: PrismaClient;
};

/**
 * Monta a aplicação sem abrir porta — server.ts chama listen(), e os testes usam
 * app.inject() direto, sem rede.
 */
export async function buildApp({ config, prisma }: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Nunca registrar credenciais ou dados sensíveis nos logs.
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "*.password",
          "*.passwordHash",
          "*.token",
        ],
        censor: "[oculto]",
      },
    },
    // Sem proxy reverso nesta fase; revisar trustProxy ao publicar atrás de um.
    trustProxy: false,
    bodyLimit: 1_048_576, // 1 MB — uploads terão estratégia própria.
  });

  registerErrorHandler(app);
  await registerSecurity(app, {
    rateLimitMax: config.RATE_LIMIT_MAX,
    rateLimitWindow: config.RATE_LIMIT_WINDOW,
  });
  await registerCors(app, config.CORS_ORIGINS);

  await app.register(healthRoutes, { prisma });

  // Rotas de negócio entram aqui, sob o prefixo versionado, a partir da Fase B:
  // await app.register(customersRoutes, { prefix: "/api/v1/customers", prisma });

  return app;
}
