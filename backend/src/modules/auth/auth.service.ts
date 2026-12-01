import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { normalizeEmail } from "../../shared/email.js";
import { permissionsFor, type Permission } from "../../shared/permissions.js";
import { verifyAgainstDummy, verifyPassword } from "./password.js";
import { generateSessionToken, hashSessionToken } from "./session-token.js";

/** Quem está fazendo a requisição. Vem SEMPRE da sessão no servidor. */
export type AuthContext = {
  sessionId: string;
  userId: string;
  organizationId: string;
  role: string;
  user: { id: string; name: string; email: string; role: string };
  organization: { id: string; name: string; slug: string };
  permissions: readonly Permission[];
};

/** Resposta pública de /login e /me — sem hash de senha nem token. */
export function toSessionResponse(
  auth: Pick<AuthContext, "user" | "organization" | "permissions">,
) {
  return { user: auth.user, organization: auth.organization, permissions: auth.permissions };
}

const invalidCredentials = () =>
  new AppError(401, "INVALID_CREDENTIALS", "E-mail ou senha inválidos.");

/** Só atualiza lastSeenAt se a última marcação tiver mais que isso (evita 1 escrita por requisição). */
const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

export class AuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly sessionTtlHours: number,
  ) {}

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(email) },
      include: { organization: true },
    });

    // Mesma resposta (e mesmo custo de tempo) para: e-mail inexistente, usuário sem senha,
    // usuário arquivado ou senha errada — não revela quais contas existem.
    if (!user || !user.passwordHash || user.archivedAt) {
      await verifyAgainstDummy(password);
      throw invalidCredentials();
    }
    if (!(await verifyPassword(user.passwordHash, password))) throw invalidCredentials();

    const token = generateSessionToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.sessionTtlHours * 3600 * 1000);

    await this.prisma.$transaction([
      // Limpeza oportunista das sessões vencidas deste usuário.
      this.prisma.session.deleteMany({ where: { userId: user.id, expiresAt: { lte: now } } }),
      this.prisma.session.create({
        data: { tokenHash: hashSessionToken(token), userId: user.id, expiresAt },
      }),
      this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } }),
    ]);

    return {
      token,
      expiresAt,
      session: toSessionResponse({
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        organization: {
          id: user.organization.id,
          name: user.organization.name,
          slug: user.organization.slug,
        },
        permissions: permissionsFor(user.role),
      }),
    };
  }

  /** Valida o token do cookie. Retorna null se inválido, vencido ou se o usuário foi arquivado. */
  async authenticate(token: string): Promise<AuthContext | null> {
    if (!token || token.length > 200) return null;
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      include: { user: { include: { organization: true } } },
    });
    if (!session) return null;

    const now = Date.now();
    if (session.expiresAt.getTime() <= now) {
      await this.prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      return null;
    }
    const { user } = session;
    if (user.archivedAt) return null;

    if (now - session.lastSeenAt.getTime() > LAST_SEEN_THROTTLE_MS) {
      await this.prisma.session
        .update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } })
        .catch(() => undefined);
    }

    return {
      sessionId: session.id,
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      organization: {
        id: user.organization.id,
        name: user.organization.name,
        slug: user.organization.slug,
      },
      permissions: permissionsFor(user.role),
    };
  }

  /** Encerra a sessão do token informado. Idempotente. */
  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.prisma.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
  }

  /** Encerra todas as sessões de um usuário (ex.: troca de senha, desligamento). */
  async revokeAllSessions(userId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { userId } });
  }
}
