import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { localDayKey } from "../../shared/day.js";
import { paginate } from "../../shared/pagination.js";
import { isUniqueViolation, searchTerms } from "../../shared/registry.js";
import {
  equipmentSummarySelect,
  replaceContractEquipment,
  replaceWorkOrderEquipment,
  resolveEquipmentIds,
  sameIds,
  sortedSummaries,
} from "../equipment/equipment-links.js";
import { formatMoney } from "../reports/report-data.js";
import { generateContractFees } from "../finance/finance-cycle.js";
import { competenceOf, receivableSituation } from "../finance/receivable-rules.js";
import { recordWorkOrderEvent, type Actor } from "../work-orders/work-order-access.js";
import { formatWorkOrderNumber, nextWorkOrderNumber } from "../work-orders/work-order-number.js";
import { MANAGEMENT_ROLES } from "../work-orders/work-order-rules.js";
import {
  addDays,
  CONTRACT_EXPIRING_DAYS,
  contractMonths,
  contractSituation,
  formatContractNumber,
  isPreventiveDue,
  nextPreventive,
  parseContractNumber,
  PREVENTIVE_WINDOW_DAYS,
  preventiveSchedule,
  type ContractFrequency,
  type ContractSituation,
} from "./contract-rules.js";
import {
  periodIssue,
  type CreateContractInput,
  type ListContractsQuery,
  type UpdateContractInput,
} from "./contracts.schemas.js";

/** Campos da lista. */
const listSelect = {
  id: true,
  number: true,
  title: true,
  startDate: true,
  endDate: true,
  monthlyCents: true,
  frequency: true,
  billingDay: true,
  generateMonthly: true,
  canceledAt: true,
  cancelReason: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, archivedAt: true } },
  service: { select: { id: true, name: true, archivedAt: true } },
  _count: { select: { equipment: true, workOrders: true } },
} as const satisfies Prisma.ContractSelect;

type ListRow = Prisma.ContractGetPayload<{ select: typeof listSelect }>;

/** Teto de contratos lidos para montar "Preventivas a gerar" (a lista é um atalho). */
const DUE_SCAN_LIMIT = 500;
/** Teto de OS geradas mostradas no detalhe do contrato. */
const WORK_ORDERS_LIMIT = 50;
/** Teto de mensalidades mostradas no detalhe do contrato (5 anos). */
const FEES_LIMIT = 60;

function notFound() {
  return new AppError(404, "CONTRACT_NOT_FOUND", "Contrato não encontrado.");
}

function invalid(path: string, message: string) {
  return new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [{ path, message }]);
}

/** Dia de hoje da empresa (Brasília). */
function todayKey() {
  return localDayKey(new Date());
}

/**
 * Contratos de manutenção (Fase G). Regras:
 * - TODA consulta filtra pela empresa da sessão; de outra empresa = 404.
 * - Ver: contracts:read (papel ∩ plano; o técnico não tem). Criar, editar, cancelar e gerar
 *   a preventiva: contracts:write; gerar a OS também exige ser da gestão (a OS nasce aprovada).
 * - Situação e próxima preventiva são CALCULADAS (contract-rules.ts), nada é gravado.
 * - Financeiro: a mensalidade NÃO é lançada automaticamente (pendência combinada); a tela só
 *   mostra o valor mensal e o total do contrato.
 */
export class ContractsService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Último período gerado de cada contrato (maior "AAAA-MM-DD" das OS de preventiva). */
  private async lastPeriods(organizationId: string, ids: string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const groups = await this.prisma.workOrder.groupBy({
      by: ["contractId"],
      where: { organizationId, contractId: { in: ids } },
      _max: { contractPeriod: true },
    });
    return new Map(
      groups
        .filter((g) => g.contractId && g._max.contractPeriod)
        .map((g) => [g.contractId!, g._max.contractPeriod!]),
    );
  }

  /** Linha da lista com o que é calculado (situação, próxima preventiva e totais). */
  private toItem(row: ListRow, lastPeriod: string | null, today: string) {
    const { _count, number, ...rest } = row;
    const frequency = row.frequency as ContractFrequency;
    const situation = contractSituation(row, today);
    const next = nextPreventive({ ...row, frequency }, lastPeriod);
    const months = contractMonths(row.startDate, row.endDate);
    return {
      ...rest,
      number,
      code: formatContractNumber(number),
      situation,
      months,
      totalCents: months * row.monthlyCents,
      lastPreventive: lastPeriod,
      nextPreventive: situation === "EXPIRED" ? null : next,
      preventiveDue: isPreventiveDue(next, situation, today),
      equipmentCount: _count.equipment,
      workOrderCount: _count.workOrders,
    };
  }

  /** Filtro da situação calculada, traduzido para as datas (usa os índices do banco). */
  private situationWhere(situation: ContractSituation, today: string): Prisma.ContractWhereInput {
    const limit = addDays(today, CONTRACT_EXPIRING_DAYS);
    switch (situation) {
      case "CANCELED":
        return { canceledAt: { not: null } };
      case "EXPIRED":
        return { canceledAt: null, endDate: { lt: today } };
      case "EXPIRING":
        return { canceledAt: null, endDate: { gte: today, lte: limit } };
      default:
        return { canceledAt: null, endDate: { gt: limit } };
    }
  }

  async list(actor: Actor, query: ListContractsQuery) {
    const orgId = actor.organizationId;
    const today = todayKey();
    const and: Prisma.ContractWhereInput[] = [{ organizationId: orgId }];
    if (query.situation) and.push(this.situationWhere(query.situation, today));
    if (query.customerId) and.push({ customerId: query.customerId });
    const { text } = searchTerms(query.search);
    if (text) {
      const number = parseContractNumber(text) ?? (/^\d{1,9}$/.test(text) ? Number(text) : null);
      and.push({
        OR: [
          ...(number !== null ? [{ number }] : []),
          { title: { contains: text } },
          { customer: { is: { name: { contains: text } } } },
        ],
      });
    }
    const where = { AND: and };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.contract.findMany({
        where,
        select: listSelect,
        orderBy: { number: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.contract.count({ where }),
    ]);
    const last = await this.lastPeriods(
      orgId,
      rows.map((r) => r.id),
    );
    return paginate(
      rows.map((row) => this.toItem(row, last.get(row.id) ?? null, today)),
      total,
      query,
    );
  }

  /**
   * "Preventivas a gerar": contratos vigentes (não cancelados, não vencidos) cuja próxima
   * preventiva já venceu ou vence nos próximos 7 dias. Mais antigas primeiro.
   * Também devolve os totais do topo da tela (ativos, vencendo e valor mensal).
   */
  async preventives(actor: Actor) {
    const orgId = actor.organizationId;
    const today = todayKey();
    const window = addDays(today, PREVENTIVE_WINDOW_DAYS);
    const rows = await this.prisma.contract.findMany({
      // A primeira preventiva é no início: contrato que só começa depois da janela fica fora.
      where: { organizationId: orgId, canceledAt: null, endDate: { gte: today } },
      select: listSelect,
      orderBy: { number: "asc" },
      take: DUE_SCAN_LIMIT,
    });
    const last = await this.lastPeriods(
      orgId,
      rows.map((r) => r.id),
    );
    const items = rows.map((row) => this.toItem(row, last.get(row.id) ?? null, today));
    const due = items
      .filter((item) => item.preventiveDue && item.nextPreventive! <= window)
      .sort((a, b) => a.nextPreventive!.localeCompare(b.nextPreventive!) || a.number - b.number);
    const expiring = items.filter((i) => i.situation === "EXPIRING");
    return {
      today,
      windowDays: PREVENTIVE_WINDOW_DAYS,
      due,
      summary: {
        active: items.filter((i) => i.situation === "ACTIVE").length,
        expiring: expiring.length,
        // Valor mensal somado dos contratos vigentes (ativos + vencendo).
        monthlyCents: items.reduce((sum, i) => sum + i.monthlyCents, 0),
      },
    };
  }

  async get(actor: Actor, id: string) {
    const orgId = actor.organizationId;
    const row = await this.prisma.contract.findFirst({
      where: { id, organizationId: orgId },
      select: {
        ...listSelect,
        notes: true,
        customer: {
          select: { id: true, name: true, address: true, city: true, archivedAt: true },
        },
        equipment: { select: { equipment: { select: equipmentSummarySelect } } },
        workOrders: {
          select: {
            id: true,
            number: true,
            title: true,
            status: true,
            scheduledDate: true,
            completedAt: true,
            contractPeriod: true,
          },
          orderBy: { contractPeriod: "desc" },
          take: WORK_ORDERS_LIMIT,
        },
      },
    });
    if (!row) throw notFound();
    const today = todayKey();
    const last = await this.lastPeriods(orgId, [id]);
    const { equipment, workOrders, ...rest } = row;
    const item = this.toItem(rest, last.get(id) ?? null, today);
    const canWrite = actor.permissions.includes("contracts:write");
    // Mensalidades (Fase H): só para quem vê o Financeiro.
    const fees = actor.permissions.includes("finance:read")
      ? await this.prisma.receivable.findMany({
          where: { organizationId: orgId, contractId: id },
          select: {
            id: true,
            competence: true,
            dueDate: true,
            amountCents: true,
            status: true,
            paidAt: true,
            paymentMethod: true,
          },
          orderBy: { competence: "desc" },
          take: FEES_LIMIT,
        })
      : null;
    const canGenerate =
      canWrite &&
      MANAGEMENT_ROLES.includes(actor.role) &&
      actor.permissions.includes("work-orders:write");
    return {
      ...item,
      notes: row.notes,
      customer: {
        id: row.customer.id,
        name: row.customer.name,
        address: customerAddress(row.customer),
        archived: row.customer.archivedAt !== null,
      },
      equipment: sortedSummaries(equipment),
      // Calendário completo da vigência (a tela marca o que já foi gerado).
      schedule: preventiveSchedule({ ...row, frequency: row.frequency as ContractFrequency }),
      fees: fees?.map((fee) => ({ ...fee, situation: receivableSituation(fee, today) })) ?? null,
      workOrders: workOrders.map((wo) => ({
        id: wo.id,
        code: formatWorkOrderNumber(wo.number),
        title: wo.title,
        status: wo.status,
        scheduledDate: wo.scheduledDate,
        completedAt: wo.completedAt,
        period: wo.contractPeriod,
      })),
      permissions: {
        canEdit: canWrite && item.situation !== "CANCELED",
        canCancel: canWrite && item.situation !== "CANCELED",
        canGenerate: canGenerate && item.preventiveDue,
      },
    };
  }

  async create(actor: Actor, input: CreateContractInput) {
    const orgId = actor.organizationId;
    await this.ensureActiveCustomer(orgId, input.customerId);
    await this.ensureActiveService(orgId, input.serviceId);
    const equipmentIds = await resolveEquipmentIds(
      this.prisma,
      orgId,
      input.customerId,
      input.equipmentIds ?? [],
    );
    const created = await this.prisma.$transaction(async (tx) => {
      // Código sequencial da empresa (incremento atômico, como o número da OS).
      const org = await tx.organization.update({
        where: { id: orgId },
        data: { contractSeq: { increment: 1 } },
        select: { contractSeq: true },
      });
      const contract = await tx.contract.create({
        data: {
          organizationId: orgId,
          number: org.contractSeq,
          customerId: input.customerId,
          title: input.title,
          startDate: input.startDate,
          endDate: input.endDate,
          monthlyCents: input.monthlyCents,
          frequency: input.frequency,
          serviceId: input.serviceId,
          notes: input.notes ?? null,
          billingDay: input.billingDay,
          generateMonthly: input.generateMonthly,
          // Contrato novo cobra desde o mês do início.
          billingFrom: competenceOf(input.startDate),
        },
        select: { id: true },
      });
      await replaceContractEquipment(tx, orgId, contract.id, equipmentIds);
      return contract;
    });
    // A mensalidade do mês já aparece (sem esperar a próxima rodada do ciclo).
    await this.generateFeesNow(orgId, created.id);
    return this.get(actor, created.id);
  }

  async update(actor: Actor, id: string, input: UpdateContractInput) {
    const orgId = actor.organizationId;
    const current = await this.prisma.contract.findFirst({
      where: { id, organizationId: orgId },
      select: {
        customerId: true,
        serviceId: true,
        startDate: true,
        endDate: true,
        billingFrom: true,
        generateMonthly: true,
        canceledAt: true,
        updatedAt: true,
        equipment: { select: { equipmentId: true } },
        _count: { select: { workOrders: true, receivables: true } },
      },
    });
    if (!current) throw notFound();
    if (current.canceledAt) {
      throw new AppError(409, "CONTRACT_CANCELED", "Contrato cancelado não pode ser alterado.");
    }
    const { equipmentIds: inputEquipment, ...fields } = input;
    const data: Prisma.ContractUncheckedUpdateInput = { ...fields };
    const customerChanged =
      input.customerId !== undefined && input.customerId !== current.customerId;
    if (customerChanged) {
      // Já tem preventiva gerada: trocar o cliente misturaria o histórico. Cancele e crie outro.
      if (current._count.workOrders > 0 || current._count.receivables > 0) {
        throw new AppError(
          409,
          "CONTRACT_IN_USE",
          "Este contrato já gerou OS ou mensalidade: não dá para trocar o cliente. Cancele e crie um novo.",
        );
      }
      await this.ensureActiveCustomer(orgId, input.customerId!);
    }
    if (input.serviceId !== undefined && input.serviceId !== current.serviceId) {
      await this.ensureActiveService(orgId, input.serviceId);
    }
    const issue = periodIssue(
      input.startDate ?? current.startDate,
      input.endDate ?? current.endDate,
    );
    if (issue) throw invalid("endDate", issue);
    // Início mudou num contrato que cobra desde o início: a 1ª competência acompanha.
    if (input.startDate !== undefined && current.billingFrom === competenceOf(current.startDate)) {
      data.billingFrom = competenceOf(input.startDate);
    }
    // Geração ligada agora: começa neste mês. Os meses em que ficou desligada não são cobrados
    // de surpresa (se precisar, entram como cobrança avulsa).
    if (input.generateMonthly === true && !current.generateMonthly) {
      data.billingFrom = competenceOf(localDayKey(new Date()));
    }

    const currentEquipment = current.equipment.map((link) => link.equipmentId);
    const targetCustomer = input.customerId ?? current.customerId;
    let equipmentIds: string[] | undefined;
    if (inputEquipment !== undefined) {
      const resolved = await resolveEquipmentIds(
        this.prisma,
        orgId,
        targetCustomer,
        inputEquipment,
        customerChanged ? [] : currentEquipment,
      );
      if (!sameIds(resolved, currentEquipment)) equipmentIds = resolved;
    } else if (customerChanged && currentEquipment.length > 0) {
      equipmentIds = [];
    }

    await this.prisma.$transaction(async (tx) => {
      // Só grava se ninguém cancelou/alterou no meio do caminho.
      const result = await tx.contract.updateMany({
        where: { id, organizationId: orgId, canceledAt: null, updatedAt: current.updatedAt },
        data: { ...data, updatedAt: new Date() },
      });
      if (result.count === 0) {
        throw new AppError(
          409,
          "CONTRACT_CHANGED",
          "O contrato foi alterado por outra pessoa. Recarregue a página.",
        );
      }
      if (equipmentIds) await replaceContractEquipment(tx, orgId, id, equipmentIds);
    });
    await this.generateFeesNow(orgId, id);
    return this.get(actor, id);
  }

  /**
   * Gera as mensalidades deste contrato na hora. Se falhar, o contrato já está salvo: não vira
   * erro para a pessoa (ela salvaria de novo e duplicaria); o ciclo de hora em hora refaz.
   */
  private async generateFeesNow(organizationId: string, contractId: string) {
    await generateContractFees(this.prisma, new Date(), organizationId, {
      contractId,
      onError: () => undefined,
    });
  }

  /**
   * Cancela o contrato. Mensalidades (Fase H): as em aberto que ainda não venceram (vencem
   * hoje ou depois) são canceladas; as já vencidas continuam em aberto (o cliente deve).
   */
  async cancel(actor: Actor, id: string, reason: string) {
    const orgId = actor.organizationId;
    const today = todayKey();
    // Meses que ainda faltavam (servidor desligado) entram antes: depois de cancelado nada nasce.
    await this.generateFeesNow(orgId, id);
    const count = await this.prisma.$transaction(async (tx) => {
      const result = await tx.contract.updateMany({
        where: { id, organizationId: orgId, canceledAt: null },
        data: { canceledAt: new Date(), cancelReason: reason },
      });
      if (result.count > 0) {
        await tx.receivable.updateMany({
          where: { organizationId: orgId, contractId: id, status: "OPEN", dueDate: { gte: today } },
          data: { status: "CANCELED", canceledAt: new Date() },
        });
      }
      return result.count;
    });
    if (count === 0) {
      const exists = await this.prisma.contract.count({ where: { id, organizationId: orgId } });
      if (!exists) throw notFound();
      throw new AppError(409, "CONTRACT_CANCELED", "Este contrato já está cancelado.");
    }
    return this.get(actor, id);
  }

  /**
   * Gera a OS da preventiva do período (o dia do calendário que a tela mostrou). A OS nasce
   * APROVADA (como a Nova OS direta), com o cliente, o endereço do cadastro, os equipamentos
   * cobertos (ativos) e o serviço padrão. O item sai com valor R$ 0,00: a preventiva já é
   * paga pela mensalidade do contrato, e uma OS com valor entraria em "A receber" (cobrança
   * em dobro). A gestão pode ajustar os itens depois (com motivo, como todo orçamento aprovado).
   *
   * Idempotente por contrato + período: se a OS daquele período já existe (clique duplo,
   * duas abas, corrida), devolve a existente com `created: false`. O banco garante com a
   * chave única (contractId, contractPeriod).
   */
  async generate(actor: Actor, id: string, period: string) {
    const orgId = actor.organizationId;
    if (
      !MANAGEMENT_ROLES.includes(actor.role) ||
      !actor.permissions.includes("work-orders:write")
    ) {
      throw new AppError(403, "FORBIDDEN", "Só o dono, o administrador ou o gestor geram a OS.");
    }
    const contract = await this.prisma.contract.findFirst({
      where: { id, organizationId: orgId },
      select: {
        id: true,
        number: true,
        title: true,
        startDate: true,
        endDate: true,
        frequency: true,
        canceledAt: true,
        customer: {
          select: { id: true, name: true, address: true, city: true, archivedAt: true },
        },
        service: { select: { id: true, name: true } },
        equipment: {
          select: { equipmentId: true, equipment: { select: { archivedAt: true } } },
        },
      },
    });
    if (!contract) throw notFound();

    // Já existe a OS deste período? Devolve a mesma (idempotente).
    const existing = await this.findGenerated(orgId, id, period);
    if (existing) return { created: false, workOrder: existing };

    const today = todayKey();
    const situation = contractSituation(contract, today);
    if (situation === "CANCELED" || situation === "EXPIRED") {
      throw new AppError(
        409,
        "CONTRACT_NOT_ACTIVE",
        situation === "CANCELED"
          ? "Contrato cancelado não gera preventiva."
          : "Contrato vencido não gera preventiva. Renove a vigência para continuar.",
      );
    }
    const frequency = contract.frequency as ContractFrequency;
    if (!preventiveSchedule({ ...contract, frequency }).includes(period)) {
      throw invalid("period", "Este dia não é uma preventiva do contrato.");
    }
    if (period > addDays(today, PREVENTIVE_WINDOW_DAYS)) {
      throw new AppError(
        409,
        "PREVENTIVE_TOO_EARLY",
        `Ainda é cedo: a preventiva de ${formatDay(period)} pode ser gerada a partir de ${formatDay(addDays(period, -PREVENTIVE_WINDOW_DAYS))}.`,
      );
    }
    if (contract.customer.archivedAt) {
      throw invalid("customerId", "Cliente arquivado. Reative o cliente para gerar a OS.");
    }

    const code = formatContractNumber(contract.number);
    // Data do atendimento: o dia da preventiva; se já passou, hoje (a OS entra na agenda).
    const scheduledDate = period < today ? today : period;
    // Só os equipamentos ainda ativos vão para a OS.
    const equipmentIds = contract.equipment
      .filter((link) => link.equipment.archivedAt === null)
      .map((link) => link.equipmentId);
    const now = new Date();
    try {
      const order = await this.prisma.$transaction(async (tx) => {
        const number = await nextWorkOrderNumber(tx, orgId);
        const created = await tx.workOrder.create({
          data: {
            organizationId: orgId,
            number,
            customerId: contract.customer.id,
            serviceId: contract.service.id,
            title: `${contract.title} — ${code} (${formatDay(period)})`.slice(0, 120),
            description: `Preventiva do contrato ${code}.`,
            priority: "MEDIUM",
            address: customerAddress(contract.customer) || null,
            status: "SCHEDULED",
            scheduledDate,
            totalCents: 0,
            quoteStatus: "APPROVED",
            quoteApprovedAt: now,
            quoteApprovedById: actor.userId,
            contractId: contract.id,
            contractPeriod: period,
          },
          select: { id: true, number: true },
        });
        await tx.workOrderItem.create({
          data: {
            organizationId: orgId,
            workOrderId: created.id,
            kind: "SERVICE",
            serviceId: contract.service.id,
            description: `${contract.service.name} (coberto pelo contrato ${code})`.slice(0, 200),
            quantityMilli: 1000,
            unitPriceCents: 0,
            pricePending: false,
            totalCents: 0,
            position: 0,
          },
        });
        await replaceWorkOrderEquipment(tx, orgId, created.id, equipmentIds);
        await recordWorkOrderEvent(
          tx,
          actor,
          created.id,
          "CREATED",
          null,
          "SCHEDULED",
          `Preventiva do contrato ${code} (período ${formatDay(period)})`,
        );
        await recordWorkOrderEvent(tx, actor, created.id, "QUOTE_APPROVED", null, formatMoney(0));
        return created;
      });
      return {
        created: true,
        workOrder: { id: order.id, code: formatWorkOrderNumber(order.number), period },
      };
    } catch (err) {
      // Corrida: outro pedido gerou a mesma preventiva antes. Devolve a dele.
      if (isUniqueViolation(err)) {
        const winner = await this.findGenerated(orgId, id, period);
        if (winner) return { created: false, workOrder: winner };
      }
      throw err;
    }
  }

  private async findGenerated(organizationId: string, contractId: string, period: string) {
    const row = await this.prisma.workOrder.findFirst({
      where: { organizationId, contractId, contractPeriod: period },
      select: { id: true, number: true },
    });
    return row ? { id: row.id, code: formatWorkOrderNumber(row.number), period } : null;
  }

  private async ensureActiveCustomer(organizationId: string, id: string) {
    const row = await this.prisma.customer.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true },
    });
    if (!row) throw invalid("customerId", "Cliente não encontrado ou arquivado.");
  }

  private async ensureActiveService(organizationId: string, id: string) {
    const row = await this.prisma.service.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true },
    });
    if (!row) throw invalid("serviceId", "Serviço não encontrado ou arquivado.");
  }
}

/** "2026-12-10" -> "10/12/2026". */
function formatDay(day: string) {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

/** Endereço do cadastro do cliente: "Rua X, 10 — Recife" (vazio se não tiver). */
function customerAddress(customer: { address: string | null; city: string | null }) {
  return [customer.address, customer.city].filter(Boolean).join(" — ");
}
