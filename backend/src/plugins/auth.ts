import cookie from "@fastify/cookie";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../errors/app-error.js";
import type { AuthContext, AuthService } from "../modules/auth/auth.service.js";
import type { OrganizationAuthContext } from "../modules/auth/auth.service.js";
import type { Permission } from "../shared/permissions.js";

export const SESSION_COOKIE = "gos_session";

declare module "fastify" {
  interface FastifyRequest {
    /** Sessão autenticada, ou null. Preenchido pelo servidor a partir do cookie. */
    auth: AuthContext | null;
  }
}

export type SessionCookieOptions = { secure: boolean };

/** Cookie de sessão: inacessível ao JavaScript da página (httpOnly) e não enviado por outros sites. */
export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  expiresAt: Date,
  options: SessionCookieOptions,
) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: options.secure,
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, options: SessionCookieOptions) {
  reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: options.secure,
    path: "/",
  });
}

/** Lê o cookie de cada requisição e resolve a sessão em request.auth. */
export async function registerAuth(app: FastifyInstance, authService: AuthService) {
  await app.register(cookie);
  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    request.auth = token ? await authService.authenticate(token) : null;
  });
}

/**
 * Bloqueia requisições que alteram dados vindas de páginas de outros sites (CSRF).
 * Navegadores sempre enviam Origin em POST/PATCH/DELETE; se vier e não estiver na lista
 * de CORS_ORIGINS, recusamos. Clientes sem navegador (curl, testes) não enviam Origin.
 */
export function registerOriginCheck(app: FastifyInstance, allowedOrigins: string[]) {
  const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
  app.addHook("onRequest", async (request) => {
    if (safeMethods.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.includes(origin)) {
      throw new AppError(403, "FORBIDDEN_ORIGIN", "Origem da requisição não autorizada.");
    }
  });
}

/** Retorna a sessão ou lança 401. Use no início de handlers protegidos. */
export function requireAuth(request: FastifyRequest): AuthContext {
  if (!request.auth) {
    throw new AppError(401, "UNAUTHENTICATED", "Sua sessão expirou ou você não está conectado.");
  }
  return request.auth;
}

/** Exige uma sessão vinculada a uma empresa para impedir acesso cruzado da plataforma. */
export function requireOrganizationAuth(request: FastifyRequest): OrganizationAuthContext {
  const auth = requireAuth(request);
  if (auth.kind !== "organization") {
    throw new AppError(403, "FORBIDDEN", "Esta área exige uma sessão de empresa.");
  }
  return auth;
}

/** Guarda exclusiva das rotas administrativas da plataforma. */
export function requirePlatformAdmin(
  request: FastifyRequest,
): Extract<AuthContext, { kind: "platform" }> {
  const auth = requireAuth(request);
  if (auth.kind !== "platform") {
    throw new AppError(403, "FORBIDDEN", "Você não tem permissão para acessar a plataforma.");
  }
  return auth;
}

/** preHandler para rotas: exige login e a permissão informada. */
export function requirePermission(permission: Permission) {
  return async (request: FastifyRequest) => {
    const auth = requireOrganizationAuth(request);
    if (!auth.permissions.includes(permission)) {
      throw new AppError(403, "FORBIDDEN", "Você não tem permissão para esta ação.");
    }
  };
}
