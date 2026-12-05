import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requireOrganizationAuth, requirePermission } from "../../plugins/auth.js";
import { paginationQuerySchema } from "../../shared/pagination.js";
import { parse } from "../../shared/validation.js";
import { UsersService } from "./users.service.js";

/** Prefixo: /api/v1/users */
export async function usersRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new UsersService(opts.prisma);

  app.get("/", { preHandler: requirePermission("users:read") }, async (request) => {
    const { organizationId } = requireOrganizationAuth(request);
    const query = parse(paginationQuerySchema, request.query);
    return service.list(organizationId, query);
  });
}
