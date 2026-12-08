import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requirePermission } from "../../plugins/auth.js";
import { hideNotes, idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import { actorOf } from "../work-orders/work-order-access.js";
import {
  cancelContractSchema,
  createContractSchema,
  generatePreventiveSchema,
  listContractsQuerySchema,
  updateContractSchema,
} from "./contracts.schemas.js";
import { ContractsService } from "./contracts.service.js";

/**
 * Prefixo: /api/v1/contracts
 * Consultar: contracts:read (gestão e plano; o técnico não tem). Criar, editar, cancelar e
 * gerar a preventiva: contracts:write. A empresa vem SEMPRE da sessão.
 */
export async function contractsRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new ContractsService(opts.prisma);
  const canRead = { preHandler: requirePermission("contracts:read") };
  const canWrite = { preHandler: requirePermission("contracts:write") };

  app.get("/", canRead, async (request) =>
    service.list(actorOf(request), parse(listContractsQuerySchema, request.query)),
  );

  // "Preventivas a gerar" e os totais do topo da tela.
  app.get("/preventives", canRead, async (request) => service.preventives(actorOf(request)));

  app.get("/:id", canRead, async (request) => {
    const actor = actorOf(request);
    const { id } = parse(idParamsSchema, request.params);
    const row = await service.get(actor, id);
    // Observações internas só para quem edita.
    return actor.permissions.includes("contracts:write") ? row : hideNotes(row);
  });

  app.post("/", canWrite, async (request, reply) => {
    const input = parse(createContractSchema, request.body);
    return reply.status(201).send(await service.create(actorOf(request), input));
  });

  app.patch("/:id", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.update(actorOf(request), id, parse(updateContractSchema, request.body));
  });

  app.post("/:id/cancel", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    const { reason } = parse(cancelContractSchema, request.body);
    return service.cancel(actorOf(request), id, reason);
  });

  // Gera a OS da preventiva: 201 quando cria, 200 quando a OS do período já existia.
  app.post(
    "/:id/generate",
    { ...canWrite, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const { id } = parse(idParamsSchema, request.params);
      const { period } = parse(generatePreventiveSchema, request.body);
      const result = await service.generate(actorOf(request), id, period);
      return reply.status(result.created ? 201 : 200).send(result);
    },
  );
}
