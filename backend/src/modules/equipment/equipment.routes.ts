import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requirePermission } from "../../plugins/auth.js";
import { hideNotes, idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import { actorOf } from "../work-orders/work-order-access.js";
import {
  createEquipmentSchema,
  listEquipmentQuerySchema,
  updateEquipmentSchema,
} from "./equipment.schemas.js";
import { EquipmentService } from "./equipment.service.js";

/**
 * Prefixo: /api/v1/equipment
 * Consultar exige equipment:read (gestão; técnico só os das OS dele); criar, editar e
 * arquivar exigem equipment:write. A empresa vem SEMPRE da sessão.
 */
export async function equipmentRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new EquipmentService(opts.prisma);
  const canRead = { preHandler: requirePermission("equipment:read") };
  const canWrite = { preHandler: requirePermission("equipment:write") };

  // Quem só consulta não recebe as observações internas (ver hideNotes).
  app.get("/", canRead, async (request) => {
    const actor = actorOf(request);
    const page = await service.list(actor, parse(listEquipmentQuerySchema, request.query));
    return actor.permissions.includes("equipment:write")
      ? page
      : { ...page, data: page.data.map(hideNotes) };
  });

  app.get("/:id", canRead, async (request) => {
    const actor = actorOf(request);
    const { id } = parse(idParamsSchema, request.params);
    const row = await service.get(actor, id);
    return actor.permissions.includes("equipment:write") ? row : hideNotes(row);
  });

  app.post("/", canWrite, async (request, reply) => {
    const actor = actorOf(request);
    const input = parse(createEquipmentSchema, request.body);
    return reply.status(201).send(await service.create(actor, input));
  });

  app.patch("/:id", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.update(actorOf(request), id, parse(updateEquipmentSchema, request.body));
  });

  app.post("/:id/archive", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.setArchived(actorOf(request), id, true);
  });

  app.post("/:id/unarchive", canWrite, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return service.setArchived(actorOf(request), id, false);
  });
}
