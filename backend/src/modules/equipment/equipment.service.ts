import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { paginate } from "../../shared/pagination.js";
import { archivedFilter, searchTerms } from "../../shared/registry.js";
import { workOrderScope, type Actor } from "../work-orders/work-order-access.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";
import { formatContractNumber } from "../contracts/contract-rules.js";
import { formatEquipmentCode, parseEquipmentCode } from "./equipment-rules.js";
import type {
  CreateEquipmentInput,
  ListEquipmentQuery,
  UpdateEquipmentInput,
} from "./equipment.schemas.js";

/** Campos que saem na API (lista e detalhe). */
const equipmentSelect = {
  id: true,
  code: true,
  name: true,
  brand: true,
  model: true,
  serialNumber: true,
  location: true,
  installedOn: true,
  warrantyUntil: true,
  status: true,
  notes: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, archivedAt: true } },
} as const satisfies Prisma.EquipmentSelect;

type EquipmentRow = Prisma.EquipmentGetPayload<{ select: typeof equipmentSelect }>;

/** Histórico do detalhe: as OS mais recentes primeiro, com teto. */
const HISTORY_LIMIT = 50;

function toEquipment(row: EquipmentRow) {
  return { ...row, number: row.code, code: formatEquipmentCode(row.code) };
}

function notFound() {
  return new AppError(404, "EQUIPMENT_NOT_FOUND", "Equipamento não encontrado.");
}

/**
 * Cadastro de equipamentos dos clientes (Fase G). Regras:
 * - TODA consulta filtra pela empresa da sessão; de outra empresa = 404.
 * - Ver: equipment:read (papel ∩ plano). O técnico vê só os equipamentos das OS dele (e,
 *   no histórico, só as OS dele).
 * - Criar, editar e arquivar: equipment:write (gestão).
 */
export class EquipmentService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Filtro base: a empresa e, para o técnico, só os equipamentos das OS atribuídas a ele. */
  private scope(actor: Actor): Prisma.EquipmentWhereInput {
    if (actor.role !== "TECHNICIAN") return { organizationId: actor.organizationId };
    return {
      organizationId: actor.organizationId,
      workOrders: { some: { workOrder: workOrderScope(actor) } },
    };
  }

  async list(actor: Actor, query: ListEquipmentQuery) {
    const and: Prisma.EquipmentWhereInput[] = [this.scope(actor), archivedFilter(query.status)];
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.situation) and.push({ status: query.situation });
    const { text } = searchTerms(query.search);
    if (text) {
      const code = parseEquipmentCode(text) ?? (/^\d{1,9}$/.test(text) ? Number(text) : null);
      and.push({
        OR: [
          ...(code !== null ? [{ code }] : []),
          { name: { contains: text } },
          { brand: { contains: text } },
          { model: { contains: text } },
          { serialNumber: { contains: text } },
          { location: { contains: text } },
          { customer: { is: { name: { contains: text } } } },
        ],
      });
    }
    const where = { AND: and };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.equipment.findMany({
        where,
        select: equipmentSelect,
        orderBy: [{ code: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.equipment.count({ where }),
    ]);
    const stats = await this.workOrderStats(
      actor,
      rows.map((r) => r.id),
    );
    return paginate(
      rows.map((row) => ({ ...toEquipment(row), ...stats(row.id) })),
      total,
      query,
    );
  }

  /**
   * Quantas OS cada equipamento tem e a última manutenção (OS concluída mais recente), para
   * a página atual da lista. Uma consulta só, limitada aos ids da página.
   */
  private async workOrderStats(actor: Actor, ids: string[]) {
    const links = ids.length
      ? await this.prisma.workOrderEquipment.findMany({
          where: {
            organizationId: actor.organizationId,
            equipmentId: { in: ids },
            workOrder: workOrderScope(actor),
          },
          select: { equipmentId: true, workOrder: { select: { status: true, completedAt: true } } },
        })
      : [];
    const byId = new Map<string, { workOrderCount: number; lastMaintenanceAt: Date | null }>();
    for (const link of links) {
      const current = byId.get(link.equipmentId) ?? { workOrderCount: 0, lastMaintenanceAt: null };
      current.workOrderCount += 1;
      const done = link.workOrder.status === "COMPLETED" ? link.workOrder.completedAt : null;
      if (done && (!current.lastMaintenanceAt || done > current.lastMaintenanceAt)) {
        current.lastMaintenanceAt = done;
      }
      byId.set(link.equipmentId, current);
    }
    return (id: string) => byId.get(id) ?? { workOrderCount: 0, lastMaintenanceAt: null };
  }

  /** Detalhe com o histórico de OS (as do técnico, para o técnico) e os contratos. */
  async get(actor: Actor, id: string) {
    const row = await this.prisma.equipment.findFirst({
      where: { AND: [this.scope(actor), { id }] },
      select: equipmentSelect,
    });
    if (!row) throw notFound();
    const historyWhere = {
      organizationId: actor.organizationId,
      equipmentId: id,
      workOrder: workOrderScope(actor),
    };
    const [links, total, lastDone] = await this.prisma.$transaction([
      this.prisma.workOrderEquipment.findMany({
        where: historyWhere,
        select: {
          workOrder: {
            select: {
              id: true,
              number: true,
              title: true,
              status: true,
              scheduledDate: true,
              completedAt: true,
              createdAt: true,
              technician: { select: { name: true } },
              contract: { select: { id: true, number: true } },
            },
          },
        },
        orderBy: { workOrder: { number: "desc" } },
        take: HISTORY_LIMIT,
      }),
      this.prisma.workOrderEquipment.count({ where: historyWhere }),
      this.prisma.workOrder.findFirst({
        where: {
          AND: [
            workOrderScope(actor),
            { status: "COMPLETED", equipment: { some: { equipmentId: id } } },
          ],
        },
        orderBy: { completedAt: "desc" },
        select: { completedAt: true },
      }),
    ]);
    // Contratos que cobrem o equipamento: só para quem vê contratos (o técnico não vê).
    const contracts = actor.permissions.includes("contracts:read")
      ? await this.prisma.contract.findMany({
          where: {
            organizationId: actor.organizationId,
            equipment: { some: { equipmentId: id } },
          },
          select: { id: true, number: true, title: true, endDate: true, canceledAt: true },
          orderBy: { number: "desc" },
          take: 20,
        })
      : [];
    return {
      ...toEquipment(row),
      workOrderCount: total,
      lastMaintenanceAt: lastDone?.completedAt ?? null,
      history: links.map(({ workOrder: wo }) => ({
        id: wo.id,
        code: formatWorkOrderNumber(wo.number),
        title: wo.title,
        status: wo.status,
        scheduledDate: wo.scheduledDate,
        completedAt: wo.completedAt,
        createdAt: wo.createdAt,
        technicianName: wo.technician?.name ?? null,
        // Preventiva de contrato: código do contrato (CT-0001) para a tela mostrar.
        // Só para quem vê contratos (o técnico não recebe o vínculo).
        contractId: actor.permissions.includes("contracts:read") ? (wo.contract?.id ?? null) : null,
      })),
      historyTruncated: total > links.length,
      contracts: contracts.map((c) => ({
        id: c.id,
        code: formatContractNumber(c.number),
        title: c.title,
        endDate: c.endDate,
        canceled: c.canceledAt !== null,
      })),
    };
  }

  async create(actor: Actor, input: CreateEquipmentInput) {
    const orgId = actor.organizationId;
    await this.ensureActiveCustomer(orgId, input.customerId);
    const created = await this.prisma.$transaction(async (tx) => {
      // Código sequencial da empresa: incremento atômico do contador (como o número da OS).
      const org = await tx.organization.update({
        where: { id: orgId },
        data: { equipmentSeq: { increment: 1 } },
        select: { equipmentSeq: true },
      });
      return tx.equipment.create({
        data: {
          organizationId: orgId,
          code: org.equipmentSeq,
          customerId: input.customerId,
          name: input.name,
          brand: input.brand ?? null,
          model: input.model ?? null,
          serialNumber: input.serialNumber ?? null,
          location: input.location ?? null,
          installedOn: input.installedOn ?? null,
          warrantyUntil: input.warrantyUntil ?? null,
          status: input.status,
          notes: input.notes ?? null,
        },
        select: { id: true },
      });
    });
    return this.get(actor, created.id);
  }

  async update(actor: Actor, id: string, input: UpdateEquipmentInput) {
    const orgId = actor.organizationId;
    const current = await this.prisma.equipment.findFirst({
      where: { id, organizationId: orgId },
      select: {
        customerId: true,
        installedOn: true,
        warrantyUntil: true,
        _count: { select: { workOrders: true, quotes: true, contracts: true, tickets: true } },
      },
    });
    if (!current) throw notFound();
    if (input.customerId !== undefined && input.customerId !== current.customerId) {
      // Trocar o dono de um equipamento que já tem OS, orçamento, contrato ou chamado misturaria
      // o histórico de dois clientes: nesse caso, cadastre outro equipamento.
      const used =
        current._count.workOrders +
        current._count.quotes +
        current._count.contracts +
        current._count.tickets;
      if (used > 0) {
        throw new AppError(
          409,
          "EQUIPMENT_IN_USE",
          "Este equipamento já tem OS, orçamento, contrato ou chamado: não dá para trocar o cliente. Cadastre um novo.",
        );
      }
      await this.ensureActiveCustomer(orgId, input.customerId);
    }
    // Datas: confere com o resultado final (pode ter mandado só uma das duas).
    const installedOn = input.installedOn === undefined ? current.installedOn : input.installedOn;
    const warrantyUntil =
      input.warrantyUntil === undefined ? current.warrantyUntil : input.warrantyUntil;
    if (installedOn && warrantyUntil && warrantyUntil < installedOn) {
      throw new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [
        { path: "warrantyUntil", message: "A garantia não pode terminar antes da instalação." },
      ]);
    }
    await this.prisma.equipment.update({ where: { id, organizationId: orgId }, data: input });
    return this.get(actor, id);
  }

  /** Arquivar = sai das listas e da escolha na OS; o histórico continua. */
  async setArchived(actor: Actor, id: string, archived: boolean) {
    const orgId = actor.organizationId;
    const current = await this.prisma.equipment.findFirst({
      where: { id, organizationId: orgId },
      select: { archivedAt: true },
    });
    if (!current) throw notFound();
    if (Boolean(current.archivedAt) !== archived) {
      await this.prisma.equipment.update({
        where: { id, organizationId: orgId },
        data: { archivedAt: archived ? new Date() : null },
      });
    }
    return this.get(actor, id);
  }

  private async ensureActiveCustomer(organizationId: string, id: string) {
    const row = await this.prisma.customer.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true },
    });
    if (!row) {
      throw new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [
        { path: "customerId", message: "Cliente não encontrado ou arquivado." },
      ]);
    }
  }
}
