import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { PrismaClient } from "../../database.js";
import { requireOrganizationAuth } from "../../plugins/auth.js";
import { parse } from "../../shared/validation.js";
import { NotificationsService } from "./notifications.service.js";

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
const idParamsSchema = z.object({ id: z.string().min(1).max(64) });

/**
 * Prefixo: /api/v1/notifications
 * Cada usuário só vê e marca os PRÓPRIOS avisos; empresa e usuário vêm sempre da sessão.
 * Sessões da plataforma são recusadas (requireOrganizationAuth).
 */
export async function notificationsRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new NotificationsService(opts.prisma);

  app.get("/", async (request) => {
    const auth = requireOrganizationAuth(request);
    const { limit } = parse(listQuerySchema, request.query);
    return service.list(auth.organizationId, auth.userId, limit);
  });

  app.post("/:id/read", async (request, reply) => {
    const auth = requireOrganizationAuth(request);
    const { id } = parse(idParamsSchema, request.params);
    await service.markRead(auth.organizationId, auth.userId, id);
    return reply.status(204).send();
  });

  app.post("/read-all", async (request) => {
    const auth = requireOrganizationAuth(request);
    return service.markAllRead(auth.organizationId, auth.userId);
  });
}
