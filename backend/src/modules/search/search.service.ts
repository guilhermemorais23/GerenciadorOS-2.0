// Busca global (barra do topo): OS, orçamentos, clientes e serviços numa só chamada.
// Cada grupo respeita a empresa da sessão e a permissão de leitura efetiva (papel ∩ plano);
// as OS ainda passam pelo mesmo escopo da tela de OS (técnico só vê as dele).
import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { foldText, searchTerms } from "../../shared/registry.js";
import { formatQuoteNumber } from "../quotes/quote-rules.js";
import {
  CONTRACT_SITUATION_LABELS,
  contractSituation,
  formatContractNumber,
  parseContractNumber,
} from "../contracts/contract-rules.js";
import { formatEquipmentCode, parseEquipmentCode } from "../equipment/equipment-rules.js";
import {
  formatTicketNumber,
  parseTicketNumber,
  TICKET_STATUS_LABELS,
  type TicketStatus,
} from "../tickets/ticket-rules.js";
import { localDayKey } from "../../shared/day.js";
import { normalizeVerifyCode, formatVerifyCode } from "../reports/verify-code.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";
import { workOrderScope, type Actor } from "../work-orders/work-order-access.js";
import { STATUS_LABELS } from "../work-orders/work-orders.service.js";
import {
  allowedGroups,
  documentDigits,
  formatDocument,
  formatPhone,
  joinDetail,
  matchesFolded,
  MAX_PER_GROUP,
  mergeById,
  MIN_QUERY_LENGTH,
  parseQuoteNumber,
  parseWorkOrderNumber,
  QUOTE_STATUS_LABELS,
  SCAN_LIMIT,
  type SearchGroupKey,
} from "./search-rules.js";

/** Um resultado da busca: o suficiente para mostrar na lista e abrir a tela certa. */
export type SearchItem = {
  type: "workOrder" | "quote" | "customer" | "service" | "equipment" | "contract" | "ticket";
  id: string;
  /** Código exibido (OS-00012, ORC-00003); null em cliente e serviço. */
  code: string | null;
  label: string;
  detail: string;
  /** Caminho da tela no frontend. */
  href: string;
};

export type SearchResponse = { groups: { key: SearchGroupKey; items: SearchItem[] }[] };

const workOrderSelect = {
  id: true,
  number: true,
  title: true,
  status: true,
  customer: { select: { name: true } },
} satisfies Prisma.WorkOrderSelect;
type WorkOrderRow = Prisma.WorkOrderGetPayload<{ select: typeof workOrderSelect }>;

const quoteSelect = {
  id: true,
  number: true,
  status: true,
  customer: { select: { name: true } },
} satisfies Prisma.QuoteSelect;

const customerSelect = {
  id: true,
  name: true,
  document: true,
  phone: true,
  city: true,
} satisfies Prisma.CustomerSelect;

const serviceSelect = { id: true, name: true, category: true } satisfies Prisma.ServiceSelect;

const equipmentSelect = {
  id: true,
  code: true,
  name: true,
  brand: true,
  model: true,
  serialNumber: true,
  customer: { select: { name: true } },
} satisfies Prisma.EquipmentSelect;

const contractSelect = {
  id: true,
  number: true,
  title: true,
  endDate: true,
  canceledAt: true,
  customer: { select: { name: true } },
} satisfies Prisma.ContractSelect;

/** Termo já preparado: `like` para o banco (sem % e _) e `folded` para comparar sem acento. */
type Terms = { like: string; folded: string };

const toId = encodeURIComponent;

export class SearchService {
  constructor(private readonly prisma: PrismaClient) {}

  async search(actor: Actor, query: string): Promise<SearchResponse> {
    const { text } = searchTerms(query);
    const terms: Terms = { like: text, folded: foldText(text) };
    const groups = allowedGroups(actor.permissions);
    // Termo que ficou curto depois da limpeza (ex.: "%%"): grupos permitidos, todos vazios.
    if (terms.folded.length < MIN_QUERY_LENGTH) {
      return { groups: groups.map((key) => ({ key, items: [] })) };
    }
    const runners: Record<SearchGroupKey, () => Promise<SearchItem[]>> = {
      workOrders: () => this.workOrders(actor, terms),
      quotes: () => this.quotes(actor.organizationId, terms),
      customers: () => this.customers(actor.organizationId, terms),
      services: () => this.services(actor.organizationId, terms),
      equipment: () => this.equipment(actor, terms),
      contracts: () => this.contracts(actor.organizationId, terms),
      tickets: () => this.tickets(actor.organizationId, terms),
    };
    const items = await Promise.all(groups.map((key) => runners[key]()));
    return { groups: groups.map((key, i) => ({ key, items: items[i]! })) };
  }

  /* ------------------------------------------------------------------ OS */

  private async workOrders(actor: Actor, terms: Terms): Promise<SearchItem[]> {
    const scope = workOrderScope(actor);
    const number = parseWorkOrderNumber(terms.like);
    const verifyCode = normalizeVerifyCode(terms.like);
    const [byNumber, byProtocol, byLike, recent] = await Promise.all([
      number === null
        ? null
        : this.prisma.workOrder.findFirst({
            where: { AND: [scope, { number }] },
            select: workOrderSelect,
          }),
      verifyCode === null ? null : this.workOrderByProtocol(actor, verifyCode),
      this.prisma.workOrder.findMany({
        where: {
          AND: [
            scope,
            {
              OR: [
                { title: { contains: terms.like } },
                { customer: { is: { name: { contains: terms.like } } } },
              ],
            },
          ],
        },
        select: workOrderSelect,
        orderBy: { number: "desc" },
        take: MAX_PER_GROUP,
      }),
      this.prisma.workOrder.findMany({
        where: scope,
        select: workOrderSelect,
        orderBy: { number: "desc" },
        take: SCAN_LIMIT,
      }),
    ]);
    const scanned = recent.filter((o) => matchesFolded(terms.folded, o.title, o.customer.name));
    const exact: { row: WorkOrderRow; protocol?: string }[] = [];
    if (byProtocol) exact.push({ row: byProtocol, protocol: formatVerifyCode(verifyCode!) });
    if (byNumber) exact.push({ row: byNumber });
    const toItem = ({ row, protocol }: { row: WorkOrderRow; protocol?: string }): SearchItem => ({
      type: "workOrder",
      id: row.id,
      code: formatWorkOrderNumber(row.number),
      label: row.title,
      detail: joinDetail(
        protocol ? `Protocolo ${protocol}` : null,
        row.customer.name,
        STATUS_LABELS[row.status] ?? row.status,
      ),
      href: `/os/${toId(row.id)}`,
    });
    const rows = mergeById(
      exact.map((e) => ({ id: e.row.id, entry: e })),
      [...scanned, ...byLike].map((row) => ({ id: row.id, entry: { row } })),
    );
    return rows.map((r) => toItem(r.entry));
  }

  /**
   * Protocolo = código de verificação do PDF (o do QR /v/CODIGO). Leva à OS, mas só se ela
   * for da empresa da sessão E estiver no escopo de quem busca (técnico: só as dele).
   */
  private async workOrderByProtocol(actor: Actor, verifyCode: string) {
    const report = await this.prisma.workOrderReport.findFirst({
      where: { verifyCode, organizationId: actor.organizationId },
      select: { workOrderId: true },
    });
    if (!report) return null;
    return this.prisma.workOrder.findFirst({
      where: { AND: [workOrderScope(actor), { id: report.workOrderId }] },
      select: workOrderSelect,
    });
  }

  /* ------------------------------------------------------------------ orçamentos */

  private async quotes(organizationId: string, terms: Terms): Promise<SearchItem[]> {
    const number = parseQuoteNumber(terms.like);
    const [byNumber, byLike, recent] = await Promise.all([
      number === null
        ? null
        : this.prisma.quote.findFirst({ where: { organizationId, number }, select: quoteSelect }),
      this.prisma.quote.findMany({
        where: { organizationId, customer: { is: { name: { contains: terms.like } } } },
        select: quoteSelect,
        orderBy: { number: "desc" },
        take: MAX_PER_GROUP,
      }),
      this.prisma.quote.findMany({
        where: { organizationId },
        select: quoteSelect,
        orderBy: { number: "desc" },
        take: SCAN_LIMIT,
      }),
    ]);
    const scanned = recent.filter((q) => matchesFolded(terms.folded, q.customer.name));
    return mergeById(byNumber ? [byNumber] : [], [...scanned, ...byLike]).map((q) => ({
      type: "quote" as const,
      id: q.id,
      code: formatQuoteNumber(q.number),
      label: q.customer.name,
      detail: QUOTE_STATUS_LABELS[q.status] ?? q.status,
      href: `/orcamentos/${toId(q.id)}`,
    }));
  }

  /* ------------------------------------------------------------------ clientes */

  /** Só clientes ativos (arquivados ficam fora, como na lista padrão de Clientes). */
  private async customers(organizationId: string, terms: Terms): Promise<SearchItem[]> {
    const digits = documentDigits(terms.like);
    const base = { organizationId, archivedAt: null };
    const [byLike, recent] = await Promise.all([
      this.prisma.customer.findMany({
        where: {
          ...base,
          OR: [
            { name: { contains: terms.like } },
            // Documento e telefone ficam gravados só com dígitos.
            ...(digits
              ? [{ document: { contains: digits } }, { phone: { contains: digits } }]
              : []),
          ],
        },
        select: customerSelect,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: MAX_PER_GROUP,
      }),
      this.prisma.customer.findMany({
        where: base,
        select: customerSelect,
        orderBy: { createdAt: "desc" },
        take: SCAN_LIMIT,
      }),
    ]);
    const scanned = recent
      .filter(
        (c) =>
          matchesFolded(terms.folded, c.name) ||
          (digits !== null && (c.document?.includes(digits) || c.phone?.includes(digits))),
      )
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    return mergeById(scanned, byLike).map((c) => ({
      type: "customer" as const,
      id: c.id,
      code: null,
      label: c.name,
      detail: joinDetail(
        c.document ? formatDocument(c.document) : null,
        c.phone ? formatPhone(c.phone) : null,
        c.city,
      ),
      href: `/clientes/${toId(c.id)}`,
    }));
  }

  /* ------------------------------------------------------------------ serviços */

  /** Só serviços ativos (o catálogo arquivado não entra em OS nova). */
  private async services(organizationId: string, terms: Terms): Promise<SearchItem[]> {
    const base = { organizationId, archivedAt: null };
    const [byLike, recent] = await Promise.all([
      this.prisma.service.findMany({
        where: { ...base, name: { contains: terms.like } },
        select: serviceSelect,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: MAX_PER_GROUP,
      }),
      this.prisma.service.findMany({
        where: base,
        select: serviceSelect,
        orderBy: { createdAt: "desc" },
        take: SCAN_LIMIT,
      }),
    ]);
    const scanned = recent
      .filter((s) => matchesFolded(terms.folded, s.name))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    return mergeById(scanned, byLike).map((s) => ({
      type: "service" as const,
      id: s.id,
      code: null,
      label: s.name,
      detail: s.category ?? "",
      href: `/servicos/${toId(s.id)}`,
    }));
  }

  /* ------------------------------------------------------------------ equipamentos */

  /**
   * Equipamentos ativos: pelo código (EQ-0007), número de série, modelo ou nome. O técnico
   * só acha os equipamentos das OS dele (mesmo escopo da tela de Equipamentos).
   */
  private async equipment(actor: Actor, terms: Terms): Promise<SearchItem[]> {
    const base: Prisma.EquipmentWhereInput = {
      organizationId: actor.organizationId,
      archivedAt: null,
      ...(actor.role === "TECHNICIAN"
        ? { workOrders: { some: { workOrder: workOrderScope(actor) } } }
        : {}),
    };
    const code = parseEquipmentCode(terms.like);
    const [byCode, byLike, recent] = await Promise.all([
      code === null
        ? null
        : this.prisma.equipment.findFirst({ where: { ...base, code }, select: equipmentSelect }),
      this.prisma.equipment.findMany({
        where: {
          ...base,
          OR: [
            { serialNumber: { contains: terms.like } },
            { model: { contains: terms.like } },
            { name: { contains: terms.like } },
          ],
        },
        select: equipmentSelect,
        orderBy: { code: "desc" },
        take: MAX_PER_GROUP,
      }),
      this.prisma.equipment.findMany({
        where: base,
        select: equipmentSelect,
        orderBy: { code: "desc" },
        take: SCAN_LIMIT,
      }),
    ]);
    const scanned = recent.filter((e) =>
      matchesFolded(terms.folded, e.serialNumber, e.model, e.name),
    );
    return mergeById(byCode ? [byCode] : [], [...scanned, ...byLike]).map((e) => ({
      type: "equipment" as const,
      id: e.id,
      code: formatEquipmentCode(e.code),
      label: e.name,
      detail: joinDetail(
        [e.brand, e.model].filter(Boolean).join(" "),
        e.serialNumber ? `Série ${e.serialNumber}` : null,
        e.customer.name,
      ),
      href: `/equipamentos/${toId(e.id)}`,
    }));
  }

  /* ------------------------------------------------------------------ contratos */

  /** Contratos pelo código (CT-0003) ou pelo nome do cliente (inclusive cancelados). */
  private async contracts(organizationId: string, terms: Terms): Promise<SearchItem[]> {
    const number = parseContractNumber(terms.like);
    const [byNumber, byLike, recent] = await Promise.all([
      number === null
        ? null
        : this.prisma.contract.findFirst({
            where: { organizationId, number },
            select: contractSelect,
          }),
      this.prisma.contract.findMany({
        where: { organizationId, customer: { is: { name: { contains: terms.like } } } },
        select: contractSelect,
        orderBy: { number: "desc" },
        take: MAX_PER_GROUP,
      }),
      this.prisma.contract.findMany({
        where: { organizationId },
        select: contractSelect,
        orderBy: { number: "desc" },
        take: SCAN_LIMIT,
      }),
    ]);
    const today = localDayKey(new Date());
    const scanned = recent.filter((c) => matchesFolded(terms.folded, c.customer.name));
    return mergeById(byNumber ? [byNumber] : [], [...scanned, ...byLike]).map((c) => ({
      type: "contract" as const,
      id: c.id,
      code: formatContractNumber(c.number),
      label: c.customer.name,
      detail: joinDetail(c.title, CONTRACT_SITUATION_LABELS[contractSituation(c, today)]),
      href: `/contratos/${toId(c.id)}`,
    }));
  }

  /* ------------------------------------------------------------------ chamados */

  /** Chamados pelo código (CH-0001) ou pelo cliente (do cadastro ou avulso). */
  private async tickets(organizationId: string, terms: Terms): Promise<SearchItem[]> {
    const number = parseTicketNumber(terms.like);
    const select = {
      id: true,
      number: true,
      status: true,
      description: true,
      contactName: true,
      customer: { select: { name: true } },
    } satisfies Prisma.TicketSelect;
    const [byNumber, byLike, recent] = await Promise.all([
      number === null
        ? null
        : this.prisma.ticket.findFirst({ where: { organizationId, number }, select }),
      this.prisma.ticket.findMany({
        where: {
          organizationId,
          OR: [
            { contactName: { contains: terms.like } },
            { customer: { is: { name: { contains: terms.like } } } },
          ],
        },
        select,
        orderBy: { number: "desc" },
        take: MAX_PER_GROUP,
      }),
      this.prisma.ticket.findMany({
        where: { organizationId },
        select,
        orderBy: { number: "desc" },
        take: SCAN_LIMIT,
      }),
    ]);
    const scanned = recent.filter((t) =>
      matchesFolded(terms.folded, t.customer?.name, t.contactName),
    );
    return mergeById(byNumber ? [byNumber] : [], [...scanned, ...byLike]).map((t) => ({
      type: "ticket" as const,
      id: t.id,
      code: formatTicketNumber(t.number),
      label: t.customer?.name ?? t.contactName ?? "",
      detail: joinDetail(
        TICKET_STATUS_LABELS[t.status as TicketStatus] ?? t.status,
        t.description.length > 60 ? `${t.description.slice(0, 59)}…` : t.description,
      ),
      href: `/chamados/${toId(t.id)}`,
    }));
  }
}
