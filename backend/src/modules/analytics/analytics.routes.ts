import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requireOrganizationAuth, requirePermission } from "../../plugins/auth.js";
import { parse } from "../../shared/validation.js";
import { analyticsQuerySchema, AnalyticsService } from "./analytics.service.js";

/**
 * Prefixo: /api/v1/analytics (tela Relatórios). Exige reports:read (papel ∩ plano). A
 * empresa vem SEMPRE da sessão. Limite próprio por minuto: cada chamada lê bastante dado.
 */
export async function analyticsRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new AnalyticsService(opts.prisma);
  app.get(
    "/overview",
    {
      preHandler: requirePermission("reports:read"),
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    },
    async (request) => {
      const { organizationId } = requireOrganizationAuth(request);
      return service.overview(organizationId, parse(analyticsQuerySchema, request.query));
    },
  );
}
