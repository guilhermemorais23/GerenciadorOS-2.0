import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { normalizeEmail } from "../../shared/email.js";
import { permissionsFor, type Permission } from "../../shared/permissions.js";
import { effectivePermissions } from "../../shared/plans.js";
import { verifyAgainstDummy, verifyPassword } from "./password.js";
import { generateSessionToken, hashSessionToken } from "./session-token.js";

/** Quem está fazendo a requisição. Vem SEMPRE da sessão no servidor. */
type AuthContextBase = {
  sessionId: string;
  userId: string;
  role: string;
  user: { id: string; name: string; email: string; role: string };
  permissions: readonly Permission[];
};

export type OrganizationAuthContext = AuthContextBase & {
  kind: "organization";
  organizationId: string;
  organization: { id: string; name: string; slug: string };
  // Já passou pelas boas-vindas (Organization.setupCompletedAt preenchida)?
  setupCompleted: boolean;
  plan: string;
  addons: readonly string[];
};

export type PlatformAuthContext = AuthContextBase & { kind: "platform" };
export type AuthContext = OrganizationAuthContext | PlatformAuthContext;

/** Resposta pública de /login e /me — sem hash de senha nem token. */
export function toSessionResponse(auth: AuthContext) {
  return auth.kind === "platform"
    ? { kind: auth.kind, user: auth.user, permissions: auth.permissions }
    : {
        kind: auth.kind,
        user: auth.user,
        // needsSetup: empresa ainda sem boas-vindas E a pessoa pode editar os dados dela.
        organization: {
          ...auth.organization,
          needsSetup: !auth.setupCompleted && auth.permissions.includes("settings:manage"),
        },
        plan: auth.plan,
        addons: auth.addons,
        permissions: auth.permissions,
      };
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
      include: { organization: { include: { addons: true } } },
    });

    // Mesma resposta (e mesmo custo de tempo) para: e-mail inexistente, usuário sem senha,
    // usuário arquivado ou senha errada — não revela quais contas existem.
    if (!user || !user.passwordHash || user.archivedAt) {
      await verifyAgainstDummy(password);
      throw invalidCredentials();
    }
    if (!(await verifyPassword(user.passwordHash, password))) throw invalidCredentials();

    if (user.role === "PLATFORM_ADMIN" ? user.organizationId !== null : !user.organization) {
      throw invalidCredentials();
    }
    if (user.organization?.status === "SUSPENDED") {
      throw new AppError(
        403,
        "ORGANIZATION_SUSPENDED",
        "O acesso desta empresa está suspenso. Fale com o suporte.",
      );
    }
    const loginAddons = (user.organization?.addons ?? []).map((addon) => addon.addon);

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

    const sessionContext: AuthContext =
      user.role === "PLATFORM_ADMIN"
        ? {
            kind: "platform",
            sessionId: "",
            userId: user.id,
            role: user.role,
            user: { id: user.id, name: user.name, email: user.email, role: user.role },
            permissions: [],
          }
        : {
            kind: "organization",
            sessionId: "",
            userId: user.id,
            organizationId: user.organization!.id,
            role: user.role,
            user: { id: user.id, name: user.name, email: user.email, role: user.role },
            organization: {
              id: user.organization!.id,
              name: user.organization!.name,
              slug: user.organization!.slug,
            },
            setupCompleted: user.organization!.setupCompletedAt !== null,
            plan: user.organization!.plan,
            addons: loginAddons,
            permissions: effectivePermissions(
              permissionsFor(user.role),
              user.organization!.plan,
              loginAddons,
            ),
          };

    return {
      token,
      expiresAt,
      session: toSessionResponse(sessionContext),
    };
  }

  /** Valida o token do cookie. Retorna null se inválido, vencido ou se o usuário foi arquivado. */
  async authenticate(token: string): Promise<AuthContext | null> {
    if (!token || token.length > 200) return null;
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      include: { user: { include: { organization: { include: { addons: true } } } } },
    });
    if (!session) return null;

    const now = Date.now();
    if (session.expiresAt.getTime() <= now) {
      await this.prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      return null;
    }
    const { user } = session;
    if (user.archivedAt) return null;
    if (user.role === "PLATFORM_ADMIN" ? user.organizationId !== null : !user.organization)
      return null;
    if (user.organization?.status === "SUSPENDED") return null;

    if (now - session.lastSeenAt.getTime() > LAST_SEEN_THROTTLE_MS) {
      await this.prisma.session
        .update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } })
        .catch(() => undefined);
    }

    if (user.role === "PLATFORM_ADMIN") {
      return {
        kind: "platform",
        sessionId: session.id,
        userId: user.id,
        role: user.role,
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        permissions: [],
      };
    }
    const addons = (user.organization?.addons ?? []).map((addon) => addon.addon);
    return {
      kind: "organization",
      sessionId: session.id,
      userId: user.id,
      organizationId: user.organization!.id,
      role: user.role,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      organization: {
        id: user.organization!.id,
        name: user.organization!.name,
        slug: user.organization!.slug,
      },
      setupCompleted: user.organization!.setupCompletedAt !== null,
      plan: user.organization!.plan,
      addons,
      permissions: effectivePermissions(permissionsFor(user.role), user.organization!.plan, addons),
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
