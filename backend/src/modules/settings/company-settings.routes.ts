import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { requireOrganizationAuth, requirePermission } from "../../plugins/auth.js";
import { parse } from "../../shared/validation.js";
import { CompanySettingsService, updateCompanySchema } from "./company-settings.service.js";

/**
 * Prefixo: /api/v1/settings/company — Configurações › Empresa e boas-vindas.
 * Só quem tem settings:manage (dono e administrador). A empresa vem SEMPRE da sessão.
 */
export async function companySettingsRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const settings = new CompanySettingsService(opts.prisma);
  const canManage = { onRequest: requirePermission("settings:manage") };

  app.get("/", canManage, async (request) => {
    const auth = requireOrganizationAuth(request);
    return settings.get(auth.organizationId, auth.userId);
  });

  app.patch("/", canManage, async (request) => {
    const auth = requireOrganizationAuth(request);
    return settings.update(
      auth.organizationId,
      auth.userId,
      parse(updateCompanySchema, request.body),
    );
  });
}
