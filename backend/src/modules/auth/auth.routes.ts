import type { FastifyInstance } from "fastify";
import {
  clearSessionCookie,
  requireAuth,
  SESSION_COOKIE,
  setSessionCookie,
  type SessionCookieOptions,
} from "../../plugins/auth.js";
import { parse } from "../../shared/validation.js";
import { loginBodySchema } from "./auth.schemas.js";
import { toSessionResponse, type AuthService } from "./auth.service.js";

export type AuthRoutesOptions = {
  authService: AuthService;
  cookie: SessionCookieOptions;
  loginRateLimit: { max: number; timeWindow: string };
};

/** Prefixo: /api/v1/auth */
export async function authRoutes(app: FastifyInstance, opts: AuthRoutesOptions) {
  // POST /login — limite próprio, bem menor que o geral, contra tentativa de senha.
  app.post("/login", { config: { rateLimit: opts.loginRateLimit } }, async (request, reply) => {
    const { email, password } = parse(loginBodySchema, request.body);
    const result = await opts.authService.login(email, password);
    setSessionCookie(reply, result.token, result.expiresAt, opts.cookie);
    return reply.status(200).send(result.session);
  });

  // POST /logout — encerra a sessão atual. Sempre 204 (idempotente).
  app.post("/logout", async (request, reply) => {
    await opts.authService.logout(request.cookies[SESSION_COOKIE]);
    clearSessionCookie(reply, opts.cookie);
    return reply.status(204).send();
  });

  // GET /me — quem está logado, empresa ativa e permissões.
  app.get("/me", async (request) => toSessionResponse(requireAuth(request)));
}
