import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";

/** Eventos que geram aviso no sino. Novos eventos entram aqui. */
export const NOTIFICATION_TYPES = [
  "WORK_ORDER_SENT",
  // Envio do PDF que falhou de vez (depois das tentativas): só para a gestão.
  "WORK_ORDER_SEND_FAILED",
  // Chamado Urgente registrado (Etapa 5): para a gestão.
  "TICKET_URGENT",
  "WORK_ORDER_ASSIGNED",
  "WORK_ORDER_COMPLETED",
  // Cobrança que venceu sem baixa (Fase H): para quem cuida do financeiro.
  "RECEIVABLE_OVERDUE",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Cor do aviso no sino: SUCCESS = verde, ERROR = vermelho, INFO = azul. */
export type NotificationLevel = "SUCCESS" | "ERROR" | "INFO";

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
  ticketId: true,
  receivableId: true,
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

/**
 * Aviso "Chamado urgente" (vermelho) para dono, administradores e gestores ativos, menos
 * quem registrou. Texto curto: código, quem pediu e o começo da descrição.
 * Chamar DENTRO da transação que cria o chamado.
 */
export async function notifyTicketUrgent(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; ticketId: string; actorUserId: string },
): Promise<number> {
  const ticket = await tx.ticket.findFirst({
    where: { id: input.ticketId, organizationId: input.organizationId },
    select: {
      id: true,
      number: true,
      description: true,
      contactName: true,
      customer: { select: { name: true } },
    },
  });
  if (!ticket) throw new AppError(404, "TICKET_NOT_FOUND", "Chamado não encontrado.");
  const recipients = await tx.user.findMany({
    where: {
      organizationId: input.organizationId,
      archivedAt: null,
      role: { in: MANAGER_ROLES },
      id: { not: input.actorUserId },
    },
    select: { id: true },
  });
  if (recipients.length === 0) return 0;
  const who = ticket.customer?.name ?? ticket.contactName ?? "cliente";
  const summary =
    ticket.description.length > 80 ? `${ticket.description.slice(0, 79)}…` : ticket.description;
  const result = await tx.notification.createMany({
    data: recipients.map((user) => ({
      organizationId: input.organizationId,
      userId: user.id,
      type: "TICKET_URGENT",
      level: "ERROR",
      title: `Chamado urgente CH-${String(ticket.number).padStart(4, "0")}`,
      message: `${who}: ${summary}`,
      ticketId: ticket.id,
    })),
  });
  return result.count;
}

/** Canal do envio em português, para o texto do aviso. */
const CHANNEL_LABELS: Record<string, string> = { EMAIL: "E-mail", WHATSAPP: "WhatsApp" };

/**
 * Aviso "Falha ao enviar a OS" (vermelho) para dono, administradores e gestores ativos da
 * empresa. O técnico não recebe: o envio é da gestão.
 *
 * Texto: canal, destino e o motivo CURTO já guardado no envio (shortDeliveryError, sem
 * dado pessoal nem detalhe técnico). O destino (e-mail do cliente) aparece por inteiro: a
 * gestão já o vê no histórico da OS, e um e-mail digitado errado é a causa mais comum da
 * falha — cortado, ninguém veria o erro de digitação.
 *
 * Chamar DENTRO da transação que grava o FAILED (mesmo padrão de notifyWorkOrderSent).
 */
export async function notifyWorkOrderSendFailed(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    workOrderId: string;
    channel: string;
    destination: string;
    reason: string;
  },
): Promise<number> {
  const workOrder = await workOrderForNotice(tx, input);
  const recipients = await tx.user.findMany({
    where: { organizationId: input.organizationId, archivedAt: null, role: { in: MANAGER_ROLES } },
    select: { id: true },
  });
  if (recipients.length === 0) return 0;
  const channel = CHANNEL_LABELS[input.channel] ?? input.channel;
  // Motivo e destino com teto: o aviso é curto (o detalhe fica no histórico da OS).
  const reason = input.reason.slice(0, 120);
  const destination = input.destination.slice(0, 254);
  const result = await tx.notification.createMany({
    data: recipients.map((user) => ({
      organizationId: input.organizationId,
      userId: user.id,
      type: "WORK_ORDER_SEND_FAILED",
      level: "ERROR",
      title: `Falha ao enviar a ${formatWorkOrderNumber(workOrder.number)}`,
      message: `${channel} para ${destination} não saiu (${reason}). Confira o destino e tente de novo.`,
      workOrderId: workOrder.id,
    })),
  });
  return result.count;
}

/** Dados da OS usados nos textos dos avisos (sempre filtrada pela empresa). */
async function workOrderForNotice(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; workOrderId: string },
) {
  const workOrder = await tx.workOrder.findFirst({
    where: { id: input.workOrderId, organizationId: input.organizationId },
    select: {
      id: true,
      number: true,
      title: true,
      customer: { select: { name: true } },
      technician: { select: { userId: true, name: true } },
    },
  });
  if (!workOrder) {
    throw new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
  }
  return workOrder;
}

/**
 * Aviso "OS atribuída a você" para o técnico responsável (se ele tiver login ativo).
 * Quem fez a atribuição não recebe aviso da própria ação.
 * Chamar DENTRO da transação que grava a atribuição (mesmo padrão de notifyWorkOrderSent).
 */
export async function notifyWorkOrderAssigned(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; workOrderId: string; actorUserId: string },
): Promise<number> {
  const workOrder = await workOrderForNotice(tx, input);
  const userId = workOrder.technician?.userId;
  if (!userId || userId === input.actorUserId) return 0;
  const user = await tx.user.findFirst({
    where: { id: userId, organizationId: input.organizationId, archivedAt: null },
    select: { id: true },
  });
  if (!user) return 0;
  await tx.notification.create({
    data: {
      organizationId: input.organizationId,
      userId: user.id,
      type: "WORK_ORDER_ASSIGNED",
      level: "INFO",
      title: `${formatWorkOrderNumber(workOrder.number)} atribuída a você`,
      message: `"${workOrder.title}" para ${workOrder.customer.name}.`,
      workOrderId: workOrder.id,
    },
  });
  return 1;
}

/**
 * Aviso "OS concluída" para dono, administradores e gestores ativos da empresa
 * (menos quem concluiu). Chamar DENTRO da transação que grava a conclusão.
 */
export async function notifyWorkOrderCompleted(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; workOrderId: string; actorUserId: string },
): Promise<number> {
  const workOrder = await workOrderForNotice(tx, input);
  const recipients = await tx.user.findMany({
    where: {
      organizationId: input.organizationId,
      archivedAt: null,
      role: { in: MANAGER_ROLES },
      id: { not: input.actorUserId },
    },
    select: { id: true },
  });
  if (recipients.length === 0) return 0;
  const who = workOrder.technician ? ` por ${workOrder.technician.name}` : "";
  const result = await tx.notification.createMany({
    data: recipients.map((user) => ({
      organizationId: input.organizationId,
      userId: user.id,
      type: "WORK_ORDER_COMPLETED",
      level: "SUCCESS",
      title: `${formatWorkOrderNumber(workOrder.number)} concluída`,
      message: `"${workOrder.title}" (${workOrder.customer.name}) foi concluída${who}.`,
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
