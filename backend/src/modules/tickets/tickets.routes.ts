import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requirePermission } from "../../plugins/auth.js";
import { idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import { actorOf } from "../work-orders/work-order-access.js";
import {
  cancelTicketSchema,
  convertToWorkOrderSchema,
  createTicketSchema,
  listTicketsQuerySchema,
  ticketStatusSchema,
  updateTicketSchema,
} from "./tickets.schemas.js";
import { TicketsService } from "./tickets.service.js";

/**
 * Prefixo: /api/v1/tickets (Chamados, Etapa 5)
 * Consultar: tickets:read; registrar, editar, mudar situação, cancelar e converter:
 * tickets:write (gestão, nos planos Básico e Equipe). O técnico não tem: 403.
 */
export async function ticketsRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new TicketsService(opts.prisma);
  const canRead = { preHandler: requirePermission("tickets:read") };
  const canWrite = { preHandler: requirePermission("tickets:write") };
  // Conversões: limite próprio por minuto (cada uma cria orçamento/OS).
  const convert = { ...canWrite, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } };

  app.get("/", canRead, async (request) =>
    service.list(actorOf(request), parse(listTicketsQuerySchema, request.query)),
  );

  app.get("/:id", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.get(actorOf(request), id);
  });

  app.post("/", canWrite, async (request, reply) => {
    const input = parse(createTicketSchema, request.body);
    return reply.status(201).send(await service.create(actorOf(request), input));
  });

  app.patch("/:id", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.update(actorOf(request), id, parse(updateTicketSchema, request.body));
  });

  app.post("/:id/status", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    const { status } = parse(ticketStatusSchema, request.body);
    return service.setStatus(actorOf(request), id, status);
  });

  app.post("/:id/cancel", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    const { reason } = parse(cancelTicketSchema, request.body);
    return service.cancel(actorOf(request), id, reason);
  });

  // 201 quando cria; 200 quando o chamado já tinha virado (clique duplo / corrida).
  app.post("/:id/convert/quote", convert, async (request, reply) => {
    const { id } = parse(idParamsSchema, request.params);
    const result = await service.convertToQuote(actorOf(request), id);
    return reply.status(result.created ? 201 : 200).send(result);
  });

  app.post("/:id/convert/work-order", convert, async (request, reply) => {
    const { id } = parse(idParamsSchema, request.params);
    const { serviceId, paymentTerms } = parse(convertToWorkOrderSchema, request.body);
    const result = await service.convertToWorkOrder(actorOf(request), id, serviceId, paymentTerms);
    return reply.status(result.created ? 201 : 200).send(result);
  });
}
