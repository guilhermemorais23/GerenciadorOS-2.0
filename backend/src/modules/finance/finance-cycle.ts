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
  addMonthsToDay,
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

/** Um item com problema não pode parar os outros: o erro vai para quem chamou registrar. */
export type CycleOptions = {
  /** Só este contrato (geração na hora, ao salvar ou cancelar). */
  contractId?: string;
  /** Sem ele, o erro é lançado. Recebe só o id, nunca dado do cliente. */
  onError?: (err: unknown, ref: { contractId?: string; receivableId?: string }) => void;
};

/**
 * Gera as mensalidades que faltam nos contratos NÃO cancelados. `organizationId` restringe a
 * uma empresa. O cancelamento gera o que faltava antes de cancelar (contracts.service.ts);
 * depois dele, nada mais nasce.
 */
export async function generateContractFees(
  prisma: PrismaClient,
  now = new Date(),
  organizationId?: string,
  options: CycleOptions = {},
): Promise<number> {
  const today = localDayKey(now);
  const contracts = await prisma.contract.findMany({
    where: {
      ...(organizationId ? { organizationId } : {}),
      // Rodada geral: contrato encerrado há mais de 1 ano já teve tudo gerado (não relê sempre).
      ...(options.contractId
        ? { id: options.contractId }
        : { endDate: { gte: addMonthsToDay(today, -12) } }),
      canceledAt: null,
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
    },
  });
  let created = 0;
  for (const c of contracts) {
    try {
      created += await generateFor(prisma, c, today);
    } catch (err) {
      if (!options.onError) throw err;
      options.onError(err, { contractId: c.id });
    }
  }
  return created;
}

type BillingContract = {
  id: string;
  organizationId: string;
  number: number;
  title: string;
  customerId: string;
  startDate: string;
  endDate: string;
  monthlyCents: number;
  billingDay: number;
  billingFrom: string | null;
};

/** Mensalidades que faltam em UM contrato. Devolve quantas criou. */
async function generateFor(prisma: PrismaClient, c: BillingContract, today: string) {
  let created = 0;
  const wanted = dueCompetences(c, today);
  if (wanted.length === 0) return 0;
  const existing = await prisma.receivable.findMany({
    where: { contractId: c.id, competence: { in: wanted } },
    select: { competence: true },
  });
  const have = new Set(existing.map((r) => r.competence));
  for (const competence of wanted) {
    if (have.has(competence)) continue;
    try {
      const done = await prisma.$transaction(async (tx) => {
        // Cancelado entre a leitura e aqui? Não cria (conferido na mesma transação).
        const active = await tx.contract.count({ where: { id: c.id, canceledAt: null } });
        if (active === 0) return false;
        await tx.receivable.create({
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
        return true;
      });
      if (!done) return created;
      created += 1;
    } catch (err) {
      // Outra execução criou a mesma competência antes: tudo certo, segue.
      if (!isUniqueViolation(err)) throw err;
    }
  }
  return created;
}

/** Cria o aviso de cobrança vencida (1 por cobrança) para quem cuida do financeiro. */
export async function notifyOverdueReceivables(
  prisma: PrismaClient,
  now = new Date(),
  organizationId?: string,
  options: CycleOptions = {},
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
    try {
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
    } catch (err) {
      if (!options.onError) throw err;
      options.onError(err, { receivableId: row.id });
    }
  }
  return notified;
}

/** Uma rodada completa: mensalidades e depois os avisos (a mensalidade já vencida avisa). */
export async function runFinanceCycle(
  prisma: PrismaClient,
  now = new Date(),
  onError?: CycleOptions["onError"],
) {
  const options = onError ? { onError } : {};
  const generated = await generateContractFees(prisma, now, undefined, options);
  const notified = await notifyOverdueReceivables(prisma, now, undefined, options);
  return { generated, notified };
}
