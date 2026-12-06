import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requireOrganizationAuth, requirePermission } from "../../plugins/auth.js";
import { hideNotes, idParamsSchema } from "../../shared/registry.js";
import { parse } from "../../shared/validation.js";
import {
  createCustomerSchema,
  listCustomersQuerySchema,
  updateCustomerSchema,
} from "./customers.schemas.js";
import { CustomersService } from "./customers.service.js";

/**
 * Prefixo: /api/v1/customers
 * Consultar exige customers:read (todos os papéis); criar, editar e arquivar exigem
 * customers:write (OWNER/ADMIN/MANAGER). A empresa vem SEMPRE da sessão.
 */
export async function customersRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new CustomersService(opts.prisma);
  const canRead = { preHandler: requirePermission("customers:read") };
  const canWrite = { preHandler: requirePermission("customers:write") };

  // Quem só consulta não recebe as observações internas (ver hideNotes).
  app.get("/", canRead, async (request) => {
    const { organizationId, permissions } = requireOrganizationAuth(request);
    const page = await service.list(organizationId, parse(listCustomersQuerySchema, request.query));
    return permissions.includes("customers:write")
      ? page
      : { ...page, data: page.data.map(hideNotes) };
  });

  app.get("/:id", canRead, async (request) => {
    const { organizationId, permissions } = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    const row = await service.get(organizationId, id);
    return permissions.includes("customers:write") ? row : hideNotes(row);
  });

  app.post("/", canWrite, async (request, reply) => {
    const { organizationId } = requireOrganizationAuth(request);
    const input = parse(createCustomerSchema, request.body);
    return reply.status(201).send(await service.create(organizationId, input));
  });

  app.patch("/:id", canWrite, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    return service.update(organizationId, id, parse(updateCustomerSchema, request.body));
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
