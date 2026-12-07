import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { paginate } from "../../shared/pagination.js";
import { searchTerms } from "../../shared/registry.js";
import { formatQuoteNumber } from "../quotes/quote-rules.js";
import { recordWorkOrderEvent, type Actor } from "../work-orders/work-order-access.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";
import { MANAGEMENT_ROLES } from "../work-orders/work-order-rules.js";
import type { FinanceListQuery, PaymentInput } from "./finance.schemas.js";

/**
 * Valores a receber: OS com o orçamento aprovado (ou antiga, sem orçamento), não cancelada,
 * com valor e ainda não paga. O orçamento aprovado sempre vira OS, então contar as OS não
 * conta nada duas vezes; rascunho e recusado ainda não são dinheiro a receber.
 */
function receivableWhere(organizationId: string): Prisma.WorkOrderWhereInput {
  return {
    organizationId,
    status: { not: "CANCELED" },
    quoteStatus: { in: ["APPROVED", "NONE"] },
    totalCents: { gt: 0 },
    // "não pago": sem situação ou pendente (NULL não entra num "diferente de" no SQL).
    OR: [{ paymentStatus: null }, { paymentStatus: { not: "PAID" } }],
  };
}

/** Valores recebidos: OS marcadas como pagas (sem as canceladas). */
function receivedWhere(organizationId: string): Prisma.WorkOrderWhereInput {
  return { organizationId, status: { not: "CANCELED" }, paymentStatus: "PAID" };
}

const rowSelect = {
  id: true,
  number: true,
  title: true,
  status: true,
  totalCents: true,
  paymentStatus: true,
  paymentMethod: true,
  paidAt: true,
  completedAt: true,
  createdAt: true,
  customer: { select: { id: true, name: true } },
  quote: { select: { id: true, number: true } },
} as const satisfies Prisma.WorkOrderSelect;

const PAYMENT_LABEL: Record<string, string> = { PAID: "Pago", PENDING: "A receber" };

/**
 * Financeiro (Fase F): a receber e recebidos, a partir das OS. Regras:
 * - TODA consulta filtra pela empresa da sessão (nada de outra empresa aparece nem é marcado).
 * - Ver: permissão finance:read (gestão e financeiro; o técnico não tem). O plano entra nas
 *   permissões efetivas (papel ∩ plano).
 * - Marcar como pago: gestão (dono, administrador, gestor) ou quem tem finance:write.
 */
export class FinanceService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(actor: Actor, query: FinanceListQuery) {
    const orgId = actor.organizationId;
    const base = query.view === "received" ? receivedWhere(orgId) : receivableWhere(orgId);
    const and: Prisma.WorkOrderWhereInput[] = [base];
    const { text } = searchTerms(query.search);
    if (text) {
      // "OS-12", "ORC-3" ou só o número acham a OS ou o orçamento; o resto busca o cliente.
      const osMatch = /^(?:os[\s-]*)?0*(\d{1,9})$/i.exec(text);
      const quoteMatch = /^orc[\s-]*0*(\d{1,9})$/i.exec(text);
      and.push({
        OR: [
          ...(quoteMatch
            ? [{ quote: { is: { number: Number(quoteMatch[1]) } } }]
            : osMatch
              ? [{ number: Number(osMatch[1]) }]
              : []),
          { customer: { is: { name: { contains: text } } } },
          { title: { contains: text } },
        ],
      });
    }
    const where = { AND: and };
    const orderBy: Prisma.WorkOrderOrderByWithRelationInput[] =
      query.view === "received" ? [{ paidAt: "desc" }, { number: "desc" }] : [{ number: "desc" }];
    const [rows, total, receivable, received] = await this.prisma.$transaction([
      this.prisma.workOrder.findMany({
        where,
        select: rowSelect,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.workOrder.count({ where }),
      // Totais das duas abas (sem a busca): o resumo do topo da tela.
      this.prisma.workOrder.aggregate({
        where: receivableWhere(orgId),
        _sum: { totalCents: true },
        _count: { _all: true },
      }),
      this.prisma.workOrder.aggregate({
        where: receivedWhere(orgId),
        _sum: { totalCents: true },
        _count: { _all: true },
      }),
    ]);
    return {
      ...paginate(rows.map(toRow), total, query),
      totals: {
        receivable: { count: receivable._count._all, totalCents: receivable._sum.totalCents ?? 0 },
        received: { count: received._count._all, totalCents: received._sum.totalCents ?? 0 },
      },
      // O que ESTE usuário pode fazer na tela.
      permissions: { canMarkPaid: canMarkPaid(actor) },
    };
  }

  /** Marca a OS como paga (ou desfaz). Grava a data e registra no histórico da OS. */
  async setPayment(actor: Actor, workOrderId: string, input: PaymentInput) {
    if (!canMarkPaid(actor)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Só o dono, o administrador, o gestor ou o financeiro marcam pagamentos.",
      );
    }
    const orgId = actor.organizationId;
    const current = await this.prisma.workOrder.findFirst({
      where: { id: workOrderId, organizationId: orgId },
      select: {
        id: true,
        status: true,
        quoteStatus: true,
        paymentStatus: true,
        paymentMethod: true,
      },
    });
    if (!current) {
      throw new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
    }
    if (current.status === "CANCELED") {
      throw new AppError(409, "WORK_ORDER_LOCKED", "OS cancelada não recebe pagamento.");
    }
    if (current.quoteStatus === "DRAFT") {
      throw new AppError(
        409,
        "QUOTE_NOT_APPROVED",
        "O orçamento desta OS ainda está em rascunho. Aprove antes de marcar o pagamento.",
      );
    }
    const nextStatus = input.paid ? "PAID" : "PENDING";
    const nextMethod =
      input.paymentMethod !== undefined ? input.paymentMethod : current.paymentMethod;
    const sameStatus = (current.paymentStatus ?? "PENDING") === nextStatus;
    if (sameStatus && nextMethod === current.paymentMethod) return this.row(orgId, workOrderId);

    await this.prisma.$transaction(async (tx) => {
      // Só grava se a situação ainda é a lida: dois cliques não registram dois pagamentos.
      const result = await tx.workOrder.updateMany({
        // Guarda também a situação da OS: se ela foi cancelada (ou voltou a rascunho) depois
        // da leitura, nada é gravado e a pessoa recebe o aviso para recarregar.
        where: {
          id: workOrderId,
          organizationId: orgId,
          paymentStatus: current.paymentStatus,
          status: { not: "CANCELED" },
          quoteStatus: { not: "DRAFT" },
        },
        data: {
          paymentStatus: nextStatus,
          paymentMethod: nextMethod,
          ...(sameStatus ? {} : { paidAt: input.paid ? new Date() : null }),
        },
      });
      if (result.count === 0) {
        throw new AppError(
          409,
          "WORK_ORDER_CHANGED",
          "O pagamento desta OS foi alterado por outra pessoa. Recarregue a página.",
        );
      }
      await recordWorkOrderEvent(
        tx,
        actor,
        workOrderId,
        "PAYMENT_UPDATED",
        PAYMENT_LABEL[current.paymentStatus ?? "PENDING"] ?? null,
        PAYMENT_LABEL[nextStatus] ?? null,
        nextMethod,
      );
    });
    return this.row(orgId, workOrderId);
  }

  private async row(organizationId: string, id: string) {
    const row = await this.prisma.workOrder.findFirstOrThrow({
      where: { id, organizationId },
      select: rowSelect,
    });
    return toRow(row);
  }
}

/** Gestão (papel) ou quem tem finance:write (papel Financeiro). */
function canMarkPaid(actor: Actor): boolean {
  return (
    actor.permissions.includes("finance:read") &&
    (MANAGEMENT_ROLES.includes(actor.role) || actor.permissions.includes("finance:write"))
  );
}

type Row = Prisma.WorkOrderGetPayload<{ select: typeof rowSelect }>;

function toRow(row: Row) {
  const { quote, ...rest } = row;
  return {
    ...rest,
    code: formatWorkOrderNumber(row.number),
    quote: quote ? { id: quote.id, code: formatQuoteNumber(quote.number) } : null,
  };
}
