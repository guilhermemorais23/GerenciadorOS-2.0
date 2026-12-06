import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requireOrganizationAuth, requirePermission } from "../../plugins/auth.js";
import { idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import {
  createServiceSchema,
  listServicesQuerySchema,
  updateServiceSchema,
} from "./services.schemas.js";
import { ServicesService } from "./services.service.js";

/**
 * Prefixo: /api/v1/services
 * Consultar exige services:read (todos os papéis); criar, editar e arquivar exigem
 * services:write (OWNER/ADMIN/MANAGER). A empresa vem SEMPRE da sessão.
 */
export async function servicesRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new ServicesService(opts.prisma);
  const canRead = { preHandler: requirePermission("services:read") };
  const canWrite = { preHandler: requirePermission("services:write") };

  app.get("/", canRead, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    return service.list(organizationId, parse(listServicesQuerySchema, request.query));
  });

  // Registrada antes de "/:id" por clareza (o Fastify já prioriza a rota estática).
  app.get("/categories", canRead, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    return service.categories(organizationId);
  });

  app.get("/:id", canRead, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    return service.get(organizationId, id);
  });

  app.post("/", canWrite, async (request, reply) => {
    const { organizationId } = requireOrganizationAuth(request);
    const input = parse(createServiceSchema, request.body);
    return reply.status(201).send(await service.create(organizationId, input));
  });

  app.patch("/:id", canWrite, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    return service.update(organizationId, id, parse(updateServiceSchema, request.body));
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
