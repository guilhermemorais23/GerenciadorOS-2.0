import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import type { WorkOrderStatus } from "../../shared/constants.js";
import { localDayKey } from "../../shared/day.js";
import { paginate } from "../../shared/pagination.js";
import { searchTerms } from "../../shared/registry.js";
import { notifyWorkOrderAssigned } from "../notifications/notifications.service.js";
import {
  equipmentSummarySelect,
  replaceWorkOrderEquipment,
  resolveEquipmentIds,
  sameIds,
  sortedSummaries,
} from "../equipment/equipment-links.js";
import { formatContractNumber } from "../contracts/contract-rules.js";
import { formatTicketNumber } from "../tickets/ticket-rules.js";
import {
  recordWorkOrderEvent,
  workOrderScope,
  type Actor,
  type WorkOrderEventType,
} from "./work-order-access.js";
import { onWorkOrderCompleted } from "./work-order-completion.js";
import { formatWorkOrderNumber, nextWorkOrderNumber } from "./work-order-number.js";
import { formatQuoteNumber } from "../quotes/quote-rules.js";
import { formatMoney } from "../reports/report-data.js";
import {
  assertTermsFit,
  cancelWorkOrderReceivables,
  createWorkOrderReceivables,
  dateWorkOrderReceivablesOnCompletion,
  setWorkOrderPaidFlag,
  syncWorkOrderReceivables,
} from "../finance/receivable-sync.js";
import {
  ACTIVE_STATUSES,
  allowedTransitions,
  canApproveQuote,
  canEditItems,
  canReopen,
  canDownloadReport,
  canSetPrices,
  canTransition,
  isQuoteDraft,
  itemsChangeNeedsReason,
  QUOTE_GATED_TARGETS,
  fromQuantityMilli,
  hasScheduledDay,
  isFinalStatus,
  isOverdue,
  itemTotal,
  REOPEN_TARGET,
  scheduledDayOf,
  toQuantityMilli,
} from "./work-order-rules.js";
import type {
  AgendaQuery,
  CreateWorkOrderInput,
  ListWorkOrdersQuery,
  SummaryQuery,
  UpdateWorkOrderInput,
  WorkOrderItemInput,
} from "./work-orders.schemas.js";

/** Máximo de OS lidas para montar a série diária do painel. */
const SUMMARY_MAX_ROWS = 20_000;

/** Campos que a lista devolve (sem itens e histórico, que só aparecem no detalhe). */
const listSelect = {
  id: true,
  number: true,
  title: true,
  priority: true,
  status: true,
  address: true,
  // Dia do atendimento (Fase F). As OS antigas têm só scheduledStart/End (com hora).
  scheduledDate: true,
  scheduledStart: true,
  scheduledEnd: true,
  completedAt: true,
  canceledAt: true,
  totalCents: true,
  // Orçamento: NONE (OS antiga) | DRAFT (rascunho) | APPROVED (aprovado).
  quoteStatus: true,
  // Pagamento (o Financeiro e a lista mostram "pago" / "a receber").
  paymentStatus: true,
  createdAt: true,
  updatedAt: true,
  // Orçamento que gerou a OS (null na OS aberta direto ou antiga).
  quote: { select: { id: true, number: true } },
  customer: { select: { id: true, name: true, archivedAt: true } },
  technician: { select: { id: true, name: true, archivedAt: true } },
  service: { select: { id: true, name: true, archivedAt: true } },
} as const;

const detailSelect = {
  ...listSelect,
  description: true,
  // Equipamentos atendidos (Fase G) e o contrato da preventiva (se veio de um contrato).
  equipment: { select: { equipment: { select: equipmentSummarySelect } } },
  contract: { select: { id: true, number: true, title: true } },
  contractPeriod: true,
  // Chamado que virou esta OS (Etapa 5).
  ticket: { select: { id: true, number: true } },
  quoteApprovedAt: true,
  quoteApprovedBy: { select: { name: true } },
  // Relatório de conclusão (PDF).
  workPerformed: true,
  technicianNotes: true,
  paymentMethod: true,
  paidAt: true,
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
    // Dia marcado já resolvido (o da Fase F ou o dia do início nas OS antigas).
    scheduledDay: scheduledDayOf(row),
    quote: row.quote ? { id: row.quote.id, code: formatQuoteNumber(row.quote.number) } : null,
    overdue: isOverdue(row, now),
    customer: ref(row.customer)!,
    technician: ref(row.technician),
    service: ref(row.service),
  };
}

/**
 * Situação do pagamento é do Financeiro: quem não tem finance:read (o técnico) não recebe
 * nem na resposta da API (esconder só na tela não basta).
 */
function hidePayment<R extends { paymentStatus: string | null }>(actor: Actor, item: R): R {
  return actor.permissions.includes("finance:read") ? item : { ...item, paymentStatus: null };
}

/** Eventos do histórico com valor, forma ou condição de pagamento (só para o Financeiro). */
const PAYMENT_EVENTS = ["PAYMENT_UPDATED", "PAYMENT_TERMS_UPDATED"];
// Eventos de envio do PDF ao cliente: levam o e-mail do cliente, a cópia da gestão e o motivo
// da falha. O técnico não os vê (ver canDownloadReport).
const REPORT_SEND_EVENTS = ["REPORT_SENT", "REPORT_SEND_FAILED"];

/** Erro de campo no mesmo formato do Zod (a tela mostra embaixo do campo). */
function invalid(path: string, message: string) {
  return new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [{ path, message }]);
}

function notFound() {
  return new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
}

// Exportado também para a busca global (detalhe do resultado).
export const STATUS_LABELS: Record<string, string> = {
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
  quantityMilli: number;
  unitPriceCents: number;
  pricePending: boolean;
};

/**
 * Técnico tentando mexer nos itens. O orçamento é da gestão: em OS com orçamento aprovado
 * o código é QUOTE_LOCKED; nas outras (rascunho ou OS antiga), ITEM_LOCKED.
 */
function itemsForbidden(quoteStatus: string) {
  return quoteStatus === "APPROVED"
    ? new AppError(
        403,
        "QUOTE_LOCKED",
        "Orçamento aprovado: o técnico não altera itens. Peça para a gestão ajustar a OS.",
      )
    : new AppError(
        403,
        "ITEM_LOCKED",
        "O técnico não altera itens nem preços. Peça para a gestão ajustar a OS.",
      );
}

/** Agendar, iniciar ou concluir com o orçamento em rascunho. */
function quoteNotApproved(action: string) {
  return new AppError(
    409,
    "QUOTE_NOT_APPROVED",
    `Aprove o orçamento antes de ${action}. Enquanto ele está em rascunho, a OS só pode ser editada pela gestão, atribuída ou cancelada.`,
  );
}

/** Itens iguais (mesma ordem, tipo, descrição, quantidade e preço)? */
function sameItems(a: readonly ResolvedItem[], b: readonly StoredItem[]) {
  const key = (i: {
    kind: string;
    serviceId: string | null;
    description: string;
    quantityMilli: number;
    unitPriceCents: number;
    pricePending: boolean;
  }) => [i.kind, i.serviceId, i.description, i.quantityMilli, i.unitPriceCents, i.pricePending];
  return a.length === b.length && JSON.stringify(a.map(key)) === JSON.stringify(b.map(key));
}

/**
 * Ordens de serviço. Regras centrais:
 * - TODA consulta filtra pela empresa da sessão; OS de outra empresa "não existe" (404).
 * - Técnico (papel TECHNICIAN) só enxerga e atua nas OS atribuídas a ele (filtro no banco,
 *   não na tela) e só no andamento: status permitidos, descrição, serviço realizado e
 *   observações. Itens e preços são da gestão (orçamento).
 * - Orçamento antes da execução (quoteStatus): em rascunho a OS não agenda, não inicia e
 *   não conclui; aprovar é da gestão; depois de aprovado, mudar itens exige motivo.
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
      // Mesma regra do isOverdue: dia marcado já passou (Fase F) ou, nas OS antigas, o
      // horário de término.
      and.push({
        status: { in: [...ACTIVE_STATUSES] },
        OR: [
          { scheduledDate: { lt: localDayKey(now, query.utcOffsetMinutes) } },
          { scheduledDate: null, scheduledEnd: { lt: now } },
        ],
      });
    }
    if (query.priority) and.push({ priority: query.priority });
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.technicianId) and.push({ technicianId: query.technicianId });
    if (query.from || query.to) {
      const range = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lt: query.to } : {}),
      };
      // Mesmo período em dias ("AAAA-MM-DD") para a data sem hora da Fase F.
      const dayRange = {
        ...(query.from ? { gte: localDayKey(query.from, query.utcOffsetMinutes) } : {}),
        ...(query.to ? { lt: localDayKey(query.to, query.utcOffsetMinutes) } : {}),
      };
      // Período: o dia marcado da OS (ou o início, nas antigas); sem data, a de abertura.
      and.push({
        OR: [
          { scheduledDate: dayRange },
          { scheduledDate: null, scheduledStart: range },
          { scheduledDate: null, scheduledStart: null, createdAt: range },
        ],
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
      rows.map((row) => hidePayment(actor, toListItem(row, now))),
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
    const { reports, quoteApprovedBy, equipment, contract, ticket, ...rest } = row;
    const latestReport = reports[0] ?? null;
    const management = canEditItems(actor.role);
    const seesFinance = actor.permissions.includes("finance:read");
    return {
      ...hidePayment(actor, toListItem(rest, new Date())),
      // Pagamento (forma, dia e as linhas do histórico): só para quem vê o Financeiro.
      paymentMethod: seesFinance ? row.paymentMethod : null,
      paidAt: seesFinance ? row.paidAt : null,
      events: row.events.filter(
        (event) =>
          (seesFinance || !PAYMENT_EVENTS.includes(event.type)) &&
          (canDownloadReport(actor.role) || !REPORT_SEND_EVENTS.includes(event.type)),
      ),
      equipment: sortedSummaries(equipment),
      // Preventiva gerada por contrato: o vínculo (código CT-0001) e o período.
      // Só para quem vê contratos (o técnico não vê nem o código do contrato).
      contract:
        contract && actor.permissions.includes("contracts:read")
          ? { id: contract.id, code: formatContractNumber(contract.number), title: contract.title }
          : null,
      // "Veio do chamado CH-0001" (só para quem vê chamados).
      ticket:
        ticket && actor.permissions.includes("tickets:read")
          ? { id: ticket.id, code: formatTicketNumber(ticket.number) }
          : null,
      // Nome de quem aprovou o orçamento (null em rascunho e nas OS antigas).
      quoteApprovedBy: quoteApprovedBy?.name ?? null,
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
        // Itens: só a gestão (em qualquer situação do orçamento).
        canEditItems: canWrite && !final && management,
        // Aprovar o orçamento: gestão, OS em aberto e orçamento em rascunho.
        canApproveQuote: canWrite && !final && canApproveQuote(actor.role, row.quoteStatus),
        // Mudar itens de orçamento aprovado pede motivo (itemsChangeReason).
        itemsChangeNeedsReason: itemsChangeNeedsReason(
          row.quoteStatus,
          row.items.length > 0 || (await this.hadItemsBefore(actor.organizationId, row.id)),
        ),
        canReopen: canWrite && canReopen(actor.role, row.status),
        // Fotos e assinatura: quem edita a OS (técnico nas dele), enquanto não concluída.
        canCollect: canWrite && !final,
        // Envio do PDF ao cliente: só a gestão (técnico e financeiro só consultam e baixam).
        canSendReport:
          canWrite &&
          canSetPrices(actor.role) &&
          row.status === "COMPLETED" &&
          latestReport?.status === "READY",
        // Baixar o PDF e ver o histórico de envios: o técnico não (o PDF mostra pagamento).
        canDownloadReport: canDownloadReport(actor.role),
        canRegenerateReport:
          canWrite && row.status === "COMPLETED" && latestReport?.status !== "READY",
        // Técnico edita só itens e descrição; a gestão edita tudo.
        canEditAll: canWrite && !final && !isTechnician,
        canAssign: this.canAssign(actor) && !final && !isTechnician,
        transitions: canWrite
          ? allowedTransitions(row.status, {
              isTechnician,
              hasSchedule: hasScheduledDay(row),
              quoteDraft: isQuoteDraft(row.quoteStatus),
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
    // A OS direta nasce com o orçamento aprovado por quem abriu: aprovar é da gestão.
    // Defesa em profundidade: hoje só a gestão chega aqui (o técnico foi barrado acima e o
    // financeiro não tem work-orders:write), mas a regra não depende disso.
    if (!canEditItems(actor.role)) {
      throw new AppError(403, "FORBIDDEN", "Só o dono, o administrador ou o gestor abrem OS.");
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
    // Equipamentos: do mesmo cliente, ativos (opcional).
    const equipmentIds = await resolveEquipmentIds(
      this.prisma,
      orgId,
      input.customerId,
      input.equipmentIds ?? [],
    );

    // Sem itens e com serviço escolhido: o serviço entra como primeiro item, com o preço
    // sugerido do cadastro.
    const rawItems: WorkOrderItemInput[] =
      input.items.length === 0 && service
        ? [{ kind: "SERVICE", serviceId: service.id, quantity: 1 }]
        : input.items;
    const items = await this.resolveItems(actor, rawItems, []);
    // OS direta = orçamento aprovado na hora, mas pode nascer SEM itens (total zero, sem
    // cobranças; os itens entram depois). Havendo itens, nenhum pode estar com preço a definir.
    if (items.length > 0) assertQuoteApprovable(items);

    const scheduledDate = input.scheduledDate ?? null;
    const status: WorkOrderStatus = scheduledDate ? "SCHEDULED" : "OPEN";
    const totalCents = sumItems(items);
    // Condição de pagamento (Fase H): conferida antes de gravar (ex.: entrada maior que o total).
    assertTermsFit(input.paymentTerms, totalCents);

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
          scheduledDate,
          totalCents,
          quoteStatus: "APPROVED",
          quoteApprovedAt: new Date(),
          quoteApprovedById: actor.userId,
        },
        select: { id: true },
      });
      await this.writeItems(tx, orgId, order.id, items);
      await replaceWorkOrderEquipment(tx, orgId, order.id, equipmentIds);
      await this.event(tx, actor, order.id, "CREATED", null, status);
      await this.event(tx, actor, order.id, "QUOTE_APPROVED", null, formatMoney(totalCents));
      // Cobranças pela condição de pagamento (à vista se não veio).
      await createWorkOrderReceivables(tx, orgId, order.id, input.paymentTerms);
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

    return this.get(actor, created.id);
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
        scheduledDate: true,
        scheduledStart: true,
        totalCents: true,
        quoteStatus: true,
        technician: { select: { name: true } },
        equipment: { select: { equipmentId: true } },
        items: {
          select: {
            id: true,
            kind: true,
            serviceId: true,
            description: true,
            quantityMilli: true,
            unitPriceCents: true,
            pricePending: true,
          },
          orderBy: { position: "asc" },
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
      // Técnico: descrição e o que preenche em campo (serviço realizado e observações).
      // Itens e preços são do orçamento (gestão), em qualquer OS.
      if (input.items !== undefined) throw itemsForbidden(current.quoteStatus);
      const allowed = ["description", "workPerformed", "technicianNotes"];
      const blocked = Object.keys(input).filter((key) => !allowed.includes(key));
      if (blocked.length > 0) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Técnico pode alterar só a descrição, o serviço realizado e as observações. Fale com o gestor para o resto.",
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
    };
    for (const [key, value] of Object.entries(texts) as [keyof typeof texts, string | null][]) {
      if (value !== undefined && value !== current[key]) {
        Object.assign(data, { [key]: value });
        changedOther = true;
      }
    }
    // Situação do pagamento (Fase H): derivada das parcelas. Marcar "Pago" pela OS dá baixa
    // em todas as parcelas abertas; "A receber" desfaz as baixas (ver setWorkOrderPaidFlag).
    // Dar baixa é do financeiro: exige finance:write.
    const paidFlag = input.paymentStatus === undefined ? undefined : input.paymentStatus === "PAID";
    const currentlyPaid = current.paymentStatus === "PAID";
    const wantsPaymentChange =
      paidFlag !== undefined &&
      (paidFlag !== currentlyPaid || (!paidFlag && current.paymentStatus === "PARTIAL"));
    if (wantsPaymentChange && !actor.permissions.includes("finance:write")) {
      throw new AppError(403, "FORBIDDEN", "Seu perfil não dá baixa em pagamentos.");
    }

    const warranty = warrantyChange(current, input);
    if (warranty) {
      data.warrantyEnabled = warranty.enabled;
      data.warrantyDays = warranty.days;
      changedOther = true;
    }

    if (input.serviceId !== undefined && input.serviceId !== current.serviceId) {
      const service = input.serviceId
        ? await this.ensureActiveService(orgId, input.serviceId)
        : null;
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

    // Data do atendimento (só o dia). Marcar data numa OS aberta a torna "Agendada"; tirar a
    // data de uma agendada a devolve para "Aberta". OS antiga (com hora): mandar o MESMO dia
    // dela não muda nada (a tela de edição manda o formulário inteiro); outro dia troca o
    // agendamento antigo pela data nova, sem hora.
    const currentDay = scheduledDayOf(current);
    let schedule: { from: string | null; to: string | null } | undefined;
    if (input.scheduledDate !== undefined && input.scheduledDate !== currentDay) {
      schedule = { from: currentDay, to: input.scheduledDate };
      data.scheduledDate = input.scheduledDate;
      data.scheduledStart = null;
      data.scheduledEnd = null;
    }
    // Orçamento em rascunho (OS antiga): não marca data (tirar a data continua permitido).
    if (schedule?.to && isQuoteDraft(current.quoteStatus)) {
      throw quoteNotApproved("agendar a OS");
    }
    // Equipamentos (Fase G): lista nova validada contra o cliente final da OS. Trocar o
    // cliente sem mandar a lista tira os equipamentos do cliente anterior.
    const currentEquipment = current.equipment.map((link) => link.equipmentId);
    const targetCustomer = (data.customerId as string | undefined) ?? current.customerId;
    let equipmentIds: string[] | undefined;
    if (input.equipmentIds !== undefined) {
      const resolved = await resolveEquipmentIds(
        this.prisma,
        orgId,
        targetCustomer,
        input.equipmentIds,
        // Já vinculado e arquivado depois continua valendo (só no mesmo cliente).
        targetCustomer === current.customerId ? currentEquipment : [],
      );
      if (!sameIds(resolved, currentEquipment)) equipmentIds = resolved;
    } else if (data.customerId !== undefined && currentEquipment.length > 0) {
      equipmentIds = [];
    }
    if (equipmentIds) changedOther = true;

    let nextStatus: WorkOrderStatus | undefined;
    if (schedule?.to && current.status === "OPEN") nextStatus = "SCHEDULED";
    if (schedule && !schedule.to && current.status === "SCHEDULED") nextStatus = "OPEN";
    if (nextStatus) data.status = nextStatus;

    let items: ResolvedItem[] | undefined;
    // Aditivo: itens de orçamento aprovado mudaram (motivo obrigatório, evento no histórico).
    let amendment: { from: string; to: string; reason: string | null } | undefined;
    // 1º preenchimento: OS aprovada que nunca teve item e agora recebe os primeiros.
    let firstFill = false;
    if (input.items !== undefined) {
      const resolved = await this.resolveItems(actor, input.items, current.items);
      // Lista igual à gravada (a tela manda o formulário inteiro): nada muda nos itens.
      if (!sameItems(resolved, current.items)) {
        items = resolved;
        data.totalCents = sumItems(items);
        // "Já teve itens" vale mesmo com a lista vazia agora (senão bastaria esvaziar a OS
        // com motivo e recolocar os itens sem motivo).
        const hadItems = current.items.length > 0 || (await this.hadItemsBefore(orgId, id));
        firstFill = current.quoteStatus === "APPROVED" && !hadItems && items.length > 0;
        if (firstFill) {
          // Preenchimento inicial: sem motivo, mas fica no histórico (R$ 0 -> R$ X).
          amendment = {
            from: formatMoney(current.totalCents),
            to: formatMoney(data.totalCents),
            reason: input.itemsChangeReason ?? null,
          };
        } else if (itemsChangeNeedsReason(current.quoteStatus, hadItems)) {
          if (!input.itemsChangeReason) {
            throw invalid(
              "itemsChangeReason",
              "O orçamento já foi aprovado: explique o motivo da mudança nos itens.",
            );
          }
          amendment = {
            from: formatMoney(current.totalCents),
            to: formatMoney(data.totalCents),
            reason: input.itemsChangeReason,
          };
        }
      }
    }

    // Nada mudou (ex.: a tela mandou o formulário inteiro igual ao gravado): não grava nem
    // registra histórico. Sem isso o updateMany vazio contaria 0 e daria WORK_ORDER_CHANGED.
    if (Object.keys(data).length === 0 && !equipmentIds && !wantsPaymentChange) {
      return this.get(actor, id);
    }
    // Só os equipamentos mudaram: toca o updatedAt para o updateMany conferir a OS.
    if (Object.keys(data).length === 0) data.updatedAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      // Atualiza só se ainda está no mesmo status: se alguém concluiu a OS no meio do
      // caminho, esta edição é recusada em vez de mexer numa OS já fechada.
      const result = await tx.workOrder.updateMany({
        // O escopo de novo: se a OS foi reatribuída no meio do caminho, o técnico
        // antigo não grava mais nela. O estado do orçamento também: se alguém aprovou entre
        // a leitura e a gravação, a edição "de rascunho" (itens sem motivo) não passa por
        // cima do orçamento aprovado — dá 409 e a tela recarrega.
        where: {
          AND: [
            this.scope(actor),
            { id, status: current.status, quoteStatus: current.quoteStatus },
            // Perdeu a corrida do 1º preenchimento (alguém pôs itens no meio): 409 abaixo.
            ...(firstFill ? [{ items: { none: {} } }] : []),
          ],
        },
        data,
      });
      if (result.count === 0) {
        throw new AppError(
          409,
          "WORK_ORDER_CHANGED",
          "A OS foi alterada por outra pessoa. Recarregue a página.",
        );
      }
      // Cliente corrigido: as cobranças da OS vão junto (senão cobrariam a pessoa errada).
      if (data.customerId !== undefined) {
        await tx.receivable.updateMany({
          where: { organizationId: orgId, workOrderId: id },
          data: { customerId: data.customerId as string },
        });
      }
      if (items) {
        await tx.workOrderItem.deleteMany({ where: { workOrderId: id, organizationId: orgId } });
        await this.writeItems(tx, orgId, id, items);
        // Total mudou (aditivo): as cobranças acompanham (recalcula, ajuste ou crédito).
        if (data.totalCents !== undefined && data.totalCents !== current.totalCents) {
          await syncWorkOrderReceivables(tx, orgId, id);
        }
      }
      if (equipmentIds) await replaceWorkOrderEquipment(tx, orgId, id, equipmentIds);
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
        // Dias "AAAA-MM-DD" (a tela mostra "10/12/2026").
        await this.event(tx, actor, id, "RESCHEDULED", schedule.from, schedule.to);
      }
      if (nextStatus) {
        await this.event(tx, actor, id, "STATUS_CHANGED", current.status, nextStatus);
      }
      if (amendment) {
        // Resumo curto: total antes -> depois; o motivo vai na nota.
        await this.event(
          tx,
          actor,
          id,
          "QUOTE_AMENDED",
          amendment.from,
          amendment.to,
          amendment.reason,
        );
      }
      // Pagamento mudou pela tela da OS: mesma linha de histórico do Financeiro (antes/depois).
      if (wantsPaymentChange && paidFlag !== undefined) {
        const method =
          (data.paymentMethod as string | null | undefined) ?? current.paymentMethod ?? null;
        const changed = await setWorkOrderPaidFlag(tx, actor, id, paidFlag, method);
        if (changed) {
          const after = await tx.workOrder.findFirstOrThrow({
            where: { id, organizationId: orgId },
            select: { paymentStatus: true },
          });
          const label = (status: string | null) =>
            status === "PAID" ? "Pago" : status === "PARTIAL" ? "Parcial" : "A receber";
          await this.event(
            tx,
            actor,
            id,
            "PAYMENT_UPDATED",
            label(current.paymentStatus),
            label(after.paymentStatus),
            method,
          );
        }
      }
      if (changedOther || items) await this.event(tx, actor, id, "UPDATED", null, null);
    });

    return this.get(actor, id);
  }

  /* ------------------------------------------------------------------ status */

  async changeStatus(actor: Actor, id: string, status: WorkOrderStatus) {
    const orgId = actor.organizationId;
    const current = await this.prisma.workOrder.findFirst({
      where: { AND: [this.scope(actor), { id }] },
      select: {
        id: true,
        status: true,
        scheduledDate: true,
        scheduledStart: true,
        quoteStatus: true,
      },
    });
    if (!current) throw notFound();
    // Orçamento em rascunho: agendar, iniciar, pausar e concluir esperam a aprovação
    // (mensagem clara antes da regra geral de transição). Cancelar continua permitido.
    if (
      isQuoteDraft(current.quoteStatus) &&
      current.status !== status &&
      QUOTE_GATED_TARGETS.includes(status)
    ) {
      const action =
        status === "COMPLETED"
          ? "concluir a OS"
          : status === "SCHEDULED"
            ? "agendar a OS"
            : "iniciar a OS";
      throw quoteNotApproved(action);
    }
    const options = {
      isTechnician: this.isTechnician(actor),
      hasSchedule: hasScheduledDay(current),
    };
    if (!canTransition(current.status, status, options)) {
      const from = STATUS_LABELS[current.status] ?? current.status;
      const to = STATUS_LABELS[status] ?? status;
      const reason =
        status === "SCHEDULED" && !options.hasSchedule && current.status !== status
          ? " Marque a data do atendimento primeiro."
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
      data.scheduledDate = null;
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
      // Cobranças (Fase H): cancelada -> parcelas abertas canceladas; concluída -> o "vence
      // na conclusão" vira data.
      if (status === "CANCELED") await cancelWorkOrderReceivables(tx, orgId, id);
      if (status === "COMPLETED") await dateWorkOrderReceivablesOnCompletion(tx, orgId, id, now);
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

  /* ------------------------------------------------------------------ orçamento */

  /**
   * Aprova o orçamento (rascunho -> aprovado). Só a gestão. Exige pelo menos 1 item e
   * nenhum preço a definir. Grava a data, quem aprovou e o evento QUOTE_APPROVED.
   * Aprovar de novo (ou OS antiga, sem orçamento): 409.
   */
  async approveQuote(actor: Actor, id: string) {
    const orgId = actor.organizationId;
    const current = await this.prisma.workOrder.findFirst({
      where: { AND: [this.scope(actor), { id }] },
      select: {
        id: true,
        status: true,
        quoteStatus: true,
        totalCents: true,
        items: { select: { pricePending: true } },
      },
    });
    if (!current) throw notFound();
    if (!canEditItems(actor.role)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Só o dono, o administrador ou o gestor aprovam o orçamento.",
      );
    }
    if (isFinalStatus(current.status)) {
      throw new AppError(
        409,
        "WORK_ORDER_LOCKED",
        `OS ${STATUS_LABELS[current.status]?.toLowerCase()} não pode mais ser alterada.`,
      );
    }
    if (current.quoteStatus === "APPROVED") {
      throw new AppError(409, "QUOTE_ALREADY_APPROVED", "O orçamento desta OS já foi aprovado.");
    }
    if (current.quoteStatus !== "DRAFT") {
      throw new AppError(
        409,
        "QUOTE_NOT_DRAFT",
        "Esta OS é de antes do orçamento e não precisa de aprovação.",
      );
    }
    // Conferência rápida antes de abrir a transação (erro claro sem custo de escrita).
    assertQuoteApprovable(current.items);
    await this.prisma.$transaction(async (tx) => {
      // Relê itens e total DENTRO da transação: se alguém mudou os itens entre a leitura
      // de cima e aqui, a aprovação vale para o que está gravado agora (e não para a
      // lista antiga). A regra e o total do evento usam estes dados relidos.
      const fresh = await tx.workOrder.findFirst({
        where: { AND: [this.scope(actor), { id, organizationId: orgId }] },
        select: {
          quoteStatus: true,
          totalCents: true,
          updatedAt: true,
          items: { select: { pricePending: true } },
        },
      });
      if (!fresh) throw notFound();
      if (fresh.quoteStatus !== "DRAFT") {
        throw new AppError(409, "QUOTE_ALREADY_APPROVED", "O orçamento desta OS já foi aprovado.");
      }
      assertQuoteApprovable(fresh.items);
      // Só aprova se ainda está em rascunho (dois cliques aprovam uma vez só) e se a OS
      // não mudou desde a releitura (updatedAt igual): outra edição no meio dá 409.
      const result = await tx.workOrder.updateMany({
        where: {
          AND: [
            this.scope(actor),
            { id, organizationId: orgId, quoteStatus: "DRAFT", updatedAt: fresh.updatedAt },
          ],
        },
        data: {
          quoteStatus: "APPROVED",
          quoteApprovedAt: new Date(),
          quoteApprovedById: actor.userId,
        },
      });
      if (result.count === 0) {
        throw new AppError(
          409,
          "WORK_ORDER_CHANGED",
          "A OS foi alterada por outra pessoa. Recarregue a página.",
        );
      }
      await this.event(tx, actor, id, "QUOTE_APPROVED", null, formatMoney(fresh.totalCents));
      // Aprovado: nascem as cobranças (pela condição guardada no rascunho, ou à vista).
      await syncWorkOrderReceivables(tx, orgId, id);
    });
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

  /**
   * OS com data marcada no período (sem as canceladas), em ordem de dia. Sem horário: a tela
   * mostra a lista de cada dia. OS antigas (com hora) entram pelo dia do início.
   */
  async agenda(actor: Actor, query: AgendaQuery) {
    const fromDay = localDayKey(query.from, query.utcOffsetMinutes);
    const toDay = localDayKey(query.to, query.utcOffsetMinutes);
    const rows = await this.prisma.workOrder.findMany({
      where: {
        AND: [
          this.scope(actor),
          {
            status: { not: "CANCELED" },
            ...(query.technicianId ? { technicianId: query.technicianId } : {}),
            OR: [
              { scheduledDate: { gte: fromDay, lt: toDay } },
              { scheduledDate: null, scheduledStart: { gte: query.from, lt: query.to } },
            ],
          },
        ],
      },
      select: listSelect,
      orderBy: [{ scheduledDate: "asc" }, { scheduledStart: "asc" }, { number: "asc" }],
      take: 500,
    });
    const now = new Date();
    return {
      data: rows.map((row) => ({
        ...hidePayment(actor, toListItem(row, now)),
        // Dia da OS no fuso de quem pediu (OS antiga com hora cai no dia local do início).
        scheduledDay: scheduledDayOf(row, query.utcOffsetMinutes),
      })),
    };
  }

  /* ------------------------------------------------------------------ painel */

  async summary(actor: Actor, query: SummaryQuery) {
    const scope = this.scope(actor);
    const now = new Date();
    const period = { gte: query.from, lt: query.to };
    const today = localDay(now, query.utcOffsetMinutes);
    const todayKey = localDayKey(now, query.utcOffsetMinutes);
    const [byStatus, overdue, completedInPeriod, createdInPeriod, upcoming, unassigned] =
      await this.prisma.$transaction([
        this.prisma.workOrder.groupBy({
          by: ["status"],
          where: scope,
          _count: { _all: true },
          orderBy: { status: "asc" },
        }),
        // Atrasadas: mesma regra do isOverdue (dia passado; nas antigas, término passado).
        this.prisma.workOrder.count({
          where: {
            AND: [
              scope,
              {
                status: { in: [...ACTIVE_STATUSES] },
                OR: [
                  { scheduledDate: { lt: todayKey } },
                  { scheduledDate: null, scheduledEnd: { lt: now } },
                ],
              },
            ],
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
        // "Para hoje": OS ainda não iniciadas (ou paradas) com o atendimento marcado hoje.
        this.prisma.workOrder.count({
          where: {
            AND: [
              scope,
              {
                status: { in: ["OPEN", "SCHEDULED", "WAITING"] },
                OR: [
                  { scheduledDate: todayKey },
                  { scheduledDate: null, scheduledStart: { gte: today.start, lt: today.end } },
                ],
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
    const todayKey = localDayKey(new Date(), query.utcOffsetMinutes);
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
          OR: [
            { scheduledDate: todayKey },
            { scheduledDate: null, scheduledStart: { gte: start, lt: end } },
          ],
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
   * Define descrição e preço de cada item. Só a GESTÃO chega aqui (o técnico não edita
   * itens; ver update). Regras:
   * - Item que já estava na OS (id conhecido): mantém o serviço de origem gravado, mesmo
   *   que ele tenha sido arquivado depois; descrição, quantidade e valor são os enviados.
   *   Sem valor: mantém o gravado. Item antigo com preço "a definir" (pricePending, dado de
   *   antes do orçamento) continua pendente até a gestão informar o valor.
   * - Item novo com serviço: o serviço precisa estar ativo; o que faltar (descrição,
   *   valor) é copiado do cadastro — é a "sugestão".
   * - Item avulso (material): descrição e valor obrigatórios.
   */
  private async resolveItems(
    actor: Actor,
    items: WorkOrderItemInput[],
    existing: StoredItem[],
  ): Promise<ResolvedItem[]> {
    const organizationId = actor.organizationId;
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

    return items.map((item, index) => {
      const path = `items.${index}`;
      // O schema já garantiu no máximo 3 casas decimais.
      const quantityMilli = toQuantityMilli(item.quantity)!;
      if (item.id) {
        const stored = existingById.get(item.id);
        if (!stored || seen.has(item.id)) throw invalid(path, "Item não pertence a esta OS.");
        seen.add(item.id);
        if (!item.description) throw invalid(`${path}.description`, "Informe a descrição.");
        let unitPriceCents = stored.unitPriceCents;
        let pricePending = stored.pricePending;
        if (item.unitPriceCents !== undefined) {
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

  /**
   * A OS já teve itens antes (mesmo estando vazia agora)? Sinal confiável: todo esvaziamento
   * e todo preenchimento de OS aprovada gravam um evento QUOTE_AMENDED. OS vinda de
   * orçamento ou serviço nasce com itens, então só fica vazia por um aditivo (com evento).
   */
  private async hadItemsBefore(organizationId: string, workOrderId: string) {
    const count = await this.prisma.workOrderEvent.count({
      where: { organizationId, workOrderId, type: "QUOTE_AMENDED" },
    });
    return count > 0;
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

/** Orçamento só é aprovado com pelo menos 1 item e nenhum preço a definir (409). */
function assertQuoteApprovable(items: readonly { pricePending: boolean }[]) {
  if (items.length === 0) {
    throw new AppError(
      409,
      "QUOTE_EMPTY",
      "Inclua pelo menos um item antes de aprovar o orçamento.",
    );
  }
  if (items.some((item) => item.pricePending)) {
    throw new AppError(
      409,
      "PRICE_PENDING",
      "Há item com preço a definir. Informe o valor antes de aprovar o orçamento.",
    );
  }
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

/** Início e fim (UTC) do dia local que contém `date`, dado o fuso do navegador. */
function localDay(date: Date, utcOffsetMinutes: number) {
  const local = new Date(date.getTime() + utcOffsetMinutes * 60_000);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const start = new Date(startLocal - utcOffsetMinutes * 60_000);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

/** Série diária do período: OS abertas e concluídas por dia (gráfico do painel). */
function dailySeries(query: SummaryQuery, created: Date[], completed: Date[]) {
  const days = new Map<string, { date: string; created: number; completed: number }>();
  const first = localDay(query.from, query.utcOffsetMinutes).start;
  for (let t = first.getTime(); t < query.to.getTime(); t += 86_400_000) {
    const key = localDayKey(new Date(t), query.utcOffsetMinutes);
    days.set(key, { date: key, created: 0, completed: 0 });
  }
  for (const date of created) {
    const day = days.get(localDayKey(date, query.utcOffsetMinutes));
    if (day) day.created += 1;
  }
  for (const date of completed) {
    const day = days.get(localDayKey(date, query.utcOffsetMinutes));
    if (day) day.completed += 1;
  }
  return [...days.values()];
}
