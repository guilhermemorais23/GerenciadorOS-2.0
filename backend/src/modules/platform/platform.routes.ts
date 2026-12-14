import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import {
  requirePlatformAdmin,
  setSessionCookie,
  type SessionCookieOptions,
} from "../../plugins/auth.js";
import { parse } from "../../shared/validation.js";
import {
  acceptInvitationSchema,
  createOrganizationSchema,
  invitationTokenParamsSchema,
  listErrorsSchema,
  listOrganizationsSchema,
  updateOrganizationSchema,
} from "./platform.schemas.js";
import { PlatformService } from "./platform.service.js";
import type { PlatformAlerts } from "../alerts/platform-alerts.js";
import { PlatformMetricsService } from "./platform-metrics.service.js";
import { searchQuerySchema } from "../search/search.schemas.js";
import { PlatformSearchService } from "./platform-search.service.js";
import { SystemErrorsService } from "./system-errors.service.js";

export type PlatformRoutesOptions = {
  prisma: PrismaClient;
  appUrl: string;
  sessionTtlHours: number;
  cookie: SessionCookieOptions;
  publicRateLimit: { max: number; timeWindow: string };
  alerts?: PlatformAlerts;
};

export async function platformRoutes(app: FastifyInstance, opts: PlatformRoutesOptions) {
  const service = new PlatformService(opts.prisma, opts.appUrl, opts.sessionTtlHours, opts.alerts);
  const platformOnly = async (request: Parameters<typeof requirePlatformAdmin>[0]) =>
    requirePlatformAdmin(request);

  app.get("/organizations", { preHandler: platformOnly }, async (request) => {
    const query = parse(listOrganizationsSchema, request.query);
    return service.list(query);
  });

  app.post("/organizations", { preHandler: platformOnly }, async (request, reply) => {
    const input = parse(createOrganizationSchema, request.body);
    const auth = requirePlatformAdmin(request);
    return reply.status(201).send(await service.create(input, auth.userId));
  });

  app.get<{ Params: { id: string } }>(
    "/organizations/:id",
    { preHandler: platformOnly },
    async (request) => service.detail(request.params.id),
  );

  app.patch<{ Params: { id: string } }>(
    "/organizations/:id",
    { preHandler: platformOnly },
    async (request) => {
      const input = parse(updateOrganizationSchema, request.body);
      return service.update(request.params.id, input);
    },
  );

  // Métricas do negócio para o painel do dono da plataforma.
  const metrics = new PlatformMetricsService(opts.prisma);
  app.get("/metrics", { preHandler: platformOnly }, async () => metrics.summary());

  // Busca da barra do topo: empresas e erros. Mesmo limite por minuto da busca das empresas.
  const platformSearch = new PlatformSearchService(opts.prisma);
  app.get(
    "/search",
    {
      preHandler: platformOnly,
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    },
    async (request) => {
      const { q } = parse(searchQuerySchema, request.query);
      return platformSearch.search(q);
    },
  );

  // Erros inesperados agrupados (painel /plataforma/erros).
  const errors = new SystemErrorsService(opts.prisma);
  app.get("/errors", { preHandler: platformOnly }, async (request) => {
    const query = parse(listErrorsSchema, request.query);
    return errors.list(query);
  });
  app.get<{ Params: { id: string } }>(
    "/errors/:id",
    { preHandler: platformOnly },
    async (request) => errors.detail(request.params.id),
  );
  app.post<{ Params: { id: string } }>(
    "/errors/:id/resolve",
    { preHandler: platformOnly },
    async (request) => errors.resolve(request.params.id),
  );

  app.post<{ Params: { id: string } }>(
    "/organizations/:id/invitations",
    { preHandler: platformOnly },
    async (request) => {
      const auth = requirePlatformAdmin(request);
      return service.createInvitation(request.params.id, auth.userId);
    },
  );
}

export async function invitationRoutes(app: FastifyInstance, opts: PlatformRoutesOptions) {
  const service = new PlatformService(opts.prisma, opts.appUrl, opts.sessionTtlHours, opts.alerts);
  app.get<{ Params: { token: string } }>(
    "/:token",
    { config: { rateLimit: opts.publicRateLimit }, logLevel: "silent" },
    async (request) => {
      const { token } = parse(invitationTokenParamsSchema, request.params);
      return service.inspectInvitation(token);
    },
  );

  app.post<{ Params: { token: string } }>(
    "/:token/accept",
    { config: { rateLimit: opts.publicRateLimit }, logLevel: "silent" },
    async (request, reply) => {
      const { token } = parse(invitationTokenParamsSchema, request.params);
      const input = parse(acceptInvitationSchema, request.body);
      const result = await service.acceptInvitation(token, input.password, input.name);
      setSessionCookie(reply, result.token, result.expiresAt, opts.cookie);
      return result.session;
    },
  );
}
