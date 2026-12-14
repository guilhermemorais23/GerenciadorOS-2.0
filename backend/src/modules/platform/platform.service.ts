import { randomBytes } from "node:crypto";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { normalizeEmail } from "../../shared/email.js";
import { permissionsFor } from "../../shared/permissions.js";
import { effectivePermissions } from "../../shared/plans.js";
import { hashPassword } from "../auth/password.js";
import { generateSessionToken, hashSessionToken } from "../auth/session-token.js";
import { toSessionResponse } from "../auth/auth.service.js";
import type { PlatformAlerts } from "../alerts/platform-alerts.js";
import {
  INVITATION_DAYS,
  buildInvitationUrl,
  generateInvitationToken,
  hashInvitationToken,
} from "./invitation-token.js";

const invalidInvitation = () =>
  new AppError(
    400,
    "INVITATION_INVALID",
    "Convite inválido ou expirado. Peça um novo link a quem te convidou.",
  );
const tokenHash = hashInvitationToken;
/** Convite de técnico só vale enquanto a empresa está no plano Equipe. */
const teamPlanOk = (invitation: { role: string; organization: { plan: string } }) =>
  invitation.role !== "TECHNICIAN" || invitation.organization.plan === "TEAM";
const slugBase = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "empresa";

export class PlatformService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly appUrl: string,
    private readonly sessionTtlHours: number,
    private readonly alerts?: PlatformAlerts,
  ) {}

  async list(query: { search?: string; page: number; pageSize: number }) {
    const where = query.search
      ? {
          OR: [
            { name: { contains: query.search } },
            {
              users: {
                some: {
                  role: "OWNER",
                  OR: [
                    { name: { contains: query.search } },
                    { email: { contains: query.search.toLowerCase() } },
                  ],
                },
              },
            },
          ],
        }
      : {};
    const [overallTotal, matchingTotal, organizations, active, suspended] = await Promise.all([
      this.prisma.organization.count(),
      this.prisma.organization.count({ where }),
      this.prisma.organization.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          addons: true,
          users: {
            where: { role: "OWNER" },
            select: { id: true, name: true, email: true, passwordHash: true },
          },
          _count: { select: { users: { where: { archivedAt: null } } } },
        },
      }),
      this.prisma.organization.count({ where: { status: "ACTIVE" } }),
      this.prisma.organization.count({ where: { status: "SUSPENDED" } }),
    ]);
    const pending = await this.prisma.user.count({
      where: {
        role: "OWNER",
        passwordHash: null,
        archivedAt: null,
        organization: { status: "ACTIVE" },
      },
    });
    return {
      items: organizations.map((org) => {
        const owner = org.users[0];
        const invitationPending = org.status === "ACTIVE" && !!owner && owner.passwordHash === null;
        return {
          id: org.id,
          name: org.name,
          plan: org.plan,
          status: org.status,
          addons: org.addons.map((addon) => addon.addon),
          owner: owner ? { id: owner.id, name: owner.name, email: owner.email } : null,
          activeUsers: org._count.users,
          invitationPending,
          displayStatus:
            org.status === "SUSPENDED"
              ? "SUSPENDED"
              : invitationPending
                ? "INVITATION_PENDING"
                : "ACTIVE",
          createdAt: org.createdAt,
        };
      }),
      page: query.page,
      pageSize: query.pageSize,
      total: matchingTotal,
      counters: { total: overallTotal, active, suspended, invitationsPending: pending },
    };
  }

  async detail(id: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id },
      include: {
        addons: true,
        users: {
          where: { role: "OWNER" },
          select: { id: true, name: true, email: true, passwordHash: true },
        },
        _count: { select: { users: { where: { archivedAt: null } } } },
      },
    });
    if (!org) throw new AppError(404, "ORGANIZATION_NOT_FOUND", "Empresa não encontrada.");
    const owner = org.users[0];
    const pending = org.status === "ACTIVE" && !!owner && owner.passwordHash === null;
    return {
      id: org.id,
      name: org.name,
      plan: org.plan,
      status: org.status,
      addons: org.addons.map((addon) => addon.addon),
      owner: owner ? { id: owner.id, name: owner.name, email: owner.email } : null,
      activeUsers: org._count.users,
      invitationPending: pending,
      createdAt: org.createdAt,
    };
  }

  async create(
    input: { name: string; ownerName: string; ownerEmail: string; plan: string; addons: string[] },
    createdById: string,
  ) {
    const email = normalizeEmail(input.ownerEmail);
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new AppError(
        409,
        "EMAIL_ALREADY_USED",
        "Este e-mail já está sendo usado por uma conta.",
      );
    }
    const token = generateInvitationToken();
    const expiresAt = new Date(Date.now() + INVITATION_DAYS * 24 * 60 * 60 * 1000);
    const orgId = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: input.name.trim(),
          slug: `${slugBase(input.name)}-${randomBytes(4).toString("hex")}`,
          plan: input.plan,
          status: "ACTIVE",
        },
      });
      await tx.user.create({
        data: {
          organizationId: organization.id,
          name: input.ownerName.trim(),
          email,
          role: "OWNER",
          passwordHash: null,
        },
      });
      await tx.organizationAddon.createMany({
        data: [...new Set(input.addons)].map((addon) => ({
          organizationId: organization.id,
          addon,
        })),
      });
      await tx.invitation.create({
        data: {
          tokenHash: tokenHash(token),
          email,
          organizationId: organization.id,
          role: "OWNER",
          expiresAt,
          createdById,
        },
      });
      return organization.id;
    });
    return { organization: await this.detail(orgId), invitationUrl: this.invitationUrl(token) };
  }

  async update(
    id: string,
    input: { name?: string; plan?: string; addons?: string[]; status?: string },
  ) {
    const current = await this.prisma.organization.findUnique({
      where: { id },
      include: { _count: { select: { users: { where: { archivedAt: null } } } } },
    });
    if (!current) throw new AppError(404, "ORGANIZATION_NOT_FOUND", "Empresa não encontrada.");
    if (input.plan === "BASIC" && current.plan === "TEAM" && current._count.users > 1) {
      throw new AppError(
        409,
        "PLAN_DOWNGRADE_BLOCKED",
        `Não é possível mudar para Básico: a empresa tem ${current._count.users} usuários ativos.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id },
        data: { name: input.name?.trim(), plan: input.plan, status: input.status },
      });
      if (input.addons) {
        const currentAddons = await tx.organizationAddon.findMany({
          where: { organizationId: id },
        });
        const current = new Set(currentAddons.map((addon) => addon.addon));
        const desired = new Set(input.addons);
        const removed = [...current].filter((addon) => !desired.has(addon));
        const added = [...desired].filter((addon) => !current.has(addon));
        if (removed.length) {
          await tx.organizationAddon.deleteMany({
            where: { organizationId: id, addon: { in: removed } },
          });
        }
        if (added.length) {
          await tx.organizationAddon.createMany({
            data: added.map((addon) => ({ organizationId: id, addon })),
          });
        }
      }
    });
    return this.detail(id);
  }

  async createInvitation(organizationId: string, createdById: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: { users: { where: { role: "OWNER" } } },
    });
    const owner = org?.users[0];
    if (
      !org ||
      org.status !== "ACTIVE" ||
      !owner ||
      owner.passwordHash !== null ||
      owner.archivedAt
    )
      throw invalidInvitation();
    const token = generateInvitationToken();
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.invitation.updateMany({
        // Só os convites do responsável: convites de técnicos seguem valendo.
        where: { organizationId, role: "OWNER", usedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.invitation.create({
        data: {
          tokenHash: tokenHash(token),
          email: owner.email,
          organizationId,
          role: "OWNER",
          expiresAt: new Date(now.getTime() + INVITATION_DAYS * 86400000),
          createdById,
        },
      });
    });
    return { invitationUrl: this.invitationUrl(token) };
  }

  async inspectInvitation(token: string) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: { organization: true },
    });
    if (
      !invitation ||
      invitation.usedAt ||
      invitation.revokedAt ||
      invitation.expiresAt <= new Date() ||
      invitation.organization.status !== "ACTIVE" ||
      !teamPlanOk(invitation)
    )
      throw invalidInvitation();
    // Nome da conta convidada (responsável ou técnico), para a tela dar boas-vindas.
    const account = await this.prisma.user.findFirst({
      where: { organizationId: invitation.organizationId, email: invitation.email },
      select: { name: true },
    });
    return {
      organization: { id: invitation.organization.id, name: invitation.organization.name },
      email: invitation.email,
      ownerName: account?.name ?? "",
      role: invitation.role,
    };
  }

  async acceptInvitation(
    token: string,
    password: string,
    name?: string,
    sessionTtlHours = this.sessionTtlHours,
  ) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: { organization: { include: { addons: true } } },
    });
    if (
      !invitation ||
      invitation.usedAt ||
      invitation.revokedAt ||
      invitation.expiresAt <= new Date() ||
      invitation.organization.status !== "ACTIVE" ||
      !teamPlanOk(invitation)
    )
      throw invalidInvitation();
    const passwordHash = await hashPassword(password);
    const sessionToken = generateSessionToken();
    const acceptedAt = new Date();
    const expiresAt = new Date(acceptedAt.getTime() + sessionTtlHours * 3600000);
    const user = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.invitation.updateMany({
        where: { id: invitation.id, usedAt: null, revokedAt: null, expiresAt: { gt: acceptedAt } },
        data: { usedAt: acceptedAt },
      });
      if (consumed.count !== 1) throw invalidInvitation();
      const updated = await tx.user.updateMany({
        where: {
          organizationId: invitation.organizationId,
          email: invitation.email,
          role: invitation.role,
          passwordHash: null,
          archivedAt: null,
        },
        data: { passwordHash, lastLoginAt: acceptedAt, ...(name ? { name: name.trim() } : {}) },
      });
      if (updated.count !== 1) throw invalidInvitation();
      const account = await tx.user.findFirst({
        where: { organizationId: invitation.organizationId, email: invitation.email },
        include: { organization: { include: { addons: true } } },
      });
      if (!account?.organization || account.organization.status !== "ACTIVE")
        throw invalidInvitation();
      if (invitation.role === "TECHNICIAN") {
        // Convite de técnico: o cadastro precisa existir e estar ativo; o nome vale nos dois lugares.
        const technician = await tx.technician.findFirst({
          where: { userId: account.id, organizationId: invitation.organizationId },
          select: { id: true, name: true, archivedAt: true },
        });
        if (!technician || technician.archivedAt) throw invalidInvitation();
        if (name && name.trim() !== technician.name) {
          await tx.technician.update({ where: { id: technician.id }, data: { name: name.trim() } });
        }
      }
      await tx.session.create({
        data: { tokenHash: hashSessionToken(sessionToken), userId: account.id, expiresAt },
      });
      return account;
    });
    // Avisa o dono da plataforma por e-mail, sem atrasar a resposta para quem aceitou.
    // O aviso é só da ativação da empresa (responsável), não de cada técnico que entra.
    if (invitation.role === "OWNER")
      void this.alerts?.organizationActivated({
        organizationId: user.organization!.id,
        organizationName: user.organization!.name,
        ownerName: user.name,
        ownerEmail: user.email,
        at: acceptedAt,
      });
    const addons = user.organization!.addons.map((addon) => addon.addon);
    return {
      token: sessionToken,
      expiresAt,
      session: toSessionResponse({
        kind: "organization",
        sessionId: "",
        userId: user.id,
        role: user.role,
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        organizationId: user.organization!.id,
        organization: {
          id: user.organization!.id,
          name: user.organization!.name,
          slug: user.organization!.slug,
        },
        setupCompleted: user.organization!.setupCompletedAt !== null,
        plan: user.organization!.plan,
        addons,
        permissions: effectivePermissions(
          permissionsFor(user.role),
          user.organization!.plan,
          addons,
        ),
      }),
    };
  }

  private invitationUrl(token: string) {
    return buildInvitationUrl(this.appUrl, token);
  }
}
