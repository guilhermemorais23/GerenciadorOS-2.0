// Peças de acesso à OS usadas fora do WorkOrdersService (fotos, assinaturas, PDF):
// quem está agindo, o filtro de escopo e a gravação no histórico.
import type { FastifyRequest } from "fastify";
import type { Prisma } from "../../generated/prisma/client.js";
import { requireOrganizationAuth } from "../../plugins/auth.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import type { Permission } from "../../shared/permissions.js";

/** Quem está agindo. Vem SEMPRE da sessão (nunca do corpo da requisição). */
export type Actor = {
  organizationId: string;
  userId: string;
  userName: string;
  role: string;
  permissions: readonly Permission[];
};

/** Tipos de linha do histórico da OS. */
export type WorkOrderEventType =
  | "CREATED"
  | "STATUS_CHANGED"
  | "ASSIGNED"
  | "RESCHEDULED"
  | "UPDATED"
  | "REOPENED"
  | "REPORT_GENERATED"
  | "REPORT_FAILED"
  | "REPORT_SENT"
  | "REPORT_SEND_FAILED"
  | "QUOTE_APPROVED"
  | "QUOTE_AMENDED"
  | "PAYMENT_UPDATED"
  // Condição de pagamento trocada (Fase H): de -> para.
  | "PAYMENT_TERMS_UPDATED"
  | "SIGNED";

/**
 * Filtro base de toda consulta de OS: a empresa da sessão e, para o técnico, só as OS
 * atribuídas a ele. OS fora do escopo "não existe" (404).
 */
export function workOrderScope(actor: Actor): Prisma.WorkOrderWhereInput {
  return actor.role === "TECHNICIAN"
    ? { organizationId: actor.organizationId, technician: { is: { userId: actor.userId } } }
    : { organizationId: actor.organizationId };
}

export function workOrderNotFound() {
  return new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
}

/** Busca a OS no escopo de quem age (ou 404). */
export async function findScopedWorkOrder<S extends Prisma.WorkOrderSelect>(
  prisma: PrismaClient | Prisma.TransactionClient,
  actor: Actor,
  id: string,
  select: S,
) {
  const row = await prisma.workOrder.findFirst({
    where: { AND: [workOrderScope(actor), { id }] },
    select,
  });
  if (!row) throw workOrderNotFound();
  return row as Prisma.WorkOrderGetPayload<{ select: S }>;
}

/** Registra uma linha no histórico da OS (auditoria; nunca editada). */
export async function recordWorkOrderEvent(
  tx: Prisma.TransactionClient | PrismaClient,
  // userId nulo: o usuário que pediu (ex.: um envio na fila) foi apagado depois.
  actor: { organizationId: string; userId: string | null; userName: string },
  workOrderId: string,
  type: WorkOrderEventType,
  fromValue: string | null,
  toValue: string | null,
  note: string | null = null,
) {
  await tx.workOrderEvent.create({
    data: {
      organizationId: actor.organizationId,
      workOrderId,
      userId: actor.userId,
      userName: actor.userName,
      type,
      fromValue,
      toValue,
      note,
    },
  });
}

/** Monta o "quem está agindo" a partir da sessão do servidor. */
export function actorOf(request: FastifyRequest): Actor {
  const auth = requireOrganizationAuth(request);
  return {
    organizationId: auth.organizationId,
    userId: auth.userId,
    userName: auth.user.name,
    role: auth.role,
    permissions: auth.permissions,
  };
}
