import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";

/**
 * GET /health — usado para saber se a API está no ar e se o banco responde.
 * Não exige autenticação e não expõe detalhes internos.
 */
export async function healthRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  app.get("/health", async (request, reply) => {
    let database: "ok" | "unavailable" = "ok";
    try {
      await opts.prisma.$queryRaw`SELECT 1`;
    } catch (err) {
      database = "unavailable";
      request.log.error({ err }, "Health check: banco indisponível");
    }

    const healthy = database === "ok";
    return reply.status(healthy ? 200 : 503).send({
      status: healthy ? "ok" : "degraded",
      database,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });
}
