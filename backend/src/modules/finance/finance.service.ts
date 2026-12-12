import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { paginate } from "../../shared/pagination.js";
import { searchTerms } from "../../shared/registry.js";
import { formatContractNumber, parseContractNumber } from "../contracts/contract-rules.js";
import { recordWorkOrderEvent, type Actor } from "../work-orders/work-order-access.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";
import type {
  CreateReceivableInput,
  FinanceListQuery,
  SettleInput,
  UpdateReceivableInput,
} from "./finance.schemas.js";
import {
  addDaysToDay,
  describeTerms,
  formatCentsBr,
  monthRange,
  parseStoredTerms,
  RECEIVABLE_LIMITS,
  receivableSituation,
  type PaymentTermsInput,
} from "./receivable-rules.js";
import {
  refreshWorkOrderPaymentStatus,
  replaceWorkOrderTerms,
  todayKey,
} from "./receivable-sync.js";

const rowSelect = {
  id: true,
  source: true,
  kind: true,
  description: true,
  amountCents: true,
  dueDate: true,
  dueAfterCompletionDays: true,
  installment: true,
  installmentCount: true,
  cardInstallments: true,
  competence: true,
  status: true,
  paidAt: true,
  paymentMethod: true,
  paidByName: true,
  notes: true,
  createdAt: true,
  customer: { select: { id: true, name: true } },
  workOrder: { select: { id: true, number: true } },
  contract: { select: { id: true, number: true } },
} as const satisfies Prisma.ReceivableSelect;

type Row = Prisma.ReceivableGetPayload<{ select: typeof rowSelect }>;

/** Linha da API: origem com código (OS-00012 / CT-0003) e a situação calculada. */
export function toReceivableRow(row: Row, today: string) {
  const { workOrder, contract, ...rest } = row;
  return {
    ...rest,
    situation: receivableSituation(row, today),
    origin: workOrder
      ? {
          type: "WORK_ORDER" as const,
          id: workOrder.id,
          code: formatWorkOrderNumber(workOrder.number),
        }
      : contract
        ? {
            type: "CONTRACT" as const,
            id: contract.id,
            code: formatContractNumber(contract.number),
          }
        : { type: "MANUAL" as const, id: null, code: null },
  };
}

function notFound() {
  return new AppError(404, "RECEIVABLE_NOT_FOUND", "Cobrança não encontrada.");
}

function changedByOther() {
  return new AppError(
    409,
    "RECEIVABLE_CHANGED",
    "Esta cobrança foi alterada por outra pessoa. Recarregue a página.",
  );
}

/** Quem dá baixa, cria e edita: permissão finance:write (papel ∩ plano). */
export function canWriteFinance(actor: Actor): boolean {
  return actor.permissions.includes("finance:read") && actor.permissions.includes("finance:write");
}

function ensureWrite(actor: Actor) {
  if (!canWriteFinance(actor)) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Seu perfil não dá baixa nem lança cobranças. Fale com o dono, o administrador ou o financeiro.",
    );
  }
}

const PAYMENT_LABEL: Record<string, string> = {
  PAID: "Pago",
  PARTIAL: "Parcial",
  PENDING: "A receber",
};

/**
 * Financeiro (Fase H): cobranças com parcelas, mensalidades e avulsas. Regras:
 * - TODA consulta filtra pela empresa da sessão (nada de outra empresa aparece nem muda).
 * - Ver: finance:read; dar baixa, desfazer, lançar avulsa, editar e trocar a condição de
 *   pagamento: finance:write. Sempre papel ∩ plano (Básico e Equipe têm o Financeiro);
 *   o técnico não tem nenhuma das duas.
 * - "Vencida" é calculada: aberta, com valor e vencimento antes de hoje (Brasília).
 */
export class FinanceService {
  constructor(private readonly prisma: PrismaClient) {}

  /* ------------------------------------------------------------------ lista */

  async list(actor: Actor, query: FinanceListQuery) {
    const orgId = actor.organizationId;
    const today = todayKey();
    const and: Prisma.ReceivableWhereInput[] = [{ organizationId: orgId }];
    let orderBy: Prisma.ReceivableOrderByWithRelationInput[];
    const range = query.from || query.to ? { gte: query.from, lte: query.to } : null;
    if (query.tab === "paid") {
      and.push({ status: "PAID" });
      if (range) and.push({ paidAt: range });
      orderBy = [{ paidAt: "desc" }, { createdAt: "desc" }];
    } else if (query.tab === "overdue") {
      and.push({ status: "OPEN", amountCents: { gt: 0 }, dueDate: { lt: today } });
      if (range) and.push({ dueDate: range });
      orderBy = [{ dueDate: "asc" }, { createdAt: "asc" }];
    } else {
      // A vencer: em aberto que vence hoje ou depois, as que vencem na conclusão da OS e os
      // créditos ao cliente (valor negativo, sem vencimento).
      and.push({
        status: "OPEN",
        OR: [{ dueDate: null }, { dueDate: { gte: today } }, { amountCents: { lte: 0 } }],
      });
      if (range) and.push({ dueDate: range });
      orderBy = [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }];
    }
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.source) and.push({ source: query.source });
    const { text } = searchTerms(query.search);
    if (text) {
      // "OS-12" acha a OS; "CT-3" acha o contrato; o resto busca cliente e descrição.
      const osMatch = /^os[\s-]*0*(\d{1,9})$/i.exec(text);
      const contractNumber = parseContractNumber(text);
      and.push({
        OR: [
          ...(osMatch ? [{ workOrder: { is: { number: Number(osMatch[1]) } } }] : []),
          ...(contractNumber !== null ? [{ contract: { is: { number: contractNumber } } }] : []),
          { customer: { is: { name: { contains: text } } } },
          { description: { contains: text } },
        ],
      });
    }
    const where = { AND: and };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.receivable.findMany({
        where,
        select: rowSelect,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.receivable.count({ where }),
    ]);
    return {
      ...paginate(
        rows.map((r) => toReceivableRow(r, today)),
        total,
        query,
      ),
      today,
      cards: await this.cards(orgId, today),
      // O que ESTE usuário pode fazer na tela.
      permissions: { canWrite: canWriteFinance(actor) },
    };
  }

  /** Cartões do topo: a receber no mês, vencido, recebido no mês e previsto em 30 dias. */
  private async cards(organizationId: string, today: string) {
    const month = monthRange(today);
    const openPositive = { organizationId, status: "OPEN", amountCents: { gt: 0 } };
    const sum = (where: Prisma.ReceivableWhereInput) =>
      this.prisma.receivable.aggregate({
        where,
        _sum: { amountCents: true },
        _count: { _all: true },
      });
    const [monthOpen, overdue, received, forecast] = await Promise.all([
      sum({ ...openPositive, dueDate: { gte: month.from, lte: month.to } }),
      sum({ ...openPositive, dueDate: { lt: today } }),
      sum({ organizationId, status: "PAID", paidAt: { gte: month.from, lte: month.to } }),
      sum({
        ...openPositive,
        dueDate: { gte: today, lte: addDaysToDay(today, RECEIVABLE_LIMITS.forecastDays) },
      }),
    ]);
    const card = (r: Awaited<ReturnType<typeof sum>>) => ({
      count: r._count._all,
      totalCents: r._sum.amountCents ?? 0,
    });
    return {
      receivableMonth: card(monthOpen),
      overdue: card(overdue),
      receivedMonth: card(received),
      forecast: card(forecast),
    };
  }

  /* ------------------------------------------------------------------ baixa */

  /** Dá baixa numa parcela (só se ainda está em aberto: dois cliques baixam uma vez). */
  async settle(actor: Actor, id: string, input: SettleInput) {
    ensureWrite(actor);
    const orgId = actor.organizationId;
    const current = await this.find(orgId, id);
    if (current.status === "PAID") {
      throw new AppError(409, "RECEIVABLE_ALREADY_PAID", "Esta cobrança já está paga.");
    }
    if (current.status === "CANCELED") {
      throw new AppError(409, "RECEIVABLE_CANCELED", "Cobrança cancelada não recebe baixa.");
    }
    const today = todayKey();
    const paidAt = input.paidAt ?? today;
    if (paidAt > today) {
      throw new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [
        { path: "paidAt", message: "A data do pagamento não pode ser no futuro." },
      ]);
    }
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.receivable.updateMany({
        where: { id, organizationId: orgId, status: "OPEN", updatedAt: current.updatedAt },
        data: {
          status: "PAID",
          paidAt,
          paymentMethod: input.paymentMethod,
          paidById: actor.userId,
          paidByName: actor.userName,
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });
      if (result.count === 0) throw changedByOther();
      if (current.workOrderId) {
        await this.afterWorkOrderPayment(tx, actor, current.workOrderId, current.description, {
          action: "paga",
          note: `${formatCentsBr(current.amountCents)} · ${input.paymentMethod}`,
        });
      }
    });
    return this.row(orgId, id);
  }

  /** Desfaz a baixa (volta para em aberto). */
  async unsettle(actor: Actor, id: string) {
    ensureWrite(actor);
    const orgId = actor.organizationId;
    const current = await this.find(orgId, id);
    if (current.status !== "PAID") {
      throw new AppError(409, "RECEIVABLE_NOT_PAID", "Esta cobrança não está paga.");
    }
    if (current.workOrder?.status === "CANCELED") {
      throw new AppError(
        409,
        "WORK_ORDER_LOCKED",
        "A OS desta cobrança foi cancelada: a baixa não pode ser desfeita.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.receivable.updateMany({
        where: { id, organizationId: orgId, status: "PAID", updatedAt: current.updatedAt },
        data: {
          status: "OPEN",
          paidAt: null,
          paymentMethod: null,
          paidById: null,
          paidByName: null,
        },
      });
      if (result.count === 0) throw changedByOther();
      if (current.workOrderId) {
        // Confere de novo DENTRO da transação: a OS pode ter sido cancelada neste meio-tempo
        // (sobraria uma parcela em aberto numa OS cancelada).
        await this.lockActiveWorkOrder(tx, orgId, current.workOrderId);
        await this.afterWorkOrderPayment(tx, actor, current.workOrderId, current.description, {
          action: "baixa desfeita",
          note: formatCentsBr(current.amountCents),
        });
      }
    });
    return this.row(orgId, id);
  }

  /* ------------------------------------------------------------------ avulsa */

  async create(actor: Actor, input: CreateReceivableInput) {
    ensureWrite(actor);
    const orgId = actor.organizationId;
    const customer = await this.prisma.customer.findFirst({
      where: { id: input.customerId, organizationId: orgId, archivedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [
        { path: "customerId", message: "Cliente não encontrado ou arquivado." },
      ]);
    }
    const created = await this.prisma.receivable.create({
      data: {
        organizationId: orgId,
        source: "MANUAL",
        customerId: customer.id,
        description: input.description,
        amountCents: input.amountCents,
        dueDate: input.dueDate,
        notes: input.notes ?? null,
      },
      select: { id: true },
    });
    return this.row(orgId, created.id);
  }

  /** Edita uma cobrança em aberto (descrição e valor só na avulsa). */
  async update(actor: Actor, id: string, input: UpdateReceivableInput) {
    ensureWrite(actor);
    const orgId = actor.organizationId;
    const current = await this.find(orgId, id);
    if (current.status !== "OPEN") {
      throw new AppError(409, "RECEIVABLE_NOT_OPEN", "Só cobrança em aberto pode ser alterada.");
    }
    if (
      current.source !== "MANUAL" &&
      (input.amountCents !== undefined || input.description !== undefined)
    ) {
      throw new AppError(
        409,
        "RECEIVABLE_LOCKED_AMOUNT",
        "O valor desta cobrança vem da OS ou do contrato. Altere lá.",
      );
    }
    if (current.amountCents < 0 && input.dueDate !== undefined) {
      throw new AppError(409, "RECEIVABLE_LOCKED_AMOUNT", "Crédito ao cliente não tem vencimento.");
    }
    const result = await this.prisma.receivable.updateMany({
      where: { id, organizationId: orgId, status: "OPEN", updatedAt: current.updatedAt },
      data: {
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.amountCents !== undefined ? { amountCents: input.amountCents } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        // Vencimento novo: se voltar a vencer, avisa de novo.
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate, overdueNotifiedAt: null } : {}),
      },
    });
    if (result.count === 0) throw changedByOther();
    return this.row(orgId, id);
  }

  /** Cancela uma cobrança AVULSA em aberto (as da OS seguem a OS; as do contrato, o contrato). */
  async cancel(actor: Actor, id: string) {
    ensureWrite(actor);
    const orgId = actor.organizationId;
    const current = await this.find(orgId, id);
    if (current.source !== "MANUAL") {
      throw new AppError(
        409,
        "RECEIVABLE_NOT_MANUAL",
        "Só a cobrança avulsa é cancelada aqui. As da OS e do contrato seguem a OS e o contrato.",
      );
    }
    const result = await this.prisma.receivable.updateMany({
      where: { id, organizationId: orgId, status: "OPEN" },
      data: { status: "CANCELED", canceledAt: new Date() },
    });
    if (result.count === 0) {
      throw new AppError(409, "RECEIVABLE_NOT_OPEN", "Só cobrança em aberto pode ser cancelada.");
    }
    return this.row(orgId, id);
  }

  /* ------------------------------------------------------------------ OS */

  /** Cobranças e condição de pagamento de uma OS (bloco "Pagamento" da tela da OS). */
  async forWorkOrder(actor: Actor, workOrderId: string) {
    const orgId = actor.organizationId;
    const wo = await this.prisma.workOrder.findFirst({
      where: { id: workOrderId, organizationId: orgId },
      select: { paymentTerms: true, status: true, quoteStatus: true, totalCents: true },
    });
    if (!wo) throw new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
    const today = todayKey();
    const rows = await this.prisma.receivable.findMany({
      where: { organizationId: orgId, workOrderId },
      select: rowSelect,
      orderBy: [{ installment: "asc" }, { createdAt: "asc" }],
    });
    const terms = parseStoredTerms(wo.paymentTerms);
    const canWrite = canWriteFinance(actor);
    const anyPaid = rows.some((r) => r.status === "PAID");
    return {
      terms,
      termsLabel: describeTerms(terms),
      receivables: rows.map((r) => toReceivableRow(r, today)),
      permissions: {
        canWrite,
        // Trocar a condição: OS não cancelada e nenhuma parcela paga.
        canEditTerms: canWrite && wo.status !== "CANCELED" && !anyPaid,
      },
    };
  }

  /** Troca a condição de pagamento da OS (nenhuma parcela paga). */
  async setWorkOrderTerms(actor: Actor, workOrderId: string, terms: PaymentTermsInput) {
    ensureWrite(actor);
    const orgId = actor.organizationId;
    const wo = await this.prisma.workOrder.findFirst({
      where: { id: workOrderId, organizationId: orgId },
      select: { id: true, status: true, quoteStatus: true, paymentTerms: true },
    });
    if (!wo) throw new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
    if (wo.status === "CANCELED") {
      throw new AppError(409, "WORK_ORDER_LOCKED", "OS cancelada não tem cobrança.");
    }
    await this.prisma.$transaction(async (tx) => {
      // Cancelada ou aprovada por outra pessoa entre a leitura e aqui: recusa.
      await this.lockActiveWorkOrder(tx, orgId, wo.id, wo.quoteStatus);
      if (wo.quoteStatus === "DRAFT") {
        // Orçamento em rascunho: só guarda a condição; as parcelas nascem na aprovação.
        await tx.workOrder.update({
          where: { id: wo.id },
          data: { paymentTerms: JSON.stringify({ ...terms, baseDate: todayKey() }) },
        });
      } else {
        await replaceWorkOrderTerms(tx, orgId, wo.id, terms);
      }
      await recordWorkOrderEvent(
        tx,
        actor,
        wo.id,
        "PAYMENT_TERMS_UPDATED",
        describeTerms(parseStoredTerms(wo.paymentTerms)),
        describeTerms(terms),
      );
    });
    return this.forWorkOrder(actor, workOrderId);
  }

  /* ------------------------------------------------------------------ apoio */

  /**
   * Trava a OS na transação, só se ela ainda não foi cancelada (e, quando informado, se o
   * orçamento continua na mesma situação). Se mudou: 409 e nada é gravado.
   */
  private async lockActiveWorkOrder(
    tx: Prisma.TransactionClient,
    organizationId: string,
    id: string,
    quoteStatus?: string,
  ) {
    const result = await tx.workOrder.updateMany({
      where: {
        id,
        organizationId,
        status: { not: "CANCELED" },
        ...(quoteStatus !== undefined ? { quoteStatus } : {}),
      },
      data: { updatedAt: new Date() },
    });
    if (result.count === 0) {
      throw new AppError(
        409,
        "WORK_ORDER_CHANGED",
        "A OS foi alterada por outra pessoa. Recarregue a página.",
      );
    }
  }

  private async find(organizationId: string, id: string) {
    const row = await this.prisma.receivable.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        source: true,
        status: true,
        amountCents: true,
        description: true,
        workOrderId: true,
        updatedAt: true,
        workOrder: { select: { status: true } },
      },
    });
    if (!row) throw notFound();
    return row;
  }

  private async row(organizationId: string, id: string) {
    const row = await this.prisma.receivable.findFirstOrThrow({
      where: { id, organizationId },
      select: rowSelect,
    });
    return toReceivableRow(row, todayKey());
  }

  /** Baixa numa parcela de OS: atualiza a situação da OS e registra no histórico dela. */
  private async afterWorkOrderPayment(
    tx: Prisma.TransactionClient,
    actor: Actor,
    workOrderId: string,
    description: string,
    change: { action: string; note: string },
  ) {
    const before = await tx.workOrder.findFirstOrThrow({
      where: { id: workOrderId, organizationId: actor.organizationId },
      select: { paymentStatus: true },
    });
    await refreshWorkOrderPaymentStatus(tx, actor.organizationId, workOrderId);
    const after = await tx.workOrder.findFirstOrThrow({
      where: { id: workOrderId, organizationId: actor.organizationId },
      select: { paymentStatus: true },
    });
    await recordWorkOrderEvent(
      tx,
      actor,
      workOrderId,
      "PAYMENT_UPDATED",
      PAYMENT_LABEL[before.paymentStatus ?? "PENDING"] ?? null,
      PAYMENT_LABEL[after.paymentStatus ?? "PENDING"] ?? null,
      `${description} ${change.action} · ${change.note}`.slice(0, 500),
    );
  }
}
