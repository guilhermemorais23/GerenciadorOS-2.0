import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requirePermission } from "../../plugins/auth.js";
import { idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import {
  agendaQuerySchema,
  changeStatusSchema,
  conflictsQuerySchema,
  createWorkOrderSchema,
  listWorkOrdersQuerySchema,
  reopenSchema,
  summaryQuerySchema,
  updateWorkOrderSchema,
} from "./work-orders.schemas.js";
import type { ReportsService } from "../reports/reports.service.js";
import { actorOf } from "./work-order-access.js";
import { WorkOrdersService } from "./work-orders.service.js";

/**
 * Prefixo: /api/v1/work-orders
 * Consultar exige work-orders:read (todos os papéis do plano); criar, editar e mudar
 * status exigem work-orders:write. As regras finas (técnico só nas OS dele, atribuir
 * só com work-orders:assign, transições de status) ficam no WorkOrdersService.
 */
export async function workOrdersRoutes(
  app: FastifyInstance,
  opts: { prisma: PrismaClient; reports: ReportsService },
) {
  // Depois de concluir (já gravado), gera o PDF — falha vira versão "FAILED", nunca erro.
  const service = new WorkOrdersService(opts.prisma, {
    afterCompleted: (actor, id) => opts.reports.generateAfterCompletion(actor, id),
  });
  const canRead = { preHandler: requirePermission("work-orders:read") };
  const canWrite = { preHandler: requirePermission("work-orders:write") };

  app.get("/", canRead, async (request) =>
    service.list(actorOf(request), parse(listWorkOrdersQuerySchema, request.query)),
  );

  // Rotas estáticas antes de "/:id" por clareza (o Fastify já prioriza as estáticas).
  app.get("/summary", canRead, async (request) =>
    service.summary(actorOf(request), parse(summaryQuerySchema, request.query)),
  );

  app.get("/agenda", canRead, async (request) =>
    service.agenda(actorOf(request), parse(agendaQuerySchema, request.query)),
  );

  app.get("/conflicts", canWrite, async (request) =>
    service.conflicts(actorOf(request), parse(conflictsQuerySchema, request.query)),
  );

  app.get("/:id", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.get(actorOf(request), id);
  });

  app.post("/", canWrite, async (request, reply) => {
    const input = parse(createWorkOrderSchema, request.body);
    return reply.status(201).send(await service.create(actorOf(request), input));
  });

  app.patch("/:id", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.update(actorOf(request), id, parse(updateWorkOrderSchema, request.body));
  });

  app.post("/:id/status", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    const { status } = parse(changeStatusSchema, request.body);
    return service.changeStatus(actorOf(request), id, status);
  });

  // Aprovar o orçamento (só a gestão; o papel é conferido no service). Sem corpo.
  app.post("/:id/quote/approve", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.approveQuote(actorOf(request), id);
  });

  // Reabrir OS concluída (só a gestão; o papel é conferido no service).
  app.post("/:id/reopen", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    const { reason } = parse(reopenSchema, request.body);
    return service.reopen(actorOf(request), id, reason);
  });
}
