import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { dayKeySchema, localDayKey } from "../../shared/day.js";
import { formatEquipmentCode } from "../equipment/equipment-rules.js";
import { addDays, CONTRACT_EXPIRING_DAYS, daysBetween } from "../contracts/contract-rules.js";
import { fromQuantityMilli } from "../work-orders/work-order-rules.js";
import {
  average,
  bucketKeys,
  bucketOf,
  bucketSize,
  MAX_RANGE_DAYS,
  MAX_ROWS,
  rangeInstants,
  top,
  volumeSeries,
} from "./analytics-rules.js";

/** ?from=AAAA-MM-DD&to=AAAA-MM-DD&utcOffsetMinutes=-180 (dias inclusive, até 1 ano). */
export const analyticsQuerySchema = z
  .object({
    from: dayKeySchema,
    to: dayKeySchema,
    utcOffsetMinutes: z.coerce.number().int().min(-840).max(840).default(-180),
  })
  .refine((q) => q.from <= q.to, { path: ["to"], message: "O fim precisa ser depois do início." })
  .refine((q) => daysBetween(q.from, q.to) < MAX_RANGE_DAYS, {
    path: ["to"],
    message: "Período máximo de 1 ano.",
  });
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

/**
 * Relatórios (Fase G): números reais da empresa no período. Regras:
 * - TODA consulta filtra pela empresa da sessão (nada de outra empresa).
 * - Permissão reports:read (gestão; técnico e financeiro não têm).
 * - Cada consulta tem teto de linhas (MAX_ROWS) e usa os índices por empresa + data.
 * - Faturamento segue o Financeiro (Fase H, cobranças): recebido = baixas com data de
 *   pagamento no período; a receber = cobranças em aberto que vencem no período;
 *   inadimplência = em aberto com vencimento no período que já passou (vencidas).
 * - Ticket médio = recebido no período / vendas pagas no período (uma OS parcelada conta uma
 *   vez; cada mensalidade e cada avulsa contam uma).
 */
export class AnalyticsService {
  constructor(private readonly prisma: PrismaClient) {}

  async overview(organizationId: string, query: AnalyticsQuery) {
    const offset = query.utcOffsetMinutes;
    const range = rangeInstants(query.from, query.to, offset);
    const size = bucketSize(query.from, query.to);
    const org = { organizationId };
    const completedInRange: Prisma.WorkOrderWhereInput = {
      ...org,
      status: "COMPLETED",
      completedAt: range,
    };

    const today = localDayKey(new Date(), offset);
    // Vencidas do período: vencimento entre o início e ontem (hoje ainda não venceu).
    const overdueTo = query.to < today ? query.to : addDays(today, -1);
    const [
      opened,
      completed,
      statusGroups,
      items,
      received,
      receivable,
      equipmentLinks,
      overdue,
      paidRows,
    ] = await Promise.all([
      this.prisma.workOrder.findMany({
        where: { ...org, createdAt: range },
        select: { createdAt: true },
        take: MAX_ROWS,
      }),
      // Concluídas no período: volume, produtividade e ticket médio.
      this.prisma.workOrder.findMany({
        where: completedInRange,
        select: {
          completedAt: true,
          totalCents: true,
          technician: { select: { id: true, name: true } },
          events: {
            where: { type: "STATUS_CHANGED", toValue: "IN_PROGRESS" },
            select: { createdAt: true },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
        take: MAX_ROWS,
      }),
      this.prisma.workOrder.groupBy({
        by: ["status"],
        where: { ...org, createdAt: range },
        _count: { _all: true },
      }),
      // Serviços realizados: itens de serviço das OS concluídas no período.
      this.prisma.workOrderItem.findMany({
        where: { organizationId, kind: "SERVICE", workOrder: completedInRange },
        select: {
          serviceId: true,
          description: true,
          quantityMilli: true,
          totalCents: true,
          service: { select: { name: true } },
        },
        take: MAX_ROWS,
      }),
      // Recebido: baixas com data de pagamento no período.
      this.prisma.receivable.aggregate({
        where: { ...org, status: "PAID", paidAt: { gte: query.from, lte: query.to } },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
      // A receber: em aberto, com valor, vencendo no período.
      this.prisma.receivable.aggregate({
        where: {
          ...org,
          status: "OPEN",
          amountCents: { gt: 0 },
          dueDate: { gte: query.from, lte: query.to },
        },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
      // Equipamentos com mais OS abertas no período.
      this.prisma.workOrderEquipment.groupBy({
        by: ["equipmentId"],
        where: { organizationId, workOrder: { createdAt: range } },
        _count: { _all: true },
        orderBy: { _count: { equipmentId: "desc" } },
        take: 10,
      }),
      // Inadimplência: em aberto com vencimento no período que já passou.
      this.prisma.receivable.aggregate({
        where: {
          ...org,
          status: "OPEN",
          amountCents: { gt: 0 },
          dueDate: { gte: query.from, lte: overdueTo },
        },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
      // Vendas pagas no período (para o ticket médio): a OS conta uma vez só.
      this.prisma.receivable.findMany({
        where: { ...org, status: "PAID", paidAt: { gte: query.from, lte: query.to } },
        select: { id: true, workOrderId: true },
        take: MAX_ROWS,
      }),
    ]);

    // ---------- volume por dia/mês
    const keys = bucketKeys(query.from, query.to, size);
    const volume = volumeSeries(
      keys,
      opened.map((o) => bucketOf(o.createdAt, size, offset)),
      completed.map((o) => bucketOf(o.completedAt!, size, offset)),
    );

    // ---------- serviços mais realizados
    const services = new Map<string, { name: string; quantity: number; totalCents: number }>();
    for (const item of items) {
      const key = item.serviceId ?? `texto:${item.description}`;
      const row = services.get(key) ?? {
        name: item.service?.name ?? item.description,
        quantity: 0,
        totalCents: 0,
      };
      row.quantity += fromQuantityMilli(item.quantityMilli);
      row.totalCents += item.totalCents;
      services.set(key, row);
    }

    // ---------- produtividade por técnico
    const techs = new Map<string, { name: string; completed: number; minutes: number[] }>();
    for (const order of completed) {
      if (!order.technician) continue;
      const row = techs.get(order.technician.id) ?? {
        name: order.technician.name,
        completed: 0,
        minutes: [],
      };
      row.completed += 1;
      const started = order.events[0]?.createdAt;
      if (started && started <= order.completedAt!) {
        row.minutes.push(Math.round((order.completedAt!.getTime() - started.getTime()) / 60_000));
      }
      techs.set(order.technician.id, row);
    }

    // ---------- equipamentos com mais OS
    const equipmentRows = equipmentLinks.length
      ? await this.prisma.equipment.findMany({
          where: { organizationId, id: { in: equipmentLinks.map((l) => l.equipmentId) } },
          select: { id: true, code: true, name: true, customer: { select: { name: true } } },
        })
      : [];
    const equipmentById = new Map(equipmentRows.map((e) => [e.id, e]));

    // ---------- contratos (situação de hoje, não do período)
    const [activeContracts, expiringContracts] = await Promise.all([
      this.prisma.contract.aggregate({
        where: {
          ...org,
          canceledAt: null,
          endDate: { gt: addDays(today, CONTRACT_EXPIRING_DAYS) },
        },
        _count: { _all: true },
        _sum: { monthlyCents: true },
      }),
      this.prisma.contract.aggregate({
        where: {
          ...org,
          canceledAt: null,
          endDate: { gte: today, lte: addDays(today, CONTRACT_EXPIRING_DAYS) },
        },
        _count: { _all: true },
        _sum: { monthlyCents: true },
      }),
    ]);

    const receivedCents = received._sum.amountCents ?? 0;
    const sales = new Set(paidRows.map((r) => r.workOrderId ?? r.id)).size;

    return {
      period: { from: query.from, to: query.to, bucket: size },
      // Algum bloco bateu no teto de linhas (empresa muito grande): a tela avisa.
      truncated: [opened, completed, items, paidRows].some((rows) => rows.length >= MAX_ROWS),
      volume,
      totals: {
        opened: opened.length,
        completed: completed.length,
      },
      statuses: statusGroups
        .map((g) => ({ status: g.status, count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      services: top([...services.values()], (r) => r.quantity).map((r) => ({
        ...r,
        // Quantidade com até 3 casas (1,5 m de cabo); evita 0.30000000000000004.
        quantity: Math.round(r.quantity * 1000) / 1000,
      })),
      technicians: top(
        [...techs.values()].map((t) => ({
          name: t.name,
          completed: t.completed,
          averageMinutes: average(t.minutes),
        })),
        (r) => r.completed,
      ),
      revenue: {
        receivedCents,
        receivedCount: received._count._all,
        receivableCents: receivable._sum.amountCents ?? 0,
        receivableCount: receivable._count._all,
        // Inadimplência: valor vencido (em aberto) com vencimento no período.
        overdueCents: overdue._sum.amountCents ?? 0,
        overdueCount: overdue._count._all,
      },
      ticket: {
        // Ticket médio: recebido no período / vendas pagas no período.
        averageCents: sales ? Math.round(receivedCents / sales) : 0,
        count: sales,
        totalCents: receivedCents,
      },
      equipment: equipmentLinks
        .map((link) => {
          const e = equipmentById.get(link.equipmentId);
          return e
            ? {
                id: e.id,
                code: formatEquipmentCode(e.code),
                name: e.name,
                customerName: e.customer.name,
                workOrders: link._count._all,
              }
            : null;
        })
        .filter((row) => row !== null),
      contracts: {
        active: activeContracts._count._all,
        expiring: expiringContracts._count._all,
        monthlyCents:
          (activeContracts._sum.monthlyCents ?? 0) + (expiringContracts._sum.monthlyCents ?? 0),
      },
    };
  }
}
