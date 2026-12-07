import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requirePermission } from "../../plugins/auth.js";
import { idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import { actorOf } from "../work-orders/work-order-access.js";
import {
  approveQuoteSchema,
  createQuoteSchema,
  listQuotesQuerySchema,
  rejectQuoteSchema,
  updateQuoteSchema,
} from "./quotes.schemas.js";
import { QuotesService } from "./quotes.service.js";

/**
 * Prefixo: /api/v1/quotes
 * Consultar exige quotes:read (gestão e financeiro); criar, editar, aprovar e recusar exigem
 * quotes:write (só a gestão). O técnico não tem nenhuma das duas. As regras finas (só
 * rascunho muda, aprovar cria a OS uma vez só) ficam no QuotesService.
 */
export async function quotesRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new QuotesService(opts.prisma);
  const canRead = { preHandler: requirePermission("quotes:read") };
  const canWrite = { preHandler: requirePermission("quotes:write") };

  app.get("/", canRead, async (request) =>
    service.list(actorOf(request), parse(listQuotesQuerySchema, request.query)),
  );

  app.get("/:id", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.get(actorOf(request), id);
  });

  app.post("/", canWrite, async (request, reply) => {
    const input = parse(createQuoteSchema, request.body);
    return reply.status(201).send(await service.create(actorOf(request), input));
  });

  app.patch("/:id", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.update(actorOf(request), id, parse(updateQuoteSchema, request.body));
  });

  // Aprovar = criar a OS (técnico e data opcionais).
  app.post("/:id/approve", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.approve(actorOf(request), id, parse(approveQuoteSchema, request.body));
  });

  app.post("/:id/reject", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    const { reason } = parse(rejectQuoteSchema, request.body);
    return service.reject(actorOf(request), id, reason);
  });
}
