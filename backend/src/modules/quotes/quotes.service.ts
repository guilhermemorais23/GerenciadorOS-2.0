import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { paginate } from "../../shared/pagination.js";
import { isUniqueViolation, searchTerms } from "../../shared/registry.js";
import { notifyWorkOrderAssigned } from "../notifications/notifications.service.js";
import { formatTicketNumber } from "../tickets/ticket-rules.js";
import {
  equipmentSummarySelect,
  replaceQuoteEquipment,
  replaceWorkOrderEquipment,
  resolveEquipmentIds,
  sameIds,
  sortedSummaries,
} from "../equipment/equipment-links.js";
import { formatMoney } from "../reports/report-data.js";
import { assertTermsFit, createWorkOrderReceivables } from "../finance/receivable-sync.js";
import { recordWorkOrderEvent, type Actor } from "../work-orders/work-order-access.js";
import { formatWorkOrderNumber, nextWorkOrderNumber } from "../work-orders/work-order-number.js";
import {
  fromQuantityMilli,
  itemTotal,
  MANAGEMENT_ROLES,
  toQuantityMilli,
} from "../work-orders/work-order-rules.js";
import {
  canDecideQuote,
  describeQuoteChanges,
  formatQuoteNumber,
  isQuoteEditable,
  sameQuoteItems,
  workOrderTitleFromQuote,
  type QuoteEventType,
} from "./quote-rules.js";
import type {
  ApproveQuoteInput,
  CreateQuoteInput,
  ListQuotesQuery,
  QuoteItemInput,
  UpdateQuoteInput,
} from "./quotes.schemas.js";

/** Campos da lista (sem itens e histórico, que só aparecem no detalhe). */
const listSelect = {
  id: true,
  number: true,
  status: true,
  address: true,
  totalCents: true,
  approvedAt: true,
  rejectedAt: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, archivedAt: true } },
  workOrder: { select: { id: true, number: true, status: true } },
  _count: { select: { items: true } },
} as const satisfies Prisma.QuoteSelect;

const detailSelect = {
  ...listSelect,
  notes: true,
  rejectionReason: true,
  customer: {
    select: {
      id: true,
      name: true,
      phone: true,
      city: true,
      address: true,
      archivedAt: true,
    },
  },
  workOrder: {
    select: {
      id: true,
      number: true,
      status: true,
      scheduledDate: true,
      technician: { select: { id: true, name: true } },
    },
  },
  items: {
    select: {
      id: true,
      kind: true,
      serviceId: true,
      description: true,
      quantityMilli: true,
      unitPriceCents: true,
      totalCents: true,
    },
    orderBy: { position: "asc" },
  },
  events: {
    select: { id: true, type: true, note: true, userName: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
  // Equipamentos do cliente marcados no orçamento (Fase G).
  equipment: { select: { equipment: { select: equipmentSummarySelect } } },
  // Chamado que virou este orçamento (Etapa 5).
  ticket: { select: { id: true, number: true } },
} as const satisfies Prisma.QuoteSelect;

type ListRow = Prisma.QuoteGetPayload<{ select: typeof listSelect }>;

/** Linha da lista no formato da API (códigos prontos, "archived" em vez da data). */
function toListItem<R extends ListRow>(row: R) {
  const { _count, customer, workOrder, ...rest } = row;
  return {
    ...rest,
    code: formatQuoteNumber(row.number),
    itemCount: _count.items,
    customer: { id: customer.id, name: customer.name, archived: customer.archivedAt !== null },
    // OS criada na aprovação (link "OS-00012" no orçamento).
    workOrder: workOrder
      ? {
          id: workOrder.id,
          status: workOrder.status,
          code: formatWorkOrderNumber(workOrder.number),
        }
      : null,
  };
}

/** Item já resolvido (descrição e preço definidos), pronto para gravar. */
type ResolvedItem = {
  kind: string;
  serviceId: string | null;
  description: string;
  quantityMilli: number;
  unitPriceCents: number;
};

/** Erro de campo no mesmo formato do Zod (a tela mostra embaixo do campo). */
function invalid(path: string, message: string) {
  return new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [{ path, message }]);
}

function notFound() {
  return new AppError(404, "QUOTE_NOT_FOUND", "Orçamento não encontrado.");
}

function changedByOther() {
  return new AppError(
    409,
    "QUOTE_CHANGED",
    "O orçamento foi alterado por outra pessoa. Recarregue a página.",
  );
}

/** Mensagem clara para quem tenta mexer num orçamento que já foi decidido. */
function notEditable(status: string, workOrderId?: string | null) {
  if (status === "APPROVED") {
    return new AppError(
      409,
      "QUOTE_ALREADY_APPROVED",
      "Este orçamento já foi aprovado e virou OS. Mudanças agora são feitas na OS (com motivo).",
      workOrderId ? { workOrderId } : undefined,
    );
  }
  return new AppError(409, "QUOTE_REJECTED", "Este orçamento foi recusado e não muda mais.");
}

/** Maior valor que o banco guarda num campo inteiro (centavos): R$ 21.474.836,47. */
const MAX_TOTAL_CENTS = 2_147_483_647;

/**
 * Total do orçamento em centavos. Quantidade e preço máximos juntos passariam do que o banco
 * guarda: aqui vira erro de campo (400) em vez de erro interno (500).
 */
function sumItems(items: readonly ResolvedItem[]): number {
  let sum = 0;
  items.forEach((item, i) => {
    const total = itemTotal(item.quantityMilli, item.unitPriceCents);
    if (total > MAX_TOTAL_CENTS)
      throw invalid(`items.${i}.unitPriceCents`, "Total do item muito alto.");
    sum += total;
  });
  if (sum > MAX_TOTAL_CENTS) throw invalid("items", "Total do orçamento muito alto.");
  return sum;
}

/**
 * Orçamentos (Fase F). Regras centrais:
 * - TODA consulta filtra pela empresa da sessão; orçamento de outra empresa "não existe" (404).
 * - Só a gestão mexe (permissão quotes:write; o técnico não tem quotes:read nem quotes:write).
 * - Rascunho é editável; aprovado e recusado são finais.
 * - Aprovar cria a OS NA MESMA TRANSAÇÃO, com cliente, endereço e itens copiados. A OS nasce
 *   com o orçamento aprovado (itens fixos: mudar só pela gestão, com motivo/aditivo; técnico
 *   não mexe) e guarda o vínculo (WorkOrder.quoteId, único). Dois cliques ao mesmo tempo
 *   criam UMA OS só: a troca de situação só acontece se o orçamento ainda está em rascunho e
 *   igual ao lido (updatedAt), e o banco ainda barra um segundo quoteId igual.
 * - Técnico na aprovação: só com work-orders:assign (plano Equipe). No plano Básico o dono faz.
 */
export class QuotesService {
  constructor(private readonly prisma: PrismaClient) {}

  /* ------------------------------------------------------------------ leitura */

  async list(actor: Actor, query: ListQuotesQuery) {
    const and: Prisma.QuoteWhereInput[] = [{ organizationId: actor.organizationId }];
    const { text } = searchTerms(query.search);
    if (text) {
      // "ORC-00012", "orc 12" ou "12" acham o orçamento número 12.
      const numberMatch = /^(?:orc[\s-]*)?0*(\d{1,9})$/i.exec(text);
      and.push({
        OR: [
          ...(numberMatch ? [{ number: Number(numberMatch[1]) }] : []),
          { customer: { is: { name: { contains: text } } } },
          { address: { contains: text } },
        ],
      });
    }
    if (query.status) and.push({ status: query.status });
    const where = { AND: and };
    const [rows, total, groups] = await this.prisma.$transaction([
      this.prisma.quote.findMany({
        where,
        select: listSelect,
        orderBy: { number: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.quote.count({ where }),
      // Contadores das abas (sem o filtro de situação, com a busca).
      this.prisma.quote.groupBy({
        by: ["status"],
        where: { AND: and.filter((part) => !("status" in part)) },
        _count: { _all: true },
        orderBy: { status: "asc" },
      }),
    ]);
    const counts: Record<string, number> = {};
    for (const group of groups) {
      counts[group.status] = (group._count as { _all: number })._all;
    }
    return { ...paginate(rows.map(toListItem), total, query), counts };
  }

  async get(actor: Actor, id: string) {
    const row = await this.prisma.quote.findFirst({
      where: { id, organizationId: actor.organizationId },
      select: detailSelect,
    });
    if (!row) throw notFound();
    const canWrite = actor.permissions.includes("quotes:write");
    const editable = isQuoteEditable(row.status);
    const base = toListItem(row);
    return {
      ...base,
      customer: {
        id: row.customer.id,
        name: row.customer.name,
        phone: row.customer.phone,
        city: row.customer.city,
        address: row.customer.address,
        archived: row.customer.archivedAt !== null,
      },
      workOrder: row.workOrder
        ? {
            id: row.workOrder.id,
            code: formatWorkOrderNumber(row.workOrder.number),
            status: row.workOrder.status,
            scheduledDate: row.workOrder.scheduledDate,
            technician: row.workOrder.technician,
          }
        : null,
      // A API fala em quantidade normal (1.5); o banco guarda milésimos (1500).
      items: row.items.map(({ quantityMilli, ...item }) => ({
        ...item,
        quantity: fromQuantityMilli(quantityMilli),
      })),
      equipment: sortedSummaries(row.equipment),
      // "Veio do chamado CH-0001" (só para quem vê chamados).
      ticket:
        row.ticket && actor.permissions.includes("tickets:read")
          ? { id: row.ticket.id, code: formatTicketNumber(row.ticket.number) }
          : null,
      // O que ESTE usuário pode fazer (a tela só mostra os botões permitidos).
      permissions: {
        canEdit: canWrite && editable && MANAGEMENT_ROLES.includes(actor.role),
        canApprove: canWrite && canDecideQuote(actor.role, row.status),
        canReject: canWrite && canDecideQuote(actor.role, row.status),
        // Escolher quem vai: só no plano Equipe (work-orders:assign).
        canAssign: actor.permissions.includes("work-orders:assign"),
      },
    };
  }

  /* ------------------------------------------------------------------ criação */

  async create(actor: Actor, input: CreateQuoteInput) {
    this.ensureManagement(actor);
    const orgId = actor.organizationId;
    await this.ensureActiveCustomer(orgId, input.customerId);
    const items = await this.resolveItems(orgId, input.items, new Set());
    const totalCents = sumItems(items);
    const equipmentIds = await resolveEquipmentIds(
      this.prisma,
      orgId,
      input.customerId,
      input.equipmentIds ?? [],
    );
    const created = await this.prisma.$transaction(async (tx) => {
      const number = await nextQuoteNumber(tx, orgId);
      const quote = await tx.quote.create({
        data: {
          organizationId: orgId,
          number,
          customerId: input.customerId,
          address: input.address ?? null,
          notes: input.notes ?? null,
          status: "DRAFT",
          totalCents,
        },
        select: { id: true },
      });
      await writeItems(tx, orgId, quote.id, items);
      await replaceQuoteEquipment(tx, orgId, quote.id, equipmentIds);
      await recordQuoteEvent(tx, actor, quote.id, "CREATED", `Total ${formatMoney(totalCents)}`);
      return quote;
    });
    return this.get(actor, created.id);
  }

  /* ------------------------------------------------------------------ edição */

  async update(actor: Actor, id: string, input: UpdateQuoteInput) {
    this.ensureManagement(actor);
    const orgId = actor.organizationId;
    const current = await this.prisma.quote.findFirst({
      where: { id, organizationId: orgId },
      select: {
        id: true,
        status: true,
        updatedAt: true,
        customerId: true,
        address: true,
        notes: true,
        totalCents: true,
        customer: { select: { name: true } },
        workOrder: { select: { id: true } },
        equipment: { select: { equipmentId: true } },
        items: {
          select: {
            kind: true,
            serviceId: true,
            description: true,
            quantityMilli: true,
            unitPriceCents: true,
          },
          orderBy: { position: "asc" },
        },
      },
    });
    if (!current) throw notFound();
    if (!isQuoteEditable(current.status)) throw notEditable(current.status, current.workOrder?.id);

    const data: Prisma.QuoteUncheckedUpdateInput = {};
    let customerChange: { from: string; to: string } | undefined;
    if (input.customerId !== undefined && input.customerId !== current.customerId) {
      const customer = await this.ensureActiveCustomer(orgId, input.customerId);
      data.customerId = customer.id;
      customerChange = { from: current.customer.name, to: customer.name };
    }
    const addressChanged = input.address !== undefined && input.address !== current.address;
    if (addressChanged) data.address = input.address;
    const notesChanged = input.notes !== undefined && input.notes !== current.notes;
    if (notesChanged) data.notes = input.notes;

    let items: ResolvedItem[] | undefined;
    if (input.items !== undefined) {
      // Serviço já usado no orçamento continua valendo mesmo se foi arquivado depois.
      const known = new Set(current.items.map((i) => i.serviceId).filter(Boolean) as string[]);
      const resolved = await this.resolveItems(orgId, input.items, known);
      if (!sameQuoteItems(resolved, current.items)) {
        items = resolved;
        data.totalCents = sumItems(resolved);
      }
    }

    // Equipamentos (Fase G): validados contra o cliente final; trocar o cliente sem mandar a
    // lista tira os do cliente anterior.
    const currentEquipment = current.equipment.map((link) => link.equipmentId);
    const targetCustomer = (data.customerId as string | undefined) ?? current.customerId;
    let equipmentIds: string[] | undefined;
    if (input.equipmentIds !== undefined) {
      const resolved = await resolveEquipmentIds(
        this.prisma,
        orgId,
        targetCustomer,
        input.equipmentIds,
        targetCustomer === current.customerId ? currentEquipment : [],
      );
      if (!sameIds(resolved, currentEquipment)) equipmentIds = resolved;
    } else if (data.customerId !== undefined && currentEquipment.length > 0) {
      equipmentIds = [];
    }

    const changes = describeQuoteChanges({
      customer: customerChange,
      address: addressChanged,
      notes: notesChanged,
      items: items
        ? {
            from: formatMoney(current.totalCents),
            to: formatMoney(data.totalCents as number),
            count: items.length,
          }
        : undefined,
    });
    if (equipmentIds) changes.push("Equipamentos");
    // Nada mudou (a tela manda o formulário inteiro): não grava nem registra histórico.
    if (changes.length === 0) return this.get(actor, id);

    await this.prisma.$transaction(async (tx) => {
      // Só grava se ainda está em rascunho e igual ao que foi lido: se alguém aprovou ou
      // editou no meio do caminho, esta edição é recusada (409) em vez de passar por cima.
      const result = await tx.quote.updateMany({
        where: { id, organizationId: orgId, status: "DRAFT", updatedAt: current.updatedAt },
        data,
      });
      if (result.count === 0) throw changedByOther();
      if (items) {
        await tx.quoteItem.deleteMany({ where: { quoteId: id, organizationId: orgId } });
        await writeItems(tx, orgId, id, items);
      }
      if (equipmentIds) await replaceQuoteEquipment(tx, orgId, id, equipmentIds);
      await recordQuoteEvent(tx, actor, id, "UPDATED", changes.join(" · "));
    });
    return this.get(actor, id);
  }

  /* ------------------------------------------------------------------ decisão */

  /**
   * Aprova o orçamento e CRIA A OS na mesma transação. Devolve o orçamento (com o link da OS).
   * Exige: rascunho, pelo menos 1 item e cliente ativo. Técnico só com work-orders:assign.
   */
  async approve(actor: Actor, id: string, input: ApproveQuoteInput) {
    this.ensureManagement(actor);
    const orgId = actor.organizationId;
    const quote = await this.prisma.quote.findFirst({
      where: { id, organizationId: orgId },
      select: {
        id: true,
        number: true,
        status: true,
        updatedAt: true,
        customerId: true,
        address: true,
        notes: true,
        totalCents: true,
        workOrder: { select: { id: true } },
        equipment: { select: { equipmentId: true } },
        items: {
          select: {
            kind: true,
            serviceId: true,
            description: true,
            quantityMilli: true,
            unitPriceCents: true,
            totalCents: true,
          },
          orderBy: { position: "asc" },
        },
      },
    });
    if (!quote) throw notFound();
    if (!isQuoteEditable(quote.status)) throw notEditable(quote.status, quote.workOrder?.id);
    if (quote.items.length === 0) {
      throw new AppError(
        409,
        "QUOTE_EMPTY",
        "Inclua pelo menos um item antes de aprovar o orçamento.",
      );
    }
    if (input.technicianId && !actor.permissions.includes("work-orders:assign")) {
      throw new AppError(403, "FORBIDDEN", "Seu plano ou perfil não permite escolher o técnico.");
    }
    const customer = await this.prisma.customer.findFirst({
      where: { id: quote.customerId, organizationId: orgId, archivedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw invalid("customerId", "Cliente arquivado. Reative o cliente para aprovar.");
    }
    const technician = input.technicianId
      ? await this.prisma.technician.findFirst({
          where: { id: input.technicianId, organizationId: orgId, archivedAt: null },
          select: { id: true, name: true },
        })
      : null;
    if (input.technicianId && !technician) {
      throw invalid("technicianId", "Técnico não encontrado ou arquivado.");
    }
    const scheduledDate = input.scheduledDate ?? null;
    assertTermsFit(input.paymentTerms, quote.totalCents);
    const now = new Date();
    // Serviço "principal" da OS (aparece na lista e na agenda): o do primeiro item de serviço.
    const mainServiceId = quote.items.find((i) => i.kind === "SERVICE" && i.serviceId)?.serviceId;

    try {
      await this.prisma.$transaction(async (tx) => {
        // A troca para "aprovado" só vale se ainda está em rascunho e igual ao lido. Clique
        // duplo ou duas pessoas ao mesmo tempo: a segunda cai aqui (409) e nada é criado.
        const result = await tx.quote.updateMany({
          where: { id, organizationId: orgId, status: "DRAFT", updatedAt: quote.updatedAt },
          data: { status: "APPROVED", approvedAt: now },
        });
        if (result.count === 0) throw changedByOther();
        const number = await nextWorkOrderNumber(tx, orgId);
        const status = scheduledDate ? "SCHEDULED" : "OPEN";
        const order = await tx.workOrder.create({
          data: {
            organizationId: orgId,
            number,
            quoteId: id,
            customerId: quote.customerId,
            serviceId: mainServiceId ?? null,
            technicianId: technician?.id ?? null,
            title: workOrderTitleFromQuote(quote.number, quote.items),
            description: quote.notes,
            priority: "MEDIUM",
            address: quote.address,
            status,
            scheduledDate,
            totalCents: quote.totalCents,
            // Itens aprovados e fixos: a OS segue a regra do orçamento aprovado.
            quoteStatus: "APPROVED",
            quoteApprovedAt: now,
            quoteApprovedById: actor.userId,
          },
          select: { id: true, number: true },
        });
        await tx.workOrderItem.createMany({
          data: quote.items.map((item, position) => ({
            organizationId: orgId,
            workOrderId: order.id,
            kind: item.kind,
            serviceId: item.serviceId,
            description: item.description,
            quantityMilli: item.quantityMilli,
            unitPriceCents: item.unitPriceCents,
            pricePending: false,
            totalCents: item.totalCents,
            position,
          })),
        });
        // Os equipamentos do orçamento vão para a OS (Fase G).
        await replaceWorkOrderEquipment(
          tx,
          orgId,
          order.id,
          quote.equipment.map((link) => link.equipmentId),
        );
        const code = formatQuoteNumber(quote.number);
        await recordWorkOrderEvent(
          tx,
          actor,
          order.id,
          "CREATED",
          null,
          status,
          `Criada a partir do orçamento ${code}`,
        );
        await recordWorkOrderEvent(
          tx,
          actor,
          order.id,
          "QUOTE_APPROVED",
          null,
          formatMoney(quote.totalCents),
        );
        // Cobranças da OS pela condição de pagamento escolhida na aprovação (Fase H).
        await createWorkOrderReceivables(tx, orgId, order.id, input.paymentTerms);
        if (technician) {
          await recordWorkOrderEvent(tx, actor, order.id, "ASSIGNED", null, technician.name);
          await notifyWorkOrderAssigned(tx, {
            organizationId: orgId,
            workOrderId: order.id,
            actorUserId: actor.userId,
          });
        }
        await recordQuoteEvent(
          tx,
          actor,
          id,
          "APPROVED",
          `${formatWorkOrderNumber(order.number)} criada · ${formatMoney(quote.totalCents)}`,
        );
      });
    } catch (err) {
      // Última barreira: o banco não aceita duas OS para o mesmo orçamento.
      if (isUniqueViolation(err)) throw changedByOther();
      throw err;
    }
    return this.get(actor, id);
  }

  /** Recusa o orçamento (motivo opcional). Recusado não volta a rascunho. */
  async reject(actor: Actor, id: string, reason: string | null | undefined) {
    this.ensureManagement(actor);
    const orgId = actor.organizationId;
    const quote = await this.prisma.quote.findFirst({
      where: { id, organizationId: orgId },
      select: { status: true, workOrder: { select: { id: true } } },
    });
    if (!quote) throw notFound();
    if (!isQuoteEditable(quote.status)) throw notEditable(quote.status, quote.workOrder?.id);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.quote.updateMany({
        where: { id, organizationId: orgId, status: "DRAFT" },
        data: { status: "REJECTED", rejectedAt: new Date(), rejectionReason: reason ?? null },
      });
      if (result.count === 0) throw changedByOther();
      await recordQuoteEvent(tx, actor, id, "REJECTED", reason ?? null);
    });
    return this.get(actor, id);
  }

  /* ------------------------------------------------------------------ apoio */

  /**
   * Defesa em profundidade: a rota já exige quotes:write (só a gestão tem), mas a regra
   * "orçamento é da gestão" não depende da tabela de permissões continuar assim.
   */
  private ensureManagement(actor: Actor) {
    if (!MANAGEMENT_ROLES.includes(actor.role)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Só o dono, o administrador ou o gestor mexem em orçamentos.",
      );
    }
  }

  private async ensureActiveCustomer(organizationId: string, id: string) {
    const row = await this.prisma.customer.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!row) throw invalid("customerId", "Cliente não encontrado ou arquivado.");
    return row;
  }

  /**
   * Define descrição e preço de cada item:
   * - com serviço: o serviço precisa ser da empresa e estar ativo (ou já estar no orçamento,
   *   se foi arquivado depois); o que faltar (descrição, valor) vem do cadastro — a "sugestão";
   * - material avulso: descrição e valor obrigatórios.
   */
  private async resolveItems(
    organizationId: string,
    items: readonly QuoteItemInput[],
    knownServiceIds: ReadonlySet<string>,
  ): Promise<ResolvedItem[]> {
    const serviceIds = [...new Set(items.map((i) => i.serviceId).filter(Boolean) as string[])];
    const services = serviceIds.length
      ? await this.prisma.service.findMany({
          where: { organizationId, id: { in: serviceIds } },
          select: { id: true, name: true, basePriceCents: true, archivedAt: true },
        })
      : [];
    const byId = new Map(services.map((s) => [s.id, s]));
    return items.map((item, index) => {
      const path = `items.${index}`;
      // O schema já garantiu no máximo 3 casas decimais.
      const quantityMilli = toQuantityMilli(item.quantity)!;
      if (item.serviceId) {
        const service = byId.get(item.serviceId);
        if (!service || (service.archivedAt && !knownServiceIds.has(service.id))) {
          throw invalid(`${path}.serviceId`, "Serviço não encontrado ou arquivado.");
        }
        return {
          kind: item.kind,
          serviceId: service.id,
          description: item.description ?? service.name,
          quantityMilli,
          unitPriceCents: item.unitPriceCents ?? service.basePriceCents,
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
      };
    });
  }
}

/* -------------------------------------------------------------------- funções de apoio */

/** Reserva o próximo número de orçamento da empresa (dentro da transação que cria). */
export async function nextQuoteNumber(tx: Prisma.TransactionClient, organizationId: string) {
  const org = await tx.organization.update({
    where: { id: organizationId },
    data: { quoteSeq: { increment: 1 } },
    select: { quoteSeq: true },
  });
  return org.quoteSeq;
}

async function writeItems(
  tx: Prisma.TransactionClient,
  organizationId: string,
  quoteId: string,
  items: readonly ResolvedItem[],
) {
  if (items.length === 0) return;
  await tx.quoteItem.createMany({
    data: items.map((item, position) => ({
      organizationId,
      quoteId,
      kind: item.kind,
      serviceId: item.serviceId,
      description: item.description,
      quantityMilli: item.quantityMilli,
      unitPriceCents: item.unitPriceCents,
      totalCents: itemTotal(item.quantityMilli, item.unitPriceCents),
      position,
    })),
  });
}

/** Registra uma linha no histórico do orçamento (auditoria; nunca editada). */
async function recordQuoteEvent(
  tx: Prisma.TransactionClient,
  actor: Actor,
  quoteId: string,
  type: QuoteEventType,
  note: string | null,
) {
  await tx.quoteEvent.create({
    data: {
      organizationId: actor.organizationId,
      quoteId,
      userId: actor.userId,
      userName: actor.userName,
      type,
      note,
    },
  });
}
