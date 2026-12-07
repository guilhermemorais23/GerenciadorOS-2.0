import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import type { WorkOrderStatus } from "../../shared/constants.js";
import { paginate } from "../../shared/pagination.js";
import { searchTerms } from "../../shared/registry.js";
import { notifyWorkOrderAssigned } from "../notifications/notifications.service.js";
import {
  recordWorkOrderEvent,
  workOrderScope,
  type Actor,
  type WorkOrderEventType,
} from "./work-order-access.js";
import { onWorkOrderCompleted } from "./work-order-completion.js";
import { formatWorkOrderNumber, nextWorkOrderNumber } from "./work-order-number.js";
import {
  ACTIVE_STATUSES,
  allowedTransitions,
  canReopen,
  canSetPrices,
  canTransition,
  fromQuantityMilli,
  isFinalStatus,
  isOverdue,
  itemTotal,
  overlaps,
  REOPEN_TARGET,
  toQuantityMilli,
} from "./work-order-rules.js";
import type {
  AgendaQuery,
  ConflictsQuery,
  CreateWorkOrderInput,
  ListWorkOrdersQuery,
  SummaryQuery,
  UpdateWorkOrderInput,
  WorkOrderItemInput,
} from "./work-orders.schemas.js";

/** Máximo de OS lidas para montar a série diária do painel. */
const SUMMARY_MAX_ROWS = 20_000;

/** Duração padrão de um agendamento quando o serviço não tem tempo estimado. */
const DEFAULT_DURATION_MINUTES = 60;

/** Campos que a lista devolve (sem itens e histórico, que só aparecem no detalhe). */
const listSelect = {
  id: true,
  number: true,
  title: true,
  priority: true,
  status: true,
  address: true,
  scheduledStart: true,
  scheduledEnd: true,
  completedAt: true,
  canceledAt: true,
  totalCents: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, archivedAt: true } },
  technician: { select: { id: true, name: true, archivedAt: true } },
  service: { select: { id: true, name: true, archivedAt: true } },
} as const;

const detailSelect = {
  ...listSelect,
  description: true,
  // Relatório de conclusão (PDF).
  workPerformed: true,
  technicianNotes: true,
  paymentMethod: true,
  paymentStatus: true,
  warrantyEnabled: true,
  warrantyDays: true,
  // Última versão do PDF (a tela mostra "Ver PDF", "Enviar" ou "Gerar de novo").
  reports: {
    select: { id: true, version: true, status: true, supersededAt: true, createdAt: true },
    orderBy: { version: "desc" },
    take: 1,
  },
  customer: {
    select: {
      id: true,
      name: true,
      type: true,
      phone: true,
      email: true,
      city: true,
      address: true,
      archivedAt: true,
    },
  },
  technician: {
    select: { id: true, name: true, phone: true, specialty: true, archivedAt: true },
  },
  items: {
    select: {
      id: true,
      kind: true,
      serviceId: true,
      description: true,
      quantityMilli: true,
      unitPriceCents: true,
      pricePending: true,
      totalCents: true,
    },
    orderBy: { position: "asc" },
  },
  events: {
    select: {
      id: true,
      type: true,
      fromValue: true,
      toValue: true,
      note: true,
      userName: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
} as const satisfies Prisma.WorkOrderSelect;

type Ref = { id: string; name: string; archivedAt: Date | null };

/** archivedAt vira um simples "archived" (a tela só precisa saber se está arquivado). */
function ref<T extends Ref>(row: T | null) {
  if (!row) return null;
  const { archivedAt, ...rest } = row;
  return { ...rest, archived: archivedAt !== null };
}

type ListRow = Prisma.WorkOrderGetPayload<{ select: typeof listSelect }>;

function toListItem<R extends ListRow>(row: R, now: Date) {
  return {
    ...row,
    code: formatWorkOrderNumber(row.number),
    overdue: isOverdue(row, now),
    customer: ref(row.customer)!,
    technician: ref(row.technician),
    service: ref(row.service),
  };
}

/** Erro de campo no mesmo formato do Zod (a tela mostra embaixo do campo). */
function invalid(path: string, message: string) {
  return new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [{ path, message }]);
}

function notFound() {
  return new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
}

const STATUS_LABELS: Record<string, string> = {
  OPEN: "Aberta",
  SCHEDULED: "Agendada",
  IN_PROGRESS: "Em andamento",
  WAITING: "Aguardando",
  COMPLETED: "Concluída",
  CANCELED: "Cancelada",
};

/** Item já resolvido (descrição e preço definidos) pronto para gravar. */
type ResolvedItem = {
  id?: string;
  kind: string;
  serviceId: string | null;
  description: string;
  quantityMilli: number;
  unitPriceCents: number;
  pricePending: boolean;
};

/** Item como já está gravado na OS (para comparar com o que veio na edição). */
type StoredItem = {
  id: string;
  kind: string;
  serviceId: string | null;
  description: string;
  unitPriceCents: number;
  pricePending: boolean;
};

/** Técnico mexendo no que já tem preço definido (remover ou renomear item cobrado). */
function itemLocked(message: string) {
  return new AppError(403, "ITEM_LOCKED", message);
}

function priceLocked() {
  return new AppError(
    403,
    "PRICE_LOCKED",
    "Técnico não altera preço. O item de serviço usa o preço do cadastro e o material fica com preço a definir pela gestão.",
  );
}

/**
 * Ordens de serviço. Regras centrais:
 * - TODA consulta filtra pela empresa da sessão; OS de outra empresa "não existe" (404).
 * - Técnico (papel TECHNICIAN) só enxerga e atua nas OS atribuídas a ele (filtro no banco,
 *   não na tela) e só no andamento: status permitidos, itens e descrição.
 * - Atribuir técnico exige work-orders:assign (só existe no plano Equipe).
 * - Cliente, técnico e serviço NOVOS precisam estar ativos; manter o que a OS já tinha
 *   (mesmo arquivado) é permitido — a OS antiga continua com o nome dele.
 * - O preço é da OS: copiado do serviço quando o item entra e editável depois — só pela
 *   gestão (canSetPrices). Técnico não define nem altera preço.
 * - Quantidade pode ser fracionada (guardada em milésimos).
 * - OS concluída só volta a andar por reabertura da gestão, com motivo no histórico.
 */
/** Ganchos chamados DEPOIS de gravar (fora da transação). */
export type WorkOrderHooks = {
  /** OS concluída: gera o PDF. Não deve lançar erro (a conclusão já valeu). */
  afterCompleted?: (actor: Actor, workOrderId: string) => Promise<unknown>;
};

export class WorkOrdersService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hooks: WorkOrderHooks = {},
  ) {}

  /* ------------------------------------------------------------------ escopo */

  private isTechnician(actor: Actor) {
    return actor.role === "TECHNICIAN";
  }

  private canAssign(actor: Actor) {
    return actor.permissions.includes("work-orders:assign");
  }

  /** Filtro base de toda consulta: a empresa e, para o técnico, só as OS dele. */
  private scope(actor: Actor): Prisma.WorkOrderWhereInput {
    return workOrderScope(actor);
  }

  /* ------------------------------------------------------------------ leitura */

  async list(actor: Actor, query: ListWorkOrdersQuery) {
    const now = new Date();
    const and: Prisma.WorkOrderWhereInput[] = [this.scope(actor)];
    const { text } = searchTerms(query.search);
    if (text) {
      // "OS-00012", "os 12" ou "12" acham a OS número 12.
      const numberMatch = /^(?:os[\s-]*)?0*(\d{1,9})$/i.exec(text);
      and.push({
        OR: [
          ...(numberMatch ? [{ number: Number(numberMatch[1]) }] : []),
          { title: { contains: text } },
          { customer: { is: { name: { contains: text } } } },
          { technician: { is: { name: { contains: text } } } },
          { service: { is: { name: { contains: text } } } },
        ],
      });
    }
    if (query.status) and.push({ status: query.status });
    if (query.overdue) {
      and.push({ status: { in: [...ACTIVE_STATUSES] }, scheduledEnd: { lt: now } });
    }
    if (query.priority) and.push({ priority: query.priority });
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.technicianId) and.push({ technicianId: query.technicianId });
    if (query.from || query.to) {
      const range = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lt: query.to } : {}),
      };
      // Período: a data marcada da OS; sem agendamento, a data de abertura.
      and.push({
        OR: [{ scheduledStart: range }, { scheduledStart: null, createdAt: range }],
      });
    }
    const where = { AND: and };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.workOrder.findMany({
        where,
        select: listSelect,
        orderBy: { number: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.workOrder.count({ where }),
    ]);
    return paginate(
      rows.map((row) => toListItem(row, now)),
      total,
      query,
    );
  }

  async get(actor: Actor, id: string) {
    const row = await this.prisma.workOrder.findFirst({
      where: { AND: [this.scope(actor), { id }] },
      select: detailSelect,
    });
    if (!row) throw notFound();
    const isTechnician = this.isTechnician(actor);
    const canWrite = actor.permissions.includes("work-orders:write");
    const final = isFinalStatus(row.status);
    const { reports, ...rest } = row;
    const latestReport = reports[0] ?? null;
    return {
      ...toListItem(rest, new Date()),
      latestReport,
      // A API fala em quantidade normal (1.5); o banco guarda milésimos (1500).
      items: row.items.map(({ quantityMilli, ...item }) => ({
        ...item,
        quantity: fromQuantityMilli(quantityMilli),
      })),
      // O que ESTE usuário pode fazer — a tela só mostra os botões permitidos.
      permissions: {
        canEdit: canWrite && !final,
        // Preço dos itens: só a gestão (o técnico vê, mas não muda).
        canEditPrices: canWrite && !final && canSetPrices(actor.role),
        canReopen: canWrite && canReopen(actor.role, row.status),
        // Fotos e assinatura: quem edita a OS (técnico nas dele), enquanto não concluída.
        canCollect: canWrite && !final,
        // Envio do PDF ao cliente: só a gestão (técnico e financeiro só consultam e baixam).
        canSendReport:
          canWrite &&
          canSetPrices(actor.role) &&
          row.status === "COMPLETED" &&
          latestReport?.status === "READY",
        canRegenerateReport:
          canWrite && row.status === "COMPLETED" && latestReport?.status !== "READY",
        // Técnico edita só itens e descrição; a gestão edita tudo.
        canEditAll: canWrite && !final && !isTechnician,
        canAssign: this.canAssign(actor) && !final && !isTechnician,
        transitions: canWrite
          ? allowedTransitions(row.status, {
              isTechnician,
              hasSchedule: row.scheduledStart !== null,
            })
          : [],
      },
    };
  }

  /* ------------------------------------------------------------------ criação */

  async create(actor: Actor, input: CreateWorkOrderInput) {
    if (this.isTechnician(actor)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Técnicos não abrem OS. Peça ao gestor para abrir e atribuir a você.",
      );
    }
    const orgId = actor.organizationId;
    if (input.technicianId && !this.canAssign(actor)) {
      throw new AppError(403, "FORBIDDEN", "Seu plano ou perfil não permite atribuir técnicos.");
    }
    await this.ensureActiveCustomer(orgId, input.customerId);
    const technician = input.technicianId
      ? await this.ensureActiveTechnician(orgId, input.technicianId)
      : null;
    const service = input.serviceId ? await this.ensureActiveService(orgId, input.serviceId) : null;

    // Sem itens e com serviço escolhido: o serviço entra como primeiro item, com o preço
    // sugerido do cadastro.
    const rawItems: WorkOrderItemInput[] =
      input.items.length === 0 && service
        ? [{ kind: "SERVICE", serviceId: service.id, quantity: 1 }]
        : input.items;
    const items = await this.resolveItems(actor, rawItems, []);

    const start = input.scheduledStart ?? null;
    const end = start
      ? (input.scheduledEnd ??
        addMinutes(start, service?.estimatedMinutes ?? DEFAULT_DURATION_MINUTES))
      : null;
    const status: WorkOrderStatus = start ? "SCHEDULED" : "OPEN";
    const totalCents = sumItems(items);

    const created = await this.prisma.$transaction(async (tx) => {
      const number = await nextWorkOrderNumber(tx, orgId);
      const order = await tx.workOrder.create({
        data: {
          organizationId: orgId,
          number,
          customerId: input.customerId,
          serviceId: service?.id ?? null,
          technicianId: technician?.id ?? null,
          title: input.title,
          description: input.description ?? null,
          priority: input.priority,
          address: input.address ?? null,
          status,
          scheduledStart: start,
          scheduledEnd: end,
          totalCents,
        },
        select: { id: true },
      });
      await this.writeItems(tx, orgId, order.id, items);
      await this.event(tx, actor, order.id, "CREATED", null, status);
      if (technician) {
        await this.event(tx, actor, order.id, "ASSIGNED", null, technician.name);
        await notifyWorkOrderAssigned(tx, {
          organizationId: orgId,
          workOrderId: order.id,
          actorUserId: actor.userId,
        });
      }
      return order;
    });

    return this.withConflicts(actor, created.id);
  }

  /* ------------------------------------------------------------------ edição */

  async update(actor: Actor, id: string, input: UpdateWorkOrderInput) {
    const orgId = actor.organizationId;
    const current = await this.prisma.workOrder.findFirst({
      where: { AND: [this.scope(actor), { id }] },
      select: {
        id: true,
        status: true,
        customerId: true,
        serviceId: true,
        technicianId: true,
        title: true,
        description: true,
        priority: true,
        address: true,
        workPerformed: true,
        technicianNotes: true,
        paymentMethod: true,
        paymentStatus: true,
        warrantyEnabled: true,
        warrantyDays: true,
        scheduledStart: true,
        scheduledEnd: true,
        technician: { select: { name: true } },
        items: {
          select: {
            id: true,
            kind: true,
            serviceId: true,
            description: true,
            unitPriceCents: true,
            pricePending: true,
          },
        },
      },
    });
    if (!current) throw notFound();
    if (isFinalStatus(current.status)) {
      throw new AppError(
        409,
        "WORK_ORDER_LOCKED",
        `OS ${STATUS_LABELS[current.status]?.toLowerCase()} não pode mais ser alterada.`,
      );
    }

    if (this.isTechnician(actor)) {
      // Técnico: itens, descrição e o que preenche em campo (serviço realizado e observações).
      const allowed = ["items", "description", "workPerformed", "technicianNotes"];
      const blocked = Object.keys(input).filter((key) => !allowed.includes(key));
      if (blocked.length > 0) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Técnico pode alterar só os itens, a descrição, o serviço realizado e as observações. Fale com o gestor para o resto.",
        );
      }
    }

    const data: Prisma.WorkOrderUncheckedUpdateInput = {};
    let changedOther = false;

    if (input.customerId !== undefined && input.customerId !== current.customerId) {
      await this.ensureActiveCustomer(orgId, input.customerId);
      data.customerId = input.customerId;
      changedOther = true;
    }
    // Campos de texto simples: só entram no update se mudaram.
    const texts = {
      title: input.title,
      description: input.description,
      priority: input.priority,
      address: input.address,
      workPerformed: input.workPerformed,
      technicianNotes: input.technicianNotes,
      paymentMethod: input.paymentMethod,
      paymentStatus: input.paymentStatus,
    };
    for (const [key, value] of Object.entries(texts) as [keyof typeof texts, string | null][]) {
      if (value !== undefined && value !== current[key]) {
        Object.assign(data, { [key]: value });
        changedOther = true;
      }
    }

    const warranty = warrantyChange(current, input);
    if (warranty) {
      data.warrantyEnabled = warranty.enabled;
      data.warrantyDays = warranty.days;
      changedOther = true;
    }

    let service: { id: string; estimatedMinutes: number | null } | null = null;
    if (input.serviceId !== undefined && input.serviceId !== current.serviceId) {
      service = input.serviceId ? await this.ensureActiveService(orgId, input.serviceId) : null;
      data.serviceId = service?.id ?? null;
      changedOther = true;
    }

    // Atribuição: só muda se o técnico for outro.
    let assigned: { id: string; name: string } | null | undefined;
    if (input.technicianId !== undefined && input.technicianId !== current.technicianId) {
      if (!this.canAssign(actor)) {
        throw new AppError(403, "FORBIDDEN", "Seu plano ou perfil não permite atribuir técnicos.");
      }
      assigned = input.technicianId
        ? await this.ensureActiveTechnician(orgId, input.technicianId)
        : null;
      data.technicianId = assigned?.id ?? null;
    }

    // Agendamento. Marcar data numa OS aberta a torna "Agendada"; tirar a data de uma
    // agendada a devolve para "Aberta".
    let schedule: { start: Date | null; end: Date | null } | undefined;
    if (input.scheduledStart !== undefined || input.scheduledEnd !== undefined) {
      schedule = this.nextSchedule(current, input, service);
      const sameStart = sameTime(schedule.start, current.scheduledStart);
      const sameEnd = sameTime(schedule.end, current.scheduledEnd);
      if (sameStart && sameEnd) schedule = undefined;
      else {
        data.scheduledStart = schedule.start;
        data.scheduledEnd = schedule.end;
      }
    }
    let nextStatus: WorkOrderStatus | undefined;
    if (schedule?.start && current.status === "OPEN") nextStatus = "SCHEDULED";
    if (schedule && !schedule.start && current.status === "SCHEDULED") nextStatus = "OPEN";
    if (nextStatus) data.status = nextStatus;

    let items: ResolvedItem[] | undefined;
    if (input.items !== undefined) {
      items = await this.resolveItems(actor, input.items, current.items);
      data.totalCents = sumItems(items);
    }

    await this.prisma.$transaction(async (tx) => {
      // Atualiza só se ainda está no mesmo status: se alguém concluiu a OS no meio do
      // caminho, esta edição é recusada em vez de mexer numa OS já fechada.
      const result = await tx.workOrder.updateMany({
        // O escopo de novo: se a OS foi reatribuída no meio do caminho, o técnico
        // antigo não grava mais nela.
        where: { AND: [this.scope(actor), { id, status: current.status }] },
        data,
      });
      if (result.count === 0) {
        throw new AppError(
          409,
          "WORK_ORDER_CHANGED",
          "A OS foi alterada por outra pessoa. Recarregue a página.",
        );
      }
      if (items) {
        await tx.workOrderItem.deleteMany({ where: { workOrderId: id, organizationId: orgId } });
        await this.writeItems(tx, orgId, id, items);
      }
      if (assigned !== undefined) {
        await this.event(
          tx,
          actor,
          id,
          "ASSIGNED",
          current.technician?.name ?? null,
          assigned?.name ?? null,
        );
        if (assigned) {
          await notifyWorkOrderAssigned(tx, {
            organizationId: orgId,
            workOrderId: id,
            actorUserId: actor.userId,
          });
        }
      }
      if (schedule) {
        await this.event(
          tx,
          actor,
          id,
          "RESCHEDULED",
          current.scheduledStart?.toISOString() ?? null,
          schedule.start?.toISOString() ?? null,
        );
      }
      if (nextStatus) {
        await this.event(tx, actor, id, "STATUS_CHANGED", current.status, nextStatus);
      }
      if (changedOther || items) await this.event(tx, actor, id, "UPDATED", null, null);
    });

    return this.withConflicts(actor, id);
  }

  /** Calcula o novo agendamento a partir do atual e do que foi enviado. */
  private nextSchedule(
    current: { scheduledStart: Date | null; scheduledEnd: Date | null },
    input: UpdateWorkOrderInput,
    service: { estimatedMinutes: number | null } | null,
  ): { start: Date | null; end: Date | null } {
    if (input.scheduledStart === null) return { start: null, end: null };
    const start = input.scheduledStart ?? current.scheduledStart;
    if (!start) throw invalid("scheduledStart", "Informe o início do agendamento.");
    let end = input.scheduledEnd ?? null;
    if (!end) {
      // Mudou só o início: mantém a mesma duração (ou usa a do serviço / 1 hora).
      const previous =
        current.scheduledStart && current.scheduledEnd
          ? (current.scheduledEnd.getTime() - current.scheduledStart.getTime()) / 60_000
          : null;
      end = addMinutes(start, previous ?? service?.estimatedMinutes ?? DEFAULT_DURATION_MINUTES);
    }
    if (end.getTime() <= start.getTime()) {
      throw invalid("scheduledEnd", "O fim precisa ser depois do início.");
    }
    return { start, end };
  }

  /* ------------------------------------------------------------------ status */

  async changeStatus(actor: Actor, id: string, status: WorkOrderStatus) {
    const orgId = actor.organizationId;
    const current = await this.prisma.workOrder.findFirst({
      where: { AND: [this.scope(actor), { id }] },
      select: { id: true, status: true, scheduledStart: true },
    });
    if (!current) throw notFound();
    const options = {
      isTechnician: this.isTechnician(actor),
      hasSchedule: current.scheduledStart !== null,
    };
    if (!canTransition(current.status, status, options)) {
      const from = STATUS_LABELS[current.status] ?? current.status;
      const to = STATUS_LABELS[status] ?? status;
      const reason =
        status === "SCHEDULED" && !options.hasSchedule && current.status !== status
          ? " Marque a data e o horário primeiro."
          : "";
      throw new AppError(
        409,
        "INVALID_STATUS_TRANSITION",
        `Não é possível passar a OS de "${from}" para "${to}".${reason}`,
        { from: current.status, to: status },
      );
    }

    if (status === "COMPLETED") {
      // Documento final não sai com preço em aberto: a gestão define antes de concluir.
      const pending = await this.prisma.workOrderItem.count({
        where: { workOrderId: id, organizationId: orgId, pricePending: true },
      });
      if (pending > 0) {
        throw new AppError(
          409,
          "PRICE_PENDING",
          "Há material com preço a definir pela gestão. Peça ao gestor para definir o preço antes de concluir.",
        );
      }
    }

    const now = new Date();
    const data: Prisma.WorkOrderUncheckedUpdateInput = { status };
    if (status === "COMPLETED") data.completedAt = now;
    if (status === "CANCELED") data.canceledAt = now;
    // Desagendar: volta a ser "Aberta", sem data marcada.
    if (status === "OPEN") {
      data.scheduledStart = null;
      data.scheduledEnd = null;
    }

    await this.prisma.$transaction(async (tx) => {
      // Só muda se o status ainda é o que foi lido (dois cliques ao mesmo tempo não
      // concluem a OS duas vezes nem passam por cima um do outro).
      const result = await tx.workOrder.updateMany({
        // O escopo de novo: se a OS foi reatribuída no meio do caminho, o técnico
        // antigo não grava mais nela.
        where: { AND: [this.scope(actor), { id, status: current.status }] },
        data,
      });
      if (result.count === 0) {
        throw new AppError(
          409,
          "WORK_ORDER_CHANGED",
          "A OS foi alterada por outra pessoa. Recarregue a página.",
        );
      }
      await this.event(tx, actor, id, "STATUS_CHANGED", current.status, status);
      if (status === "COMPLETED") {
        await onWorkOrderCompleted(tx, {
          organizationId: orgId,
          workOrderId: id,
          actorUserId: actor.userId,
        });
      }
    });
    if (status === "COMPLETED") await this.hooks.afterCompleted?.(actor, id);
    return this.get(actor, id);
  }

  /* ------------------------------------------------------------------ reabertura */

  /**
   * Reabre uma OS CONCLUÍDA: só a gestão (OWNER/ADMIN/MANAGER), com motivo obrigatório.
   * A OS volta para "Em andamento", perde a data de conclusão e o motivo fica no histórico.
   * O PDF já gerado continua valendo até a OS ser concluída de novo (aí sai nova versão e a
   * anterior fica marcada como substituída). Cancelada não reabre.
   */
  async reopen(actor: Actor, id: string, reason: string) {
    const current = await this.prisma.workOrder.findFirst({
      where: { AND: [this.scope(actor), { id }] },
      select: { id: true, status: true },
    });
    if (!current) throw notFound();
    if (!canReopen(actor.role, current.status)) {
      if (current.status !== "COMPLETED") {
        throw new AppError(
          409,
          "INVALID_STATUS_TRANSITION",
          current.status === "CANCELED"
            ? "OS cancelada não pode ser reaberta. Abra uma nova OS."
            : "Só OS concluída pode ser reaberta.",
        );
      }
      throw new AppError(
        403,
        "FORBIDDEN",
        "Só o dono, administrador ou gestor reabre OS concluída.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.workOrder.updateMany({
        where: { AND: [this.scope(actor), { id, status: "COMPLETED" }] },
        data: { status: REOPEN_TARGET, completedAt: null },
      });
      if (result.count === 0) {
        throw new AppError(
          409,
          "WORK_ORDER_CHANGED",
          "A OS foi alterada por outra pessoa. Recarregue a página.",
        );
      }
      await this.event(tx, actor, id, "REOPENED", "COMPLETED", REOPEN_TARGET, reason);
    });
    return this.get(actor, id);
  }

  /* ------------------------------------------------------------------ agenda */

  /** OS com horário dentro do período (sem as canceladas), com conflitos marcados. */
  async agenda(actor: Actor, query: AgendaQuery) {
    const rows = await this.prisma.workOrder.findMany({
      where: {
        AND: [
          this.scope(actor),
          {
            status: { not: "CANCELED" },
            scheduledStart: { lt: query.to },
            scheduledEnd: { gt: query.from },
            ...(query.technicianId ? { technicianId: query.technicianId } : {}),
          },
        ],
      },
      select: listSelect,
      orderBy: [{ scheduledStart: "asc" }, { number: "asc" }],
      take: 500,
    });
    const now = new Date();
    return {
      data: rows.map((row) => ({
        ...toListItem(row, now),
        conflictIds: conflictsWithin(row, rows),
      })),
    };
  }

  /**
   * OS do mesmo técnico que se sobrepõem ao horário informado (aviso antes de salvar).
   * Só OS em aberto contam: concluídas e canceladas não ocupam mais a agenda.
   */
  async conflicts(actor: Actor, query: ConflictsQuery) {
    const rows = await this.prisma.workOrder.findMany({
      where: {
        AND: [
          this.scope(actor),
          {
            technicianId: query.technicianId,
            status: { in: [...ACTIVE_STATUSES] },
            scheduledStart: { lt: query.end },
            scheduledEnd: { gt: query.start },
            ...(query.excludeId ? { id: { not: query.excludeId } } : {}),
          },
        ],
      },
      select: { id: true, number: true, title: true, scheduledStart: true, scheduledEnd: true },
      orderBy: { scheduledStart: "asc" },
      take: 20,
    });
    return { data: rows.map((row) => ({ ...row, code: formatWorkOrderNumber(row.number) })) };
  }

  /* ------------------------------------------------------------------ painel */

  async summary(actor: Actor, query: SummaryQuery) {
    const scope = this.scope(actor);
    const now = new Date();
    const period = { gte: query.from, lt: query.to };
    const [byStatus, overdue, completedInPeriod, createdInPeriod, upcoming, unassigned] =
      await this.prisma.$transaction([
        this.prisma.workOrder.groupBy({
          by: ["status"],
          where: scope,
          _count: { _all: true },
          orderBy: { status: "asc" },
        }),
        this.prisma.workOrder.count({
          where: {
            AND: [scope, { status: { in: [...ACTIVE_STATUSES] }, scheduledEnd: { lt: now } }],
          },
        }),
        this.prisma.workOrder.findMany({
          where: { AND: [scope, { status: "COMPLETED", completedAt: period }] },
          select: { completedAt: true },
          // Teto de segurança: o painel é de até 1 ano; empresas muito grandes têm a
          // série diária truncada em vez de pesar no servidor.
          take: SUMMARY_MAX_ROWS,
        }),
        this.prisma.workOrder.findMany({
          where: { AND: [scope, { createdAt: period }] },
          select: { createdAt: true },
          take: SUMMARY_MAX_ROWS,
        }),
        this.prisma.workOrder.count({
          where: {
            AND: [
              scope,
              {
                status: { in: ["OPEN", "SCHEDULED", "WAITING"] },
                scheduledStart: { gte: now, lt: addMinutes(now, 120) },
              },
            ],
          },
        }),
        this.prisma.workOrder.count({
          where: { AND: [scope, { status: { in: [...ACTIVE_STATUSES] }, technicianId: null }] },
        }),
      ]);

    const counts: Record<string, number> = {};
    for (const group of byStatus) {
      counts[group.status] = (group._count as { _all: number })._all;
    }
    const count = (status: string) => counts[status] ?? 0;

    return {
      byStatus: counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      // "Abertas" = ainda não iniciadas ou paradas (aberta, agendada, aguardando).
      open: count("OPEN") + count("SCHEDULED") + count("WAITING"),
      inProgress: count("IN_PROGRESS"),
      overdue,
      completedInPeriod: completedInPeriod.length,
      createdInPeriod: createdInPeriod.length,
      upcoming,
      unassigned: this.canAssign(actor) ? unassigned : 0,
      daily: dailySeries(
        query,
        createdInPeriod.map((r) => r.createdAt),
        completedInPeriod.map((r) => r.completedAt!),
      ),
      team: this.canAssign(actor) && !this.isTechnician(actor) ? await this.team(actor, query) : [],
    };
  }

  /** "Equipe hoje": técnicos ativos com OS em andamento e agendadas para hoje. */
  private async team(actor: Actor, query: SummaryQuery) {
    const orgId = actor.organizationId;
    const technicians = await this.prisma.technician.findMany({
      where: { organizationId: orgId, archivedAt: null },
      select: { id: true, name: true, specialty: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 6,
    });
    if (technicians.length === 0) return [];
    const { start, end } = localDay(new Date(), query.utcOffsetMinutes);
    const ids = technicians.map((t) => t.id);
    const [inProgress, today] = await this.prisma.$transaction([
      this.prisma.workOrder.groupBy({
        by: ["technicianId"],
        where: { organizationId: orgId, technicianId: { in: ids }, status: "IN_PROGRESS" },
        _count: { _all: true },
        orderBy: { technicianId: "asc" },
      }),
      this.prisma.workOrder.groupBy({
        by: ["technicianId"],
        where: {
          organizationId: orgId,
          technicianId: { in: ids },
          status: { in: [...ACTIVE_STATUSES] },
          scheduledStart: { gte: start, lt: end },
        },
        _count: { _all: true },
        orderBy: { technicianId: "asc" },
      }),
    ]);
    const countOf = (groups: typeof inProgress, id: string) => {
      const group = groups.find((g) => g.technicianId === id);
      return group ? (group._count as { _all: number })._all : 0;
    };
    return technicians.map((t) => ({
      ...t,
      inProgress: countOf(inProgress, t.id),
      scheduledToday: countOf(today, t.id),
    }));
  }

  /* ------------------------------------------------------------------ apoio */

  /** Detalhe + conflitos de agenda do técnico (aviso; não impede salvar). */
  private async withConflicts(actor: Actor, id: string) {
    const order = await this.get(actor, id);
    const scheduleConflicts =
      order.technician && order.scheduledStart && order.scheduledEnd
        ? (
            await this.conflicts(actor, {
              technicianId: order.technician.id,
              start: order.scheduledStart,
              end: order.scheduledEnd,
              excludeId: id,
            })
          ).data
        : [];
    return { ...order, scheduleConflicts };
  }

  private async ensureActiveCustomer(organizationId: string, id: string) {
    const row = await this.prisma.customer.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true },
    });
    if (!row) throw invalid("customerId", "Cliente não encontrado ou arquivado.");
    return row;
  }

  private async ensureActiveTechnician(organizationId: string, id: string) {
    const row = await this.prisma.technician.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!row) throw invalid("technicianId", "Técnico não encontrado ou arquivado.");
    return row;
  }

  private async ensureActiveService(organizationId: string, id: string) {
    const row = await this.prisma.service.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true, name: true, basePriceCents: true, estimatedMinutes: true },
    });
    if (!row) throw invalid("serviceId", "Serviço não encontrado ou arquivado.");
    return row;
  }

  /**
   * Define descrição e preço de cada item.
   * - Item que já estava na OS (id conhecido): mantém o serviço de origem gravado, mesmo
   *   que ele tenha sido arquivado depois; descrição e quantidade são as enviadas.
   * - Item novo com serviço: o serviço precisa estar ativo; o que faltar (descrição,
   *   valor) é copiado do cadastro — é a "sugestão".
   * - Item avulso (material): descrição obrigatória; valor obrigatório para a gestão.
   *
   * Preço (canSetPrices): a gestão define e muda. O técnico NÃO: item existente mantém o
   * preço gravado, item de serviço novo usa o preço do cadastro e material avulso novo entra
   * com preço "a definir" (pricePending, valor 0) até a gestão informar. Se o técnico mandar
   * um valor diferente do permitido, a edição é recusada (403) — nada é trocado escondido.
   *
   * Itens já cobrados (técnico): ele não remove item com preço definido, não troca a
   * descrição dele e, em item de serviço novo, usa o nome do cadastro. Sem isso, o técnico
   * "renomearia" um serviço caro ou apagaria um item cobrado (ITEM_LOCKED, 403). Quantidade
   * ele pode ajustar — é o que foi usado em campo. Material com preço a definir continua
   * livre para ele (foi ele quem lançou).
   */
  private async resolveItems(
    actor: Actor,
    items: WorkOrderItemInput[],
    existing: StoredItem[],
  ): Promise<ResolvedItem[]> {
    const organizationId = actor.organizationId;
    const managesPrices = canSetPrices(actor.role);
    const existingById = new Map(existing.map((item) => [item.id, item]));
    const seen = new Set<string>();
    const newServiceIds = [
      ...new Set(
        items.filter((item) => !item.id && item.serviceId).map((item) => item.serviceId as string),
      ),
    ];
    const services = newServiceIds.length
      ? await this.prisma.service.findMany({
          where: { organizationId, id: { in: newServiceIds }, archivedAt: null },
          select: { id: true, name: true, basePriceCents: true },
        })
      : [];
    const serviceById = new Map(services.map((s) => [s.id, s]));

    if (!managesPrices) {
      const kept = new Set(items.map((item) => item.id).filter(Boolean));
      const removed = existing.find((item) => !item.pricePending && !kept.has(item.id));
      if (removed) {
        throw itemLocked(
          "Técnico não remove item com preço definido. Peça para a gestão ajustar a OS.",
        );
      }
    }

    return items.map((item, index) => {
      const path = `items.${index}`;
      // O schema já garantiu no máximo 3 casas decimais.
      const quantityMilli = toQuantityMilli(item.quantity)!;
      if (item.id) {
        const stored = existingById.get(item.id);
        if (!stored || seen.has(item.id)) throw invalid(path, "Item não pertence a esta OS.");
        seen.add(item.id);
        if (!item.description) throw invalid(`${path}.description`, "Informe a descrição.");
        if (!managesPrices && !stored.pricePending && item.description !== stored.description) {
          throw itemLocked("Técnico não muda a descrição de item com preço definido.");
        }
        if (!managesPrices && !stored.pricePending && item.kind !== stored.kind) {
          throw itemLocked("Técnico não muda o tipo de item com preço definido.");
        }
        let unitPriceCents = stored.unitPriceCents;
        let pricePending = stored.pricePending;
        if (!managesPrices) {
          // Técnico: o preço gravado não muda (mandar o mesmo valor é aceito).
          if (item.unitPriceCents !== undefined && item.unitPriceCents !== stored.unitPriceCents) {
            throw priceLocked();
          }
        } else if (item.unitPriceCents !== undefined) {
          unitPriceCents = item.unitPriceCents;
          pricePending = false; // a gestão definiu o preço
        } else if (!stored.pricePending) {
          throw invalid(`${path}.unitPriceCents`, "Informe o valor.");
        }
        return {
          id: item.id,
          kind: item.kind,
          serviceId: stored.serviceId,
          description: item.description,
          quantityMilli,
          unitPriceCents,
          pricePending,
        };
      }
      if (item.serviceId) {
        const service = serviceById.get(item.serviceId);
        if (!service) throw invalid(`${path}.serviceId`, "Serviço não encontrado ou arquivado.");
        if (
          !managesPrices &&
          item.unitPriceCents !== undefined &&
          item.unitPriceCents !== service.basePriceCents
        ) {
          throw priceLocked();
        }
        if (!managesPrices && item.description && item.description !== service.name) {
          throw itemLocked("Item de serviço usa o nome do cadastro.");
        }
        return {
          kind: item.kind,
          serviceId: service.id,
          description: item.description ?? service.name,
          quantityMilli,
          unitPriceCents: item.unitPriceCents ?? service.basePriceCents,
          pricePending: false,
        };
      }
      if (!item.description) throw invalid(`${path}.description`, "Informe a descrição.");
      if (!managesPrices) {
        // Técnico lança o material; o preço fica para a gestão.
        if (item.unitPriceCents !== undefined) throw priceLocked();
        return {
          kind: item.kind,
          serviceId: null,
          description: item.description,
          quantityMilli,
          unitPriceCents: 0,
          pricePending: true,
        };
      }
      if (item.unitPriceCents === undefined) {
        throw invalid(`${path}.unitPriceCents`, "Informe o valor.");
      }
      return {
        kind: item.kind,
        serviceId: null,
        description: item.description,
        quantityMilli,
        unitPriceCents: item.unitPriceCents,
        pricePending: false,
      };
    });
  }

  private async writeItems(
    tx: Prisma.TransactionClient,
    organizationId: string,
    workOrderId: string,
    items: ResolvedItem[],
  ) {
    if (items.length === 0) return;
    await tx.workOrderItem.createMany({
      data: items.map((item, position) => ({
        ...(item.id ? { id: item.id } : {}),
        organizationId,
        workOrderId,
        kind: item.kind,
        serviceId: item.serviceId,
        description: item.description,
        quantityMilli: item.quantityMilli,
        unitPriceCents: item.unitPriceCents,
        pricePending: item.pricePending,
        totalCents: itemTotal(item.quantityMilli, item.unitPriceCents),
        position,
      })),
    });
  }

  /** Registra uma linha no histórico da OS (auditoria). */
  private async event(
    tx: Prisma.TransactionClient,
    actor: Actor,
    workOrderId: string,
    type: WorkOrderEventType,
    fromValue: string | null,
    toValue: string | null,
    note: string | null = null,
  ) {
    await recordWorkOrderEvent(tx, actor, workOrderId, type, fromValue, toValue, note);
  }
}

/* -------------------------------------------------------------------- funções de apoio */

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

function sameTime(a: Date | null, b: Date | null): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/**
 * Garantia da OS depois da edição (ou undefined se nada muda).
 * - warrantyEnabled true: os dias são obrigatórios (os enviados ou os que a OS já tinha);
 * - warrantyEnabled false: os dias viram null (mandar dias junto é erro, para não perder
 *   o que a pessoa digitou sem perceber);
 * - sem warrantyEnabled: mandar dias liga a garantia; mandar null desliga.
 */
function warrantyChange(
  current: { warrantyEnabled: boolean; warrantyDays: number | null },
  input: UpdateWorkOrderInput,
): { enabled: boolean; days: number | null } | undefined {
  if (input.warrantyEnabled === undefined && input.warrantyDays === undefined) return undefined;
  const enabled =
    input.warrantyEnabled ??
    (input.warrantyDays !== undefined ? input.warrantyDays !== null : current.warrantyEnabled);
  let days: number | null;
  if (enabled) {
    days = input.warrantyDays !== undefined ? input.warrantyDays : current.warrantyDays;
    if (!days) throw invalid("warrantyDays", "Informe os dias de garantia (1 a 3650).");
  } else {
    if (input.warrantyDays) {
      throw invalid(
        "warrantyDays",
        "Garantia desligada não tem dias. Ligue a garantia ou apague os dias.",
      );
    }
    days = null;
  }
  if (enabled === current.warrantyEnabled && days === current.warrantyDays) return undefined;
  return { enabled, days };
}

function sumItems(items: ResolvedItem[]): number {
  return items.reduce((sum, item) => sum + itemTotal(item.quantityMilli, item.unitPriceCents), 0);
}

/** Ids das OS do mesmo técnico, em aberto, cujo horário cruza com o desta. */
function conflictsWithin(row: ListRow, rows: ListRow[]): string[] {
  if (!row.technician || !row.scheduledStart || !row.scheduledEnd) return [];
  if (!(ACTIVE_STATUSES as readonly string[]).includes(row.status)) return [];
  return rows
    .filter(
      (other) =>
        other.id !== row.id &&
        other.technician?.id === row.technician!.id &&
        (ACTIVE_STATUSES as readonly string[]).includes(other.status) &&
        other.scheduledStart &&
        other.scheduledEnd &&
        overlaps(row.scheduledStart!, row.scheduledEnd!, other.scheduledStart, other.scheduledEnd),
    )
    .map((other) => other.id);
}

/** Início e fim (UTC) do dia local que contém `date`, dado o fuso do navegador. */
function localDay(date: Date, utcOffsetMinutes: number) {
  const local = new Date(date.getTime() + utcOffsetMinutes * 60_000);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const start = new Date(startLocal - utcOffsetMinutes * 60_000);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

/** Chave "AAAA-MM-DD" do dia local de uma data. */
function localKey(date: Date, utcOffsetMinutes: number): string {
  return new Date(date.getTime() + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

/** Série diária do período: OS abertas e concluídas por dia (gráfico do painel). */
function dailySeries(query: SummaryQuery, created: Date[], completed: Date[]) {
  const days = new Map<string, { date: string; created: number; completed: number }>();
  const first = localDay(query.from, query.utcOffsetMinutes).start;
  for (let t = first.getTime(); t < query.to.getTime(); t += 86_400_000) {
    const key = localKey(new Date(t), query.utcOffsetMinutes);
    days.set(key, { date: key, created: 0, completed: 0 });
  }
  for (const date of created) {
    const day = days.get(localKey(date, query.utcOffsetMinutes));
    if (day) day.created += 1;
  }
  for (const date of completed) {
    const day = days.get(localKey(date, query.utcOffsetMinutes));
    if (day) day.completed += 1;
  }
  return [...days.values()];
}
