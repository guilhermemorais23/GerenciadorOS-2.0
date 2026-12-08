import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requirePermission } from "../../plugins/auth.js";
import { idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import { actorOf } from "../work-orders/work-order-access.js";
import {
  createReceivableSchema,
  financeListQuerySchema,
  settleSchema,
  updateReceivableSchema,
  workOrderTermsSchema,
} from "./finance.schemas.js";
import { FinanceService } from "./finance.service.js";

/**
 * Prefixo: /api/v1/finance
 * Ver: finance:read (gestão e financeiro; o técnico não tem). Dar baixa, desfazer, lançar
 * avulsa, editar e trocar a condição de pagamento: finance:write. O service confere de novo.
 */
export async function financeRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new FinanceService(opts.prisma);
  const canRead = { preHandler: requirePermission("finance:read") };
  const canWrite = { preHandler: requirePermission("finance:write") };

  app.get("/", canRead, async (request) =>
    service.list(actorOf(request), parse(financeListQuerySchema, request.query)),
  );

  app.post("/receivables", canWrite, async (request, reply) => {
    const created = await service.create(
      actorOf(request),
      parse(createReceivableSchema, request.body),
    );
    return reply.status(201).send(created);
  });

  app.patch("/receivables/:id", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.update(actorOf(request), id, parse(updateReceivableSchema, request.body));
  });

  app.post("/receivables/:id/settle", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.settle(actorOf(request), id, parse(settleSchema, request.body));
  });

  app.post("/receivables/:id/unsettle", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.unsettle(actorOf(request), id);
  });

  app.post("/receivables/:id/cancel", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.cancel(actorOf(request), id);
  });

  // Bloco "Pagamento" da OS: condição e parcelas.
  app.get("/work-orders/:id", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.forWorkOrder(actorOf(request), id);
  });

  app.put("/work-orders/:id/terms", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    const { paymentTerms } = parse(workOrderTermsSchema, request.body);
    return service.setWorkOrderTerms(actorOf(request), id, paymentTerms);
  });
}
