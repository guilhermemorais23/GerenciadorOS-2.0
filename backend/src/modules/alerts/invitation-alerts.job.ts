import type { PrismaClient } from "../../database.js";
import type { PlatformAlerts } from "./platform-alerts.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Convite "pendente": não usado, não revogado e de empresa ativa. Só os do responsável
 * (OWNER): convite de técnico é assunto da própria empresa, não da plataforma.
 */
const pending = {
  role: "OWNER",
  usedAt: null,
  revokedAt: null,
  organization: { status: "ACTIVE" },
} as const;

/**
 * Procura convites que vencem nas próximas 24 h ou que já venceram sem uso e avisa o dono
 * da plataforma por e-mail — uma única vez por convite.
 *
 * Cada convite é "reservado" com um updateMany condicional antes do envio: se duas
 * verificações rodarem juntas, só uma consegue reservar e só um e-mail sai.
 * Retorna quantos avisos foram disparados (útil nos testes).
 */
export async function runInvitationAlerts(
  prisma: PrismaClient,
  alerts: PlatformAlerts,
  now = new Date(),
): Promise<{ expiring: number; expired: number }> {
  const result = { expiring: 0, expired: 0 };

  const expiring = await prisma.invitation.findMany({
    where: {
      ...pending,
      expiringAlertSentAt: null,
      expiresAt: { gt: now, lte: new Date(now.getTime() + DAY_MS) },
    },
    include: { organization: { select: { id: true, name: true } } },
  });
  for (const invitation of expiring) {
    const claimed = await prisma.invitation.updateMany({
      where: { id: invitation.id, expiringAlertSentAt: null },
      data: { expiringAlertSentAt: now },
    });
    if (claimed.count !== 1) continue;
    const sent = await alerts.invitationExpiring({
      organizationId: invitation.organization.id,
      organizationName: invitation.organization.name,
      email: invitation.email,
      expiresAt: invitation.expiresAt,
    });
    if (!sent) {
      // Envio falhou: desfaz a reserva para tentar de novo na próxima verificação.
      await prisma.invitation.updateMany({
        where: { id: invitation.id, expiringAlertSentAt: now },
        data: { expiringAlertSentAt: null },
      });
      continue;
    }
    result.expiring++;
  }

  const expired = await prisma.invitation.findMany({
    where: { ...pending, expiredAlertSentAt: null, expiresAt: { lte: now } },
    include: { organization: { select: { id: true, name: true } } },
  });
  for (const invitation of expired) {
    const claimed = await prisma.invitation.updateMany({
      // Quem venceu já não precisa mais do aviso "vence em breve".
      where: { id: invitation.id, expiredAlertSentAt: null },
      data: { expiredAlertSentAt: now, expiringAlertSentAt: invitation.expiringAlertSentAt ?? now },
    });
    if (claimed.count !== 1) continue;
    const sent = await alerts.invitationExpired({
      organizationId: invitation.organization.id,
      organizationName: invitation.organization.name,
      email: invitation.email,
      expiresAt: invitation.expiresAt,
    });
    if (!sent) {
      // Envio falhou: desfaz a reserva (volta ao estado anterior) para tentar de novo.
      await prisma.invitation.updateMany({
        where: { id: invitation.id, expiredAlertSentAt: now },
        data: { expiredAlertSentAt: null, expiringAlertSentAt: invitation.expiringAlertSentAt },
      });
      continue;
    }
    result.expired++;
  }

  return result;
}
