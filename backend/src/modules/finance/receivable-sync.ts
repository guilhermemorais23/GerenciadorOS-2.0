// Cobranças da OS no banco (Fase H): criar pela condição de pagamento, recalcular no aditivo,
// cancelar com a OS, datar o "vence na conclusão" e manter a situação de pagamento da OS
// (Pendente, Parcial, Paga) derivada das parcelas. Tudo roda DENTRO da transação de quem
// chama (criar OS, editar itens, mudar status...), então OS e cobranças mudam juntas ou não
// mudam. Toda consulta filtra pela empresa.
import type { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors/app-error.js";
import { localDayKey } from "../../shared/day.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";
import {
  addDaysToDay,
  DEFAULT_TERMS,
  parseStoredTerms,
  planInstallments,
  rebalance,
  derivePaymentStatus,
  termsIssue,
  type PaymentTermsInput,
  type StoredPaymentTerms,
} from "./receivable-rules.js";

type Tx = Prisma.TransactionClient;

/** Hoje no fuso de Brasília ("AAAA-MM-DD"). */
export function todayKey(now = new Date()): string {
  return localDayKey(now);
}

/** Erro de validação no campo da condição de pagamento (400, como o parse do Zod). */
export function termsInvalid(message: string) {
  return new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [
    { path: "paymentTerms", message },
  ]);
}

/** Confere a condição contra o total antes de abrir a transação (erro claro na tela). */
export function assertTermsFit(terms: PaymentTermsInput | undefined, totalCents: number) {
  const issue = terms ? termsIssue(terms, totalCents) : null;
  if (issue) throw termsInvalid(issue);
}

const workOrderForBilling = {
  id: true,
  number: true,
  customerId: true,
  totalCents: true,
  status: true,
  completedAt: true,
  quoteStatus: true,
  paymentTerms: true,
} as const satisfies Prisma.WorkOrderSelect;

type BillingWorkOrder = Prisma.WorkOrderGetPayload<{ select: typeof workOrderForBilling }>;

async function loadWorkOrder(tx: Tx, organizationId: string, workOrderId: string) {
  return tx.workOrder.findFirstOrThrow({
    where: { id: workOrderId, organizationId },
    select: workOrderForBilling,
  });
}

/** Dia da conclusão (Brasília) se a OS está concluída. */
function completedDayOf(wo: { status: string; completedAt: Date | null }): string | null {
  return wo.status === "COMPLETED" && wo.completedAt ? localDayKey(wo.completedAt) : null;
}

/** Cria as parcelas do plano (sem conferir as que já existem). */
async function createPlanned(
  tx: Tx,
  organizationId: string,
  wo: BillingWorkOrder,
  terms: StoredPaymentTerms,
) {
  const code = formatWorkOrderNumber(wo.number);
  const planned = planInstallments(terms, wo.totalCents, completedDayOf(wo));
  for (const p of planned) {
    await tx.receivable.create({
      data: {
        organizationId,
        source: "WORK_ORDER",
        workOrderId: wo.id,
        customerId: wo.customerId,
        description: `${code} · ${p.label}`,
        kind: "INSTALLMENT",
        amountCents: p.amountCents,
        dueDate: p.dueDate,
        dueAfterCompletionDays: p.dueAfterCompletionDays,
        installment: p.installment,
        installmentCount: p.installmentCount,
        cardInstallments: p.cardInstallments,
      },
    });
  }
}

/**
 * OS aprovada (Nova OS direta, aprovação do orçamento, "Virar OS"): grava a condição e cria
 * as parcelas. Sem condição: à vista. Total zero: grava a condição e não cria nada.
 */
export async function createWorkOrderReceivables(
  tx: Tx,
  organizationId: string,
  workOrderId: string,
  input: PaymentTermsInput | undefined,
) {
  const wo = await loadWorkOrder(tx, organizationId, workOrderId);
  const terms: StoredPaymentTerms = { ...(input ?? DEFAULT_TERMS), baseDate: todayKey() };
  const issue = termsIssue(terms, wo.totalCents);
  if (issue) throw termsInvalid(issue);
  await tx.workOrder.update({
    where: { id: wo.id },
    data: { paymentTerms: JSON.stringify(terms) },
  });
  await createPlanned(tx, organizationId, wo, terms);
  await refreshWorkOrderPaymentStatus(tx, organizationId, wo.id);
}

/**
 * Troca a condição de uma OS sem nenhuma parcela paga: apaga as abertas e cria as novas.
 * Com parcela paga: 409 (desfaça a baixa antes).
 */
export async function replaceWorkOrderTerms(
  tx: Tx,
  organizationId: string,
  workOrderId: string,
  input: PaymentTermsInput,
) {
  const paid = await tx.receivable.count({
    where: { organizationId, workOrderId, status: "PAID" },
  });
  if (paid > 0) {
    throw new AppError(
      409,
      "RECEIVABLE_ALREADY_PAID",
      "Esta OS já tem parcela paga. Desfaça a baixa antes de trocar a condição de pagamento.",
    );
  }
  await tx.receivable.deleteMany({ where: { organizationId, workOrderId, status: "OPEN" } });
  await createWorkOrderReceivables(tx, organizationId, workOrderId, input);
}

/**
 * O total da OS mudou (aditivo) ou a OS saiu do rascunho: leva as cobranças ao novo total.
 * - nenhuma cobrança ativa -> cria pela condição gravada (ou à vista);
 * - nada pago -> recalcula as abertas pela mesma condição (mesmas datas);
 * - algo pago -> ajuste ou crédito (ver rebalance em receivable-rules.ts).
 */
export async function syncWorkOrderReceivables(
  tx: Tx,
  organizationId: string,
  workOrderId: string,
) {
  const wo = await loadWorkOrder(tx, organizationId, workOrderId);
  if (wo.status === "CANCELED" || wo.quoteStatus === "DRAFT") return;
  const active = await tx.receivable.findMany({
    where: { organizationId, workOrderId, status: { not: "CANCELED" } },
    select: { id: true, kind: true, status: true, amountCents: true, installment: true },
  });
  const stored = parseStoredTerms(wo.paymentTerms) ?? { ...DEFAULT_TERMS, baseDate: todayKey() };
  const anyPaid = active.some((r) => r.status === "PAID");
  if (!anyPaid) {
    // Nada pago: refaz as parcelas. A condição que não serve mais (ex.: entrada em valor
    // maior que o novo total) cai para à vista em vez de travar a edição dos itens.
    await tx.receivable.deleteMany({ where: { organizationId, workOrderId, status: "OPEN" } });
    const terms = termsIssue(stored, wo.totalCents)
      ? { ...DEFAULT_TERMS, baseDate: stored.baseDate }
      : stored;
    if (terms !== stored || !wo.paymentTerms) {
      await tx.workOrder.update({
        where: { id: wo.id },
        data: { paymentTerms: JSON.stringify(terms) },
      });
    }
    await createPlanned(tx, organizationId, wo, terms);
    await refreshWorkOrderPaymentStatus(tx, organizationId, wo.id);
    return;
  }
  const plan = rebalance(active, wo.totalCents);
  for (const u of plan.updates) {
    await tx.receivable.update({ where: { id: u.id }, data: { amountCents: u.amountCents } });
  }
  if (plan.cancels.length > 0) {
    await tx.receivable.updateMany({
      where: { organizationId, id: { in: plan.cancels }, status: "OPEN" },
      data: { status: "CANCELED", canceledAt: new Date() },
    });
  }
  if (plan.create) {
    const completedDay = completedDayOf(wo);
    const isCredit = plan.create.kind === "CREDIT";
    const last = active.reduce((max, r) => Math.max(max, r.installment), 0);
    await tx.receivable.create({
      data: {
        organizationId,
        source: "WORK_ORDER",
        workOrderId: wo.id,
        customerId: wo.customerId,
        description: `${formatWorkOrderNumber(wo.number)} · ${isCredit ? "Crédito ao cliente" : "Ajuste do aditivo"}`,
        kind: plan.create.kind,
        amountCents: plan.create.amountCents,
        // Ajuste: vence na conclusão (OS concluída: hoje). Crédito: sem vencimento.
        dueDate: isCredit ? null : completedDay ? todayKey() : null,
        dueAfterCompletionDays: isCredit ? null : 0,
        installment: last + 1,
        installmentCount: last + 1,
      },
    });
  }
  await refreshWorkOrderPaymentStatus(tx, organizationId, wo.id);
}

/** OS cancelada: as parcelas em aberto são canceladas (as pagas ficam como estão). */
export async function cancelWorkOrderReceivables(
  tx: Tx,
  organizationId: string,
  workOrderId: string,
) {
  await tx.receivable.updateMany({
    where: { organizationId, workOrderId, status: "OPEN" },
    data: { status: "CANCELED", canceledAt: new Date() },
  });
  await refreshWorkOrderPaymentStatus(tx, organizationId, workOrderId);
}

/** OS concluída: o "vence na conclusão (+ N dias)" vira data. */
export async function dateWorkOrderReceivablesOnCompletion(
  tx: Tx,
  organizationId: string,
  workOrderId: string,
  completedAt: Date,
) {
  const day = localDayKey(completedAt);
  const pending = await tx.receivable.findMany({
    where: { organizationId, workOrderId, status: "OPEN", dueDate: null, amountCents: { gt: 0 } },
    select: { id: true, dueAfterCompletionDays: true },
  });
  for (const row of pending) {
    await tx.receivable.update({
      where: { id: row.id },
      data: { dueDate: addDaysToDay(day, row.dueAfterCompletionDays ?? 0) },
    });
  }
}

/**
 * Recalcula a situação de pagamento da OS a partir das parcelas: Pendente, Parcial ou Paga.
 * paidAt da OS = quando ficou toda paga (nulo nas outras situações).
 */
export async function refreshWorkOrderPaymentStatus(
  tx: Tx,
  organizationId: string,
  workOrderId: string,
) {
  const rows = await tx.receivable.findMany({
    where: { organizationId, workOrderId },
    select: { status: true, amountCents: true, paymentMethod: true, paidAt: true },
    orderBy: [{ paidAt: "desc" }],
  });
  const status = derivePaymentStatus(rows);
  const current = await tx.workOrder.findFirstOrThrow({
    where: { id: workOrderId, organizationId },
    select: { paymentStatus: true, paymentMethod: true, paidAt: true },
  });
  const lastPaid = rows.find((r) => r.status === "PAID" && r.paymentMethod);
  const data: Prisma.WorkOrderUpdateInput = {};
  if (current.paymentStatus !== status) data.paymentStatus = status;
  if (status === "PAID" && !current.paidAt) data.paidAt = new Date();
  if (status !== "PAID" && current.paidAt) data.paidAt = null;
  // A forma de pagamento do PDF: a da última baixa, se a OS ainda não tem uma.
  if (!current.paymentMethod && lastPaid?.paymentMethod) {
    data.paymentMethod = lastPaid.paymentMethod;
  }
  if (Object.keys(data).length > 0) {
    await tx.workOrder.update({ where: { id: workOrderId }, data });
  }
}

/**
 * Situação do pagamento marcada pela tela da OS (relatório de conclusão, compatível com a
 * Fase F): "Pago" dá baixa hoje em todas as parcelas em aberto; "A receber" desfaz todas as
 * baixas. Devolve true se alguma parcela mudou. Por parcela, a baixa é no Financeiro.
 */
export async function setWorkOrderPaidFlag(
  tx: Tx,
  actor: { organizationId: string; userId: string; userName: string },
  workOrderId: string,
  paid: boolean,
  paymentMethod: string | null,
): Promise<boolean> {
  const where = { organizationId: actor.organizationId, workOrderId };
  const result = paid
    ? await tx.receivable.updateMany({
        where: { ...where, status: "OPEN", amountCents: { gt: 0 } },
        data: {
          status: "PAID",
          paidAt: todayKey(),
          paymentMethod,
          paidById: actor.userId,
          paidByName: actor.userName,
        },
      })
    : await tx.receivable.updateMany({
        where: { ...where, status: "PAID" },
        data: {
          status: "OPEN",
          paidAt: null,
          paymentMethod: null,
          paidById: null,
          paidByName: null,
        },
      });
  if (result.count > 0) await refreshWorkOrderPaymentStatus(tx, actor.organizationId, workOrderId);
  return result.count > 0;
}
