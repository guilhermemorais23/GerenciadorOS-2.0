import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requirePermission } from "../../plugins/auth.js";
import { idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import { actorOf } from "../work-orders/work-order-access.js";
import { financeListQuerySchema, paymentSchema } from "./finance.schemas.js";
import { FinanceService } from "./finance.service.js";

/**
 * Prefixo: /api/v1/finance
 * Tudo exige finance:read (gestão e financeiro; o técnico não tem). Marcar pagamento confere
 * no service se é gestão ou tem finance:write.
 */
export async function financeRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new FinanceService(opts.prisma);
  const canRead = { preHandler: requirePermission("finance:read") };

  app.get("/", canRead, async (request) =>
    service.list(actorOf(request), parse(financeListQuerySchema, request.query)),
  );

  app.post("/work-orders/:id/payment", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.setPayment(actorOf(request), id, parse(paymentSchema, request.body));
  });
}
