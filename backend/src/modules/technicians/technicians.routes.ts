import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requireOrganizationAuth, requirePermission } from "../../plugins/auth.js";
import { hideNotes, idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import {
  createTechnicianSchema,
  listTechniciansQuerySchema,
  updateTechnicianSchema,
} from "./technicians.schemas.js";
import { TechniciansService } from "./technicians.service.js";

/**
 * Prefixo: /api/v1/technicians
 * Só existe no plano Equipe: technicians:read/write vêm da função TEAM do plano, então no
 * plano Básico requirePermission responde 403 em todas as rotas abaixo.
 */
export async function techniciansRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new TechniciansService(opts.prisma);
  const canRead = { preHandler: requirePermission("technicians:read") };
  const canWrite = { preHandler: requirePermission("technicians:write") };

  // Quem só consulta não recebe as observações internas (ver hideNotes).
  app.get("/", canRead, async (request) => {
    const { organizationId, permissions } = requireOrganizationAuth(request);
    const page = await service.list(
      organizationId,
      parse(listTechniciansQuerySchema, request.query),
    );
    return permissions.includes("technicians:write")
      ? page
      : { ...page, data: page.data.map(hideNotes) };
  });

  // Registrada antes de "/:id" por clareza (o Fastify já prioriza a rota estática).
  app.get("/specialties", canRead, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    return service.specialties(organizationId);
  });

  app.get("/:id", canRead, async (request) => {
    const { organizationId, permissions } = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    const row = await service.get(organizationId, id);
    return permissions.includes("technicians:write") ? row : hideNotes(row);
  });

  app.post("/", canWrite, async (request, reply) => {
    const { organizationId } = requireOrganizationAuth(request);
    const input = parse(createTechnicianSchema, request.body);
    return reply.status(201).send(await service.create(organizationId, input));
  });

  app.patch("/:id", canWrite, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    return service.update(organizationId, id, parse(updateTechnicianSchema, request.body));
  });

  app.post("/:id/archive", canWrite, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    return service.setArchived(organizationId, id, true);
  });

  app.post("/:id/unarchive", canWrite, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    return service.setArchived(organizationId, id, false);
  });
}
