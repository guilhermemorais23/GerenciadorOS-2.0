import type { FastifyBaseLogger } from "fastify";
import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { normalizeEmail } from "../../shared/email.js";
import { isUniqueViolation } from "../../shared/registry.js";
import type { Mailer } from "../alerts/mailer.js";
import {
  INVITATION_DAYS,
  buildInvitationUrl,
  generateInvitationToken,
  hashInvitationToken,
} from "../platform/invitation-token.js";
import { technicianInvitationEmail } from "./technician-invitation-email.js";

export type AccessStatus = "NONE" | "PENDING" | "EXPIRED" | "ACTIVE" | "REMOVED";
export type Access = {
  status: AccessStatus;
  email: string | null;
  expiresAt: string | null;
  lastLoginAt: string | null;
};

type Tx = Prisma.TransactionClient;

/**
 * Corta o acesso de um usuário-técnico: arquiva a conta, derruba as sessões e revoga os
 * convites ainda pendentes dele. Roda dentro da transação de quem chama (remover acesso
 * ou arquivar o técnico). O cadastro do técnico e as OS não são tocados.
 */
export async function cutTechnicianAccess(tx: Tx, organizationId: string, userId: string) {
  const user = await tx.user.findFirst({
    where: { id: userId, organizationId },
    select: { email: true, archivedAt: true },
  });
  if (!user) return;
  const now = new Date();
  if (!user.archivedAt) {
    await tx.user.update({ where: { id: userId }, data: { archivedAt: now } });
  }
  await tx.session.deleteMany({ where: { userId } });
  await tx.invitation.updateMany({
    where: {
      organizationId,
      role: "TECHNICIAN",
      email: user.email,
      usedAt: null,
      revokedAt: null,
    },
    data: { revokedAt: now },
  });
}

/**
 * Acesso do técnico ao app (plano Equipe). O dono/administrador convida pelo e-mail; o
 * técnico cria a senha no link e passa a ver só as OS dele. Sempre filtrado pela empresa
 * da sessão.
 */
export class TechnicianAccessService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly appUrl: string,
    private readonly mailer: Mailer,
    private readonly log: FastifyBaseLogger,
  ) {}

  async get(organizationId: string, technicianId: string): Promise<Access> {
    const technician = await this.findTechnician(organizationId, technicianId);
    return this.status(organizationId, technician.userId);
  }

  async invite(
    organizationId: string,
    technicianId: string,
    rawEmail: string,
    createdById: string,
  ) {
    const email = normalizeEmail(rawEmail);
    const technician = await this.findTechnician(organizationId, technicianId);
    if (technician.archivedAt) {
      throw new AppError(409, "TECHNICIAN_ARCHIVED", "Desarquive o técnico antes de convidar.");
    }
    const current = await this.status(organizationId, technician.userId);
    if (current.status === "ACTIVE") {
      throw new AppError(
        409,
        "ACCESS_ALREADY_ACTIVE",
        "Este técnico já tem acesso. Para trocar a senha dele, remova o acesso e convide de novo.",
      );
    }
    // E-mail já usado por OUTRA conta (o próprio usuário do técnico pode manter/trocar o seu).
    const taken = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (taken && taken.id !== technician.userId) throw emailUsed();

    const token = generateInvitationToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + INVITATION_DAYS * 86_400_000);
    let accountId = technician.userId;
    try {
      await this.prisma.$transaction(async (tx) => {
        // Relê dentro da transação: alguém pode ter arquivado o técnico neste instante, e aí
        // o convite ficaria guardado e voltaria a valer ao desarquivar.
        const stillActive = await tx.technician.count({
          where: { id: technician.id, organizationId, archivedAt: null },
        });
        if (stillActive !== 1) throw new AppError(409, "ACCESS_CONFLICT", conflictMessage);
        let userId = technician.userId;
        let oldEmail: string | null = null;
        if (!userId) {
          const user = await tx.user.create({
            data: { organizationId, name: technician.name, email, role: "TECHNICIAN" },
          });
          // Só liga se o técnico ainda não tem conta: protege contra convites simultâneos.
          const linked = await tx.technician.updateMany({
            where: { id: technician.id, organizationId, userId: null },
            data: { userId: user.id },
          });
          if (linked.count !== 1) throw new AppError(409, "ACCESS_CONFLICT", conflictMessage);
          userId = user.id;
        } else {
          const user = await tx.user.findFirst({
            where: { id: userId, organizationId },
            select: { email: true },
          });
          oldEmail = user?.email ?? null;
          // Reaproveita a mesma conta; removida volta limpa (sem senha e desarquivada).
          const reopened = await tx.user.updateMany({
            where: {
              id: userId,
              organizationId,
              // Conta em uso (com senha e não arquivada) nunca é reaberta por aqui.
              OR: [{ passwordHash: null }, { archivedAt: { not: null } }],
            },
            data: { email, passwordHash: null, archivedAt: null },
          });
          if (reopened.count !== 1) throw new AppError(409, "ACCESS_CONFLICT", conflictMessage);
          // Login que terminou junto com a remoção pode ter deixado uma sessão: ela não pode
          // voltar a valer agora que a conta foi reaberta.
          await tx.session.deleteMany({ where: { userId } });
        }
        // Convites anteriores desta conta (também os do e-mail antigo) deixam de valer.
        const emails = oldEmail && oldEmail !== email ? [oldEmail, email] : [email];
        await tx.invitation.updateMany({
          where: {
            organizationId,
            role: "TECHNICIAN",
            email: { in: emails },
            usedAt: null,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        await tx.invitation.create({
          data: {
            tokenHash: hashInvitationToken(token),
            email,
            organizationId,
            role: "TECHNICIAN",
            expiresAt,
            createdById,
          },
        });
        if (!technician.email) {
          await tx.technician.update({ where: { id: technician.id }, data: { email } });
        }
        accountId = userId;
      });
    } catch (err) {
      // Corrida: outro pedido criou o mesmo e-mail/vínculo antes.
      if (isUniqueViolation(err)) throw emailUsed();
      throw err;
    }

    const invitationUrl = buildInvitationUrl(this.appUrl, token);
    const emailSent = await this.sendEmail(
      organizationId,
      email,
      technician.name,
      invitationUrl,
      expiresAt,
    );
    return { access: await this.status(organizationId, accountId), invitationUrl, emailSent };
  }

  async remove(organizationId: string, technicianId: string): Promise<Access> {
    const technician = await this.findTechnician(organizationId, technicianId);
    if (technician.userId) {
      const userId = technician.userId;
      await this.prisma.$transaction((tx) => cutTechnicianAccess(tx, organizationId, userId));
    }
    return this.status(organizationId, technician.userId);
  }

  /** Manda o e-mail sem nunca derrubar o convite; true só se o envio de verdade funcionou. */
  private async sendEmail(
    organizationId: string,
    to: string,
    technicianName: string,
    url: string,
    expiresAt: Date,
  ) {
    if (this.mailer.delivers === false) return false;
    try {
      const organization = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true },
      });
      await this.mailer.send({
        to,
        confidential: true,
        ...technicianInvitationEmail({
          companyName: organization?.name ?? "sua empresa",
          technicianName,
          url,
          expiresAt,
        }),
      });
      return true;
    } catch (err) {
      // Sem o link no log: só o erro.
      this.log.error({ err }, "Falha ao enviar e-mail de convite do técnico");
      return false;
    }
  }

  private async findTechnician(organizationId: string, id: string) {
    const row = await this.prisma.technician.findFirst({
      where: { id, organizationId },
      select: { id: true, name: true, email: true, userId: true, archivedAt: true },
    });
    if (!row) throw new AppError(404, "TECHNICIAN_NOT_FOUND", "Técnico não encontrado.");
    return row;
  }

  /** Situação do acesso a partir da conta e do convite mais recente ainda válido. */
  private async status(organizationId: string, userId: string | null): Promise<Access> {
    const empty = { email: null, expiresAt: null, lastLoginAt: null };
    if (!userId) return { status: "NONE", ...empty };
    const user = await this.prisma.user.findFirst({
      where: { id: userId, organizationId },
      select: { email: true, passwordHash: true, archivedAt: true, lastLoginAt: true },
    });
    if (!user) return { status: "NONE", ...empty };
    if (user.archivedAt) {
      // Quem nunca entrou só teve o convite cancelado: não é "acesso removido".
      return { status: user.lastLoginAt ? "REMOVED" : "NONE", ...empty, email: user.email };
    }
    if (user.passwordHash) {
      return {
        status: "ACTIVE",
        email: user.email,
        expiresAt: null,
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      };
    }
    const valid = await this.prisma.invitation.findFirst({
      where: {
        organizationId,
        role: "TECHNICIAN",
        email: user.email,
        usedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { expiresAt: "desc" },
      select: { expiresAt: true },
    });
    return valid
      ? {
          status: "PENDING",
          email: user.email,
          expiresAt: valid.expiresAt.toISOString(),
          lastLoginAt: null,
        }
      : { status: "EXPIRED", email: user.email, expiresAt: null, lastLoginAt: null };
  }
}

const conflictMessage =
  "O acesso deste técnico mudou agora há pouco. Atualize a tela e tente de novo.";
const emailUsed = () =>
  new AppError(409, "EMAIL_ALREADY_USED", "Este e-mail já está sendo usado por uma conta.");
