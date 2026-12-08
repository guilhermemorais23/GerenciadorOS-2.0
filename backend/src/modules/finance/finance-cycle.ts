// Ciclo do Financeiro (Fase H), sem fila nem cron externo: roda ao subir o servidor e depois
// de hora em hora dentro do processo (ver server.ts). Faz duas coisas, as duas idempotentes:
// 1. Mensalidade dos contratos: cria a cobrança de cada mês da vigência que já começou e
//    ainda não tem cobrança. Se o servidor ficou desligado, alcança os meses que faltaram.
//    O banco garante UMA cobrança por contrato + competência (chave única), mesmo com duas
//    execuções ao mesmo tempo.
// 2. Aviso no sino de cobrança vencida: no máximo 1 por cobrança (overdueNotifiedAt gravado
//    na mesma transação que cria os avisos, com "só se ainda está vazio").
import type { PrismaClient } from "../../database.js";
import { localDayKey } from "../../shared/day.js";
import { isUniqueViolation } from "../../shared/registry.js";
import { formatContractNumber } from "../contracts/contract-rules.js";
import {
  competenceDueDate,
  dueCompetences,
  formatCentsBr,
  formatCompetenceBr,
  formatDayBr,
} from "./receivable-rules.js";

/** Papéis que recebem o aviso de cobrança vencida (quem cuida do financeiro). */
export const OVERDUE_NOTICE_ROLES = ["OWNER", "ADMIN", "MANAGER", "FINANCE"];

/** Teto por rodada (empresa enorme): o resto sai na próxima. */
const NOTIFY_BATCH = 500;

/** Texto da mensalidade: "Mensalidade 12/2026 · CT-0003 Manutenção preventiva". */
export function feeDescription(competence: string, contractNumber: number, title: string) {
  return `Mensalidade ${formatCompetenceBr(competence)} · ${formatContractNumber(contractNumber)} ${title}`.slice(
    0,
    200,
  );
}

/**
 * Gera as mensalidades que faltam. `organizationId` restringe a uma empresa (testes e
 * geração na hora, ao salvar o contrato); sem ele, todas.
 */
export async function generateContractFees(
  prisma: PrismaClient,
  now = new Date(),
  organizationId?: string,
): Promise<number> {
  const today = localDayKey(now);
  const contracts = await prisma.contract.findMany({
    where: {
      ...(organizationId ? { organizationId } : {}),
      generateMonthly: true,
      monthlyCents: { gt: 0 },
      startDate: { lte: today },
    },
    select: {
      id: true,
      organizationId: true,
      number: true,
      title: true,
      customerId: true,
      startDate: true,
      endDate: true,
      monthlyCents: true,
      billingDay: true,
      billingFrom: true,
      canceledAt: true,
    },
  });
  let created = 0;
  for (const c of contracts) {
    const wanted = dueCompetences(
      { ...c, canceledDay: c.canceledAt ? localDayKey(c.canceledAt) : null },
      today,
    );
    if (wanted.length === 0) continue;
    const existing = await prisma.receivable.findMany({
      where: { contractId: c.id, competence: { in: wanted } },
      select: { competence: true },
    });
    const have = new Set(existing.map((r) => r.competence));
    for (const competence of wanted) {
      if (have.has(competence)) continue;
      try {
        await prisma.receivable.create({
          data: {
            organizationId: c.organizationId,
            source: "CONTRACT",
            contractId: c.id,
            competence,
            customerId: c.customerId,
            description: feeDescription(competence, c.number, c.title),
            amountCents: c.monthlyCents,
            dueDate: competenceDueDate(competence, c.billingDay, c.startDate),
          },
        });
        created += 1;
      } catch (err) {
        // Outra execução criou a mesma competência antes: tudo certo, segue.
        if (!isUniqueViolation(err)) throw err;
      }
    }
  }
  return created;
}

/** Cria o aviso de cobrança vencida (1 por cobrança) para quem cuida do financeiro. */
export async function notifyOverdueReceivables(
  prisma: PrismaClient,
  now = new Date(),
  organizationId?: string,
): Promise<number> {
  const today = localDayKey(now);
  const rows = await prisma.receivable.findMany({
    where: {
      ...(organizationId ? { organizationId } : {}),
      status: "OPEN",
      overdueNotifiedAt: null,
      amountCents: { gt: 0 },
      dueDate: { lt: today, not: null },
    },
    select: {
      id: true,
      organizationId: true,
      description: true,
      amountCents: true,
      dueDate: true,
      workOrderId: true,
      customer: { select: { name: true } },
    },
    orderBy: { dueDate: "asc" },
    take: NOTIFY_BATCH,
  });
  let notified = 0;
  for (const row of rows) {
    await prisma.$transaction(async (tx) => {
      // Marca primeiro, só se ainda está vazio: outra execução ao mesmo tempo não duplica.
      const claim = await tx.receivable.updateMany({
        where: { id: row.id, overdueNotifiedAt: null, status: "OPEN" },
        data: { overdueNotifiedAt: now },
      });
      if (claim.count === 0) return;
      const recipients = await tx.user.findMany({
        where: {
          organizationId: row.organizationId,
          archivedAt: null,
          role: { in: OVERDUE_NOTICE_ROLES },
        },
        select: { id: true },
      });
      if (recipients.length === 0) return;
      await tx.notification.createMany({
        data: recipients.map((user) => ({
          organizationId: row.organizationId,
          userId: user.id,
          type: "RECEIVABLE_OVERDUE",
          level: "ERROR",
          title: "Cobrança vencida",
          message:
            `${row.customer.name}: ${row.description} · ${formatCentsBr(row.amountCents)} (venceu em ${formatDayBr(row.dueDate ?? today)})`.slice(
              0,
              300,
            ),
          receivableId: row.id,
          workOrderId: row.workOrderId,
        })),
      });
      notified += 1;
    });
  }
  return notified;
}

/** Uma rodada completa: mensalidades e depois os avisos (a mensalidade já vencida avisa). */
export async function runFinanceCycle(prisma: PrismaClient, now = new Date()) {
  const generated = await generateContractFees(prisma, now);
  const notified = await notifyOverdueReceivables(prisma, now);
  return { generated, notified };
}
