import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { paginate } from "../../shared/pagination.js";
import { isUniqueViolation, searchTerms } from "../../shared/registry.js";
import { equipmentSummarySelect, toEquipmentSummary } from "../equipment/equipment-links.js";
import { notifyTicketUrgent } from "../notifications/notifications.service.js";
import { formatQuoteNumber } from "../quotes/quote-rules.js";
import { nextQuoteNumber } from "../quotes/quotes.service.js";
import { formatMoney } from "../reports/report-data.js";
import { assertTermsFit, createWorkOrderReceivables } from "../finance/receivable-sync.js";
import type { PaymentTermsInput } from "../finance/receivable-rules.js";
import { recordWorkOrderEvent, type Actor } from "../work-orders/work-order-access.js";
import { formatWorkOrderNumber, nextWorkOrderNumber } from "../work-orders/work-order-number.js";
import { MANAGEMENT_ROLES } from "../work-orders/work-order-rules.js";
import {
  formatTicketNumber,
  isTicketOpen,
  parseTicketNumber,
  TICKET_CHANNEL_LABELS,
  TICKET_STATUSES,
  TICKET_URGENCY_LABELS,
  titleFromDescription,
  URGENCY_TO_PRIORITY,
  urgencyRank,
  type TicketChannel,
  type TicketStatus,
  type TicketUrgency,
} from "./ticket-rules.js";
import type { CreateTicketInput, ListTicketsQuery, UpdateTicketInput } from "./tickets.schemas.js";

const listSelect = {
  id: true,
  number: true,
  customerId: true,
  contactName: true,
  contactPhone: true,
  address: true,
  description: true,
  urgency: true,
  channel: true,
  status: true,
  cancelReason: true,
  convertedAt: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, phone: true, archivedAt: true } },
  equipment: { select: equipmentSummarySelect },
  quote: { select: { id: true, number: true } },
  workOrder: { select: { id: true, number: true } },
} as const satisfies Prisma.TicketSelect;

type ListRow = Prisma.TicketGetPayload<{ select: typeof listSelect }>;

function toItem(row: ListRow) {
  return {
    ...row,
    code: formatTicketNumber(row.number),
    // Nome para mostrar: o do cadastro ou o avulso.
    requesterName: row.customer?.name ?? row.contactName ?? "",
    equipment: row.equipment ? toEquipmentSummary(row.equipment) : null,
    quote: row.quote ? { id: row.quote.id, code: formatQuoteNumber(row.quote.number) } : null,
    workOrder: row.workOrder
      ? { id: row.workOrder.id, code: formatWorkOrderNumber(row.workOrder.number) }
      : null,
  };
}

function notFound() {
  return new AppError(404, "TICKET_NOT_FOUND", "Chamado não encontrado.");
}

function invalid(path: string, message: string) {
  return new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [{ path, message }]);
}

function closed(status: string) {
  return new AppError(
    409,
    "TICKET_CLOSED",
    status === "CONVERTED"
      ? "Este chamado já foi convertido."
      : "Este chamado foi cancelado e não pode mais mudar.",
  );
}

/**
 * Chamados (Etapa 5): a caixa de entrada dos pedidos dos clientes. Regras:
 * - TODA consulta filtra pela empresa da sessão; de outra empresa = 404.
 * - tickets:read / tickets:write (papel ∩ plano): a gestão lê e escreve; o técnico e o
 *   financeiro não têm (403 na API).
 * - Vira orçamento OU OS, uma vez só (idempotente: clique duplo e corrida devolvem o mesmo).
 */
export class TicketsService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(actor: Actor, query: ListTicketsQuery) {
    const orgId = actor.organizationId;
    const and: Prisma.TicketWhereInput[] = [{ organizationId: orgId }];
    const { text, digits } = searchTerms(query.search);
    if (text) {
      const number = parseTicketNumber(text) ?? (/^\d{1,9}$/.test(text) ? Number(text) : null);
      and.push({
        OR: [
          ...(number !== null ? [{ number }] : []),
          { description: { contains: text } },
          { contactName: { contains: text } },
          { customer: { is: { name: { contains: text } } } },
          ...(digits.length >= 4 ? [{ contactPhone: { contains: digits } }] : []),
        ],
      });
    }
    const filtered = { AND: and };
    const where = query.status ? { AND: [...and, { status: query.status }] } : filtered;
    // Em aberto: urgência e depois o mais antigo (quem espera há mais tempo). Convertidos e
    // cancelados: os mais recentes primeiro.
    const open = !query.status || isTicketOpen(query.status);
    const orderBy: Prisma.TicketOrderByWithRelationInput[] = open
      ? [{ urgencyRank: "asc" }, { createdAt: "asc" }, { number: "asc" }]
      : [{ updatedAt: "desc" }, { number: "desc" }];
    const [rows, total, groups] = await this.prisma.$transaction([
      this.prisma.ticket.findMany({
        where,
        select: listSelect,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.ticket.count({ where }),
      // Contadores das abas (com a mesma busca, sem o filtro de situação).
      this.prisma.ticket.groupBy({
        by: ["status"],
        where: filtered,
        _count: { _all: true },
        orderBy: { status: "asc" },
      }),
    ]);
    const counts = Object.fromEntries(TICKET_STATUSES.map((s) => [s, 0])) as Record<
      TicketStatus,
      number
    >;
    for (const g of groups) {
      const count = g._count;
      if (g.status in counts && typeof count === "object" && count) {
        counts[g.status as TicketStatus] = count._all ?? 0;
      }
    }
    return { ...paginate(rows.map(toItem), total, query), counts };
  }

  async get(actor: Actor, id: string) {
    const row = await this.prisma.ticket.findFirst({
      where: { id, organizationId: actor.organizationId },
      select: {
        ...listSelect,
        customer: {
          select: {
            id: true,
            name: true,
            phone: true,
            address: true,
            city: true,
            archivedAt: true,
          },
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
      },
    });
    if (!row) throw notFound();
    const canWrite = actor.permissions.includes("tickets:write");
    const open = isTicketOpen(row.status);
    const management = MANAGEMENT_ROLES.includes(actor.role);
    return {
      ...toItem(row),
      events: row.events,
      permissions: {
        canEdit: canWrite && open,
        canCancel: canWrite && open,
        // Converter exige cliente do cadastro e ser da gestão (cria orçamento/OS).
        canConvertToQuote:
          canWrite && open && management && actor.permissions.includes("quotes:write"),
        canConvertToWorkOrder:
          canWrite && open && management && actor.permissions.includes("work-orders:write"),
        needsCustomer: row.customerId === null,
      },
    };
  }

  async create(actor: Actor, input: CreateTicketInput) {
    const orgId = actor.organizationId;
    const customer = input.customerId ? await this.activeCustomer(orgId, input.customerId) : null;
    if (input.equipmentId) await this.ensureEquipment(orgId, input.customerId!, input.equipmentId);
    const urgency = input.urgency as TicketUrgency;
    const created = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({
        where: { id: orgId },
        data: { ticketSeq: { increment: 1 } },
        select: { ticketSeq: true },
      });
      const ticket = await tx.ticket.create({
        data: {
          organizationId: orgId,
          number: org.ticketSeq,
          customerId: customer?.id ?? null,
          // Com cliente do cadastro, o nome/telefone avulsos não são guardados.
          contactName: customer ? null : (input.contactName ?? null),
          contactPhone: customer ? null : (input.contactPhone ?? null),
          // Endereço: o digitado ou o do cadastro do cliente.
          address: input.address ?? (customer ? customerAddress(customer) || null : null),
          description: input.description,
          urgency,
          urgencyRank: urgencyRank(urgency),
          channel: input.channel,
          equipmentId: input.equipmentId ?? null,
          status: "NEW",
        },
        select: { id: true, number: true },
      });
      await this.event(tx, actor, ticket.id, "CREATED", null, "NEW", channelNote(input.channel));
      // Urgente: aviso no sino da gestão (menos quem registrou).
      if (urgency === "URGENT") {
        await notifyTicketUrgent(tx, {
          organizationId: orgId,
          ticketId: ticket.id,
          actorUserId: actor.userId,
        });
      }
      return ticket;
    });
    return this.get(actor, created.id);
  }

  async update(actor: Actor, id: string, input: UpdateTicketInput) {
    const orgId = actor.organizationId;
    const current = await this.prisma.ticket.findFirst({
      where: { id, organizationId: orgId },
      select: {
        status: true,
        customerId: true,
        contactName: true,
        equipmentId: true,
        urgency: true,
        updatedAt: true,
      },
    });
    if (!current) throw notFound();
    if (!isTicketOpen(current.status)) throw closed(current.status);

    const data: Prisma.TicketUncheckedUpdateInput = {};
    const notes: string[] = [];
    const customerId = input.customerId === undefined ? current.customerId : input.customerId;
    if (input.customerId !== undefined && input.customerId !== current.customerId) {
      if (input.customerId) {
        const customer = await this.activeCustomer(orgId, input.customerId);
        data.customerId = customer.id;
        // Ligou ao cadastro ("Cadastrar cliente"): o avulso sai, o endereço vem do cadastro.
        data.contactName = null;
        data.contactPhone = null;
        if (input.address === undefined) data.address = customerAddress(customer) || null;
        notes.push(`Cliente: ${customer.name}`);
      } else {
        data.customerId = null;
        notes.push("Cliente removido");
      }
      // Equipamento é do cliente anterior: sai, a menos que venha um novo.
      if (input.equipmentId === undefined && current.equipmentId) data.equipmentId = null;
    }
    if (!customerId && !(input.contactName ?? current.contactName)) {
      throw invalid("customerId", "Escolha o cliente ou digite o nome de quem pediu.");
    }
    if (input.equipmentId !== undefined && input.equipmentId !== current.equipmentId) {
      if (input.equipmentId) {
        if (!customerId) throw invalid("equipmentId", "Equipamento só com cliente do cadastro.");
        await this.ensureEquipment(orgId, customerId, input.equipmentId);
      }
      data.equipmentId = input.equipmentId;
      notes.push("Equipamento");
    }
    if (!customerId || input.customerId === undefined) {
      if (input.contactName !== undefined) data.contactName = input.contactName;
      if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone;
    }
    if (input.address !== undefined) data.address = input.address;
    if (input.description !== undefined) {
      data.description = input.description;
      notes.push("Descrição");
    }
    if (input.channel !== undefined) data.channel = input.channel;
    let urgencyChange: { from: string; to: string } | undefined;
    if (input.urgency !== undefined && input.urgency !== current.urgency) {
      data.urgency = input.urgency;
      data.urgencyRank = urgencyRank(input.urgency);
      urgencyChange = {
        from: TICKET_URGENCY_LABELS[current.urgency as TicketUrgency] ?? current.urgency,
        to: TICKET_URGENCY_LABELS[input.urgency],
      };
    }
    if (Object.keys(data).length === 0) return this.get(actor, id);

    await this.prisma.$transaction(async (tx) => {
      const result = await tx.ticket.updateMany({
        where: { id, organizationId: orgId, status: current.status, updatedAt: current.updatedAt },
        data: { ...data, updatedAt: new Date() },
      });
      if (result.count === 0) throw changedByOther();
      if (urgencyChange) {
        await this.event(
          tx,
          actor,
          id,
          "UPDATED",
          urgencyChange.from,
          urgencyChange.to,
          "Urgência",
        );
      }
      if (notes.length) await this.event(tx, actor, id, "UPDATED", null, null, notes.join(" · "));
    });
    return this.get(actor, id);
  }

  /** Novo <-> Em análise. */
  async setStatus(actor: Actor, id: string, status: "NEW" | "ANALYZING") {
    const orgId = actor.organizationId;
    const current = await this.prisma.ticket.findFirst({
      where: { id, organizationId: orgId },
      select: { status: true },
    });
    if (!current) throw notFound();
    if (!isTicketOpen(current.status)) throw closed(current.status);
    if (current.status === status) return this.get(actor, id);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.ticket.updateMany({
        where: { id, organizationId: orgId, status: current.status },
        data: { status },
      });
      if (result.count === 0) throw changedByOther();
      await this.event(tx, actor, id, "STATUS_CHANGED", current.status, status);
    });
    return this.get(actor, id);
  }

  async cancel(actor: Actor, id: string, reason: string) {
    const orgId = actor.organizationId;
    const current = await this.prisma.ticket.findFirst({
      where: { id, organizationId: orgId },
      select: { status: true },
    });
    if (!current) throw notFound();
    if (!isTicketOpen(current.status)) throw closed(current.status);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.ticket.updateMany({
        where: { id, organizationId: orgId, status: current.status },
        data: { status: "CANCELED", cancelReason: reason },
      });
      if (result.count === 0) throw changedByOther();
      await this.event(tx, actor, id, "STATUS_CHANGED", current.status, "CANCELED", reason);
    });
    return this.get(actor, id);
  }

  /**
   * "Virar orçamento": cria o orçamento em RASCUNHO com cliente, endereço, equipamento e a
   * descrição nas observações. Idempotente: se o chamado já virou orçamento, devolve o mesmo
   * (`created: false`); se virou OS, 409.
   */
  async convertToQuote(actor: Actor, id: string) {
    this.ensureManagement(actor, "quotes:write");
    const orgId = actor.organizationId;
    const ticket = await this.loadForConversion(orgId, id);
    if (ticket.quote) return { created: false, quote: this.quoteRef(ticket.quote) };
    if (ticket.workOrder) throw alreadyConverted(formatWorkOrderNumber(ticket.workOrder.number));
    if (!isTicketOpen(ticket.status)) throw closed(ticket.status);
    const customer = await this.requireCustomer(orgId, ticket.customerId);
    const code = formatTicketNumber(ticket.number);
    try {
      const quote = await this.prisma.$transaction(async (tx) => {
        const number = await nextQuoteNumber(tx, orgId);
        const created = await tx.quote.create({
          data: {
            organizationId: orgId,
            number,
            customerId: customer.id,
            address: ticket.address ?? (customerAddress(customer) || null),
            notes: `Chamado ${code}: ${ticket.description}`.slice(0, 2000),
            status: "DRAFT",
            totalCents: 0,
          },
          select: { id: true, number: true },
        });
        if (ticket.equipmentId) {
          await tx.quoteEquipment.create({
            data: { organizationId: orgId, quoteId: created.id, equipmentId: ticket.equipmentId },
          });
        }
        await tx.quoteEvent.create({
          data: {
            organizationId: orgId,
            quoteId: created.id,
            userId: actor.userId,
            userName: actor.userName,
            type: "CREATED",
            note: `Criado a partir do chamado ${code}`,
          },
        });
        await this.markConverted(
          tx,
          actor,
          ticket,
          { quoteId: created.id },
          formatQuoteNumber(number),
        );
        return created;
      });
      return { created: true, quote: this.quoteRef(quote) };
    } catch (err) {
      return this.afterConversionRace(err, orgId, id);
    }
  }

  /**
   * "Virar OS": cria a OS direta (urgência), já APROVADA como a Nova OS direta, com cliente,
   * endereço, equipamento, prioridade pela urgência e a descrição. Com `serviceId`, o serviço
   * entra como item com o preço do cadastro; sem ele, a OS nasce sem itens (a gestão inclui
   * depois). Idempotente como o orçamento.
   */
  async convertToWorkOrder(
    actor: Actor,
    id: string,
    serviceId: string | null | undefined,
    paymentTerms?: PaymentTermsInput,
  ) {
    this.ensureManagement(actor, "work-orders:write");
    const orgId = actor.organizationId;
    const ticket = await this.loadForConversion(orgId, id);
    if (ticket.workOrder) return { created: false, workOrder: this.workOrderRef(ticket.workOrder) };
    if (ticket.quote) throw alreadyConverted(formatQuoteNumber(ticket.quote.number));
    if (!isTicketOpen(ticket.status)) throw closed(ticket.status);
    const customer = await this.requireCustomer(orgId, ticket.customerId);
    const service = serviceId
      ? await this.prisma.service.findFirst({
          where: { id: serviceId, organizationId: orgId, archivedAt: null },
          select: { id: true, name: true, basePriceCents: true },
        })
      : null;
    if (serviceId && !service) throw invalid("serviceId", "Serviço não encontrado ou arquivado.");
    const code = formatTicketNumber(ticket.number);
    const total = service?.basePriceCents ?? 0;
    assertTermsFit(paymentTerms, total);
    const now = new Date();
    try {
      const order = await this.prisma.$transaction(async (tx) => {
        const number = await nextWorkOrderNumber(tx, orgId);
        const created = await tx.workOrder.create({
          data: {
            organizationId: orgId,
            number,
            customerId: customer.id,
            serviceId: service?.id ?? null,
            title: titleFromDescription(ticket.description),
            description: `${ticket.description}\n\nChamado ${code}.`.slice(0, 2000),
            priority: URGENCY_TO_PRIORITY[ticket.urgency as TicketUrgency] ?? "MEDIUM",
            address: ticket.address ?? (customerAddress(customer) || null),
            status: "OPEN",
            totalCents: total,
            quoteStatus: "APPROVED",
            quoteApprovedAt: now,
            quoteApprovedById: actor.userId,
          },
          select: { id: true, number: true },
        });
        if (service) {
          await tx.workOrderItem.create({
            data: {
              organizationId: orgId,
              workOrderId: created.id,
              kind: "SERVICE",
              serviceId: service.id,
              description: service.name,
              quantityMilli: 1000,
              unitPriceCents: service.basePriceCents,
              pricePending: false,
              totalCents: service.basePriceCents,
              position: 0,
            },
          });
        }
        if (ticket.equipmentId) {
          await tx.workOrderEquipment.create({
            data: {
              organizationId: orgId,
              workOrderId: created.id,
              equipmentId: ticket.equipmentId,
            },
          });
        }
        await recordWorkOrderEvent(
          tx,
          actor,
          created.id,
          "CREATED",
          null,
          "OPEN",
          `Criada a partir do chamado ${code}`,
        );
        await recordWorkOrderEvent(
          tx,
          actor,
          created.id,
          "QUOTE_APPROVED",
          null,
          formatMoney(total),
        );
        // Cobranças pela condição de pagamento (Fase H). Sem serviço o total é zero: a
        // condição fica gravada e as parcelas nascem quando a gestão incluir os itens.
        await createWorkOrderReceivables(tx, orgId, created.id, paymentTerms);
        await this.markConverted(
          tx,
          actor,
          ticket,
          { workOrderId: created.id },
          formatWorkOrderNumber(number),
        );
        return created;
      });
      return { created: true, workOrder: this.workOrderRef(order) };
    } catch (err) {
      return this.afterConversionRace(err, orgId, id);
    }
  }

  /* ------------------------------------------------------------------ apoio */

  private quoteRef(q: { id: string; number: number }) {
    return { id: q.id, code: formatQuoteNumber(q.number) };
  }

  private workOrderRef(o: { id: string; number: number }) {
    return { id: o.id, code: formatWorkOrderNumber(o.number) };
  }

  private async loadForConversion(organizationId: string, id: string) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        number: true,
        status: true,
        customerId: true,
        address: true,
        description: true,
        urgency: true,
        equipmentId: true,
        quote: { select: { id: true, number: true } },
        workOrder: { select: { id: true, number: true } },
      },
    });
    if (!ticket) throw notFound();
    return ticket;
  }

  /**
   * Liga o chamado ao que foi criado, SÓ se ele ainda está em aberto e sem conversão: dois
   * cliques ao mesmo tempo -> o segundo não acha mais o chamado "livre" e a transação dele é
   * desfeita (nada é criado em dobro). O índice único (quoteId/workOrderId) é a última barreira.
   */
  private async markConverted(
    tx: Prisma.TransactionClient,
    actor: Actor,
    ticket: { id: string; status: string },
    link: { quoteId: string } | { workOrderId: string },
    createdCode: string,
  ) {
    const result = await tx.ticket.updateMany({
      where: {
        id: ticket.id,
        organizationId: actor.organizationId,
        status: { in: ["NEW", "ANALYZING"] },
        quoteId: null,
        workOrderId: null,
      },
      data: { ...link, status: "CONVERTED", convertedAt: new Date() },
    });
    if (result.count === 0) throw new ConversionRace();
    await this.event(tx, actor, ticket.id, "CONVERTED", ticket.status, "CONVERTED", createdCode);
  }

  /** Perdeu a corrida: devolve o que o outro pedido criou (ou o erro, se foi outra coisa). */
  private async afterConversionRace(err: unknown, organizationId: string, id: string) {
    if (err instanceof ConversionRace || isUniqueViolation(err)) {
      const winner = await this.loadForConversion(organizationId, id);
      if (winner.quote) {
        return { created: false as const, quote: this.quoteRef(winner.quote) };
      }
      if (winner.workOrder) {
        return { created: false as const, workOrder: this.workOrderRef(winner.workOrder) };
      }
      throw changedByOther();
    }
    throw err;
  }

  /** Papel de gestão E a permissão de escrita do destino (orçamento ou OS) no plano. */
  private ensureManagement(actor: Actor, permission: "quotes:write" | "work-orders:write") {
    if (!MANAGEMENT_ROLES.includes(actor.role) || !actor.permissions.includes(permission)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Só o dono, o administrador ou o gestor convertem o chamado.",
      );
    }
  }

  private async requireCustomer(organizationId: string, customerId: string | null) {
    if (!customerId) {
      throw new AppError(
        409,
        "TICKET_NEEDS_CUSTOMER",
        "Cadastre o cliente antes de converter o chamado.",
      );
    }
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, organizationId, archivedAt: null },
      select: { id: true, name: true, address: true, city: true },
    });
    if (!customer)
      throw invalid("customerId", "Cliente arquivado. Reative o cliente para converter.");
    return customer;
  }

  private async activeCustomer(organizationId: string, id: string) {
    const row = await this.prisma.customer.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true, name: true, address: true, city: true },
    });
    if (!row) throw invalid("customerId", "Cliente não encontrado ou arquivado.");
    return row;
  }

  private async ensureEquipment(organizationId: string, customerId: string, equipmentId: string) {
    const row = await this.prisma.equipment.findFirst({
      where: { id: equipmentId, organizationId, customerId, archivedAt: null },
      select: { id: true },
    });
    if (!row)
      throw invalid("equipmentId", "Equipamento não encontrado, arquivado ou de outro cliente.");
  }

  private async event(
    tx: Prisma.TransactionClient,
    actor: Actor,
    ticketId: string,
    type: string,
    fromValue: string | null,
    toValue: string | null,
    note: string | null = null,
  ) {
    await tx.ticketEvent.create({
      data: {
        organizationId: actor.organizationId,
        ticketId,
        userId: actor.userId,
        userName: actor.userName,
        type,
        fromValue,
        toValue,
        note,
      },
    });
  }
}

/** Sinal interno: outro pedido converteu o chamado no meio do caminho. */
class ConversionRace extends Error {}

function changedByOther() {
  return new AppError(
    409,
    "TICKET_CHANGED",
    "O chamado foi alterado por outra pessoa. Recarregue a página.",
  );
}

function alreadyConverted(code: string) {
  return new AppError(409, "TICKET_CONVERTED", `Este chamado já virou ${code}.`);
}

function channelNote(channel: string) {
  return `Canal: ${TICKET_CHANNEL_LABELS[channel as TicketChannel] ?? channel}`;
}

/** Endereço do cadastro do cliente: "Rua X, 10 — Recife" (vazio se não tiver). */
function customerAddress(customer: { address: string | null; city: string | null }) {
  return [customer.address, customer.city].filter(Boolean).join(" — ");
}
