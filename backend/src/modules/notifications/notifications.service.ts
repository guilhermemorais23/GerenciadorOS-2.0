import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";

/** Eventos que geram aviso no sino. Novos eventos entram aqui. */
export const NOTIFICATION_TYPES = ["WORK_ORDER_SENT"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Cor do aviso no sino: SUCCESS = verde, ERROR = vermelho. */
export type NotificationLevel = "SUCCESS" | "ERROR";

/** Papéis que acompanham a operação e recebem os avisos de OS da empresa. */
const MANAGER_ROLES = ["OWNER", "ADMIN", "MANAGER"];

/** Campos que saem na API (sem organizationId/userId, que são da própria sessão). */
const publicFields = {
  id: true,
  type: true,
  level: true,
  title: true,
  message: true,
  workOrderId: true,
  readAt: true,
  createdAt: true,
} as const;

/**
 * Cria o aviso "OS enviada para o cliente".
 *
 * Chamar DENTRO da mesma transação que registra o envio da OS, assim o aviso só existe
 * se o envio foi gravado:
 *
 *   await prisma.$transaction(async (tx) => {
 *     // ...grava o envio da OS...
 *     await notifyWorkOrderSent(tx, { organizationId, workOrderId });
 *   });
 *
 * Quem recebe: dono, administradores e gestores ativos da empresa e, se houver, o
 * técnico responsável pela OS (quando ele tem login). Cada pessoa recebe a sua cópia,
 * para que "lido" seja individual.
 */
export async function notifyWorkOrderSent(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; workOrderId: string },
): Promise<number> {
  const workOrder = await tx.workOrder.findFirst({
    // Filtra pela empresa também: nunca gera aviso de OS de outra empresa.
    where: { id: input.workOrderId, organizationId: input.organizationId },
    select: {
      id: true,
      number: true,
      title: true,
      customer: { select: { name: true } },
      technician: { select: { userId: true } },
    },
  });
  if (!workOrder) {
    throw new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
  }

  const recipients = await tx.user.findMany({
    where: {
      organizationId: input.organizationId,
      archivedAt: null,
      OR: [
        { role: { in: MANAGER_ROLES } },
        ...(workOrder.technician?.userId ? [{ id: workOrder.technician.userId }] : []),
      ],
    },
    select: { id: true },
  });
  if (recipients.length === 0) return 0;

  const number = formatWorkOrderNumber(workOrder.number);
  const result = await tx.notification.createMany({
    data: recipients.map((user) => ({
      organizationId: input.organizationId,
      userId: user.id,
      type: "WORK_ORDER_SENT",
      level: "SUCCESS",
      title: `${number} enviada para o cliente`,
      message: `"${workOrder.title}" foi enviada para ${workOrder.customer.name}.`,
      workOrderId: workOrder.id,
    })),
  });
  return result.count;
}

/** Leitura e marcação dos avisos do usuário logado. */
export class NotificationsService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Últimos avisos do usuário (mais novos primeiro) e total de não lidos. */
  async list(organizationId: string, userId: string, limit: number) {
    const where = { organizationId, userId };
    const [items, unread] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        select: publicFields,
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      this.prisma.notification.count({ where: { ...where, readAt: null } }),
    ]);
    return { items, unread };
  }

  /** Marca um aviso como lido. Aviso de outra pessoa responde 404 (não revela que existe). */
  async markRead(organizationId: string, userId: string, id: string) {
    const result = await this.prisma.notification.updateMany({
      where: { id, organizationId, userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (result.count === 0) {
      const exists = await this.prisma.notification.count({
        where: { id, organizationId, userId },
      });
      if (!exists) {
        throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notificação não encontrada.");
      }
    }
  }

  /** Marca todos os avisos não lidos do usuário como lidos. */
  async markAllRead(organizationId: string, userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { organizationId, userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }
}
