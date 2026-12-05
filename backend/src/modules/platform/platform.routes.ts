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
  listOrganizationsSchema,
  updateOrganizationSchema,
} from "./platform.schemas.js";
import { PlatformService } from "./platform.service.js";

export type PlatformRoutesOptions = {
  prisma: PrismaClient;
  appUrl: string;
  sessionTtlHours: number;
  cookie: SessionCookieOptions;
  publicRateLimit: { max: number; timeWindow: string };
};

export async function platformRoutes(app: FastifyInstance, opts: PlatformRoutesOptions) {
  const service = new PlatformService(opts.prisma, opts.appUrl, opts.sessionTtlHours);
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
  const service = new PlatformService(opts.prisma, opts.appUrl, opts.sessionTtlHours);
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
