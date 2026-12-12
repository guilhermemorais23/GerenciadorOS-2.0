/**
 * Orçamentos (Fase F): tipos da API, rótulos, chamadas e regras puras do formulário. O
 * orçamento é um cadastro próprio da gestão; aprovar cria a OS com os itens copiados e fixos.
 * Quem decide de verdade é sempre o servidor — aqui é conforto (avisar antes de enviar).
 */
import { apiFetch } from "./api";
import type { EquipmentRef } from "./equipamentos";
import type { PaymentTerms } from "./financeiro";
import { parseMoneyToCents } from "./format";
import {
  isDraftPricePending,
  isValidDayKey,
  parseQuantity,
  type ItemDraft,
  type ItemKind,
  type WorkOrderStatus,
} from "./ordens";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API (base /api/v1/quotes)
 * -------------------------------------------------------------------------------------- */

/** Rascunho -> Aprovado (virou OS) ou Recusado. Aprovado e recusado são finais. */
export type QuoteStatus = "DRAFT" | "APPROVED" | "REJECTED";

export type QuoteListRow = {
  id: string;
  number: number;
  /** "ORC-00012" */
  code: string;
  status: QuoteStatus;
  address: string | null;
  totalCents: number;
  itemCount: number;
  approvedAt: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: string; name: string; archived: boolean };
  /** OS criada na aprovação. */
  workOrder: { id: string; code: string; status: WorkOrderStatus } | null;
};

export type QuoteList = {
  data: QuoteListRow[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
  /** Quantos orçamentos em cada situação (com a busca aplicada). */
  counts: Partial<Record<QuoteStatus, number>>;
};

export type QuoteItem = {
  id: string;
  kind: ItemKind;
  serviceId: string | null;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
};

export type QuoteEventType = "CREATED" | "UPDATED" | "APPROVED" | "REJECTED";

export type QuoteEvent = {
  id: string;
  type: QuoteEventType;
  note: string | null;
  userName: string;
  createdAt: string;
};

export type QuoteDetail = Omit<QuoteListRow, "customer" | "workOrder"> & {
  notes: string | null;
  rejectionReason: string | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    city: string | null;
    address: string | null;
    archived: boolean;
  };
  workOrder: {
    id: string;
    code: string;
    status: WorkOrderStatus;
    scheduledDate: string | null;
    technician: { id: string; name: string } | null;
  } | null;
  items: QuoteItem[];
  events: QuoteEvent[];
  /** Equipamentos do orçamento (Fase G); ao aprovar, vão para a OS. */
  equipment: EquipmentRef[];
  /** Chamado que virou este orçamento (Fase G). */
  ticket: { id: string; code: string } | null;
  /** O que ESTE usuário pode fazer (decidido pelo servidor). */
  permissions: {
    canEdit: boolean;
    canApprove: boolean;
    canReject: boolean;
    /** Escolher o técnico na aprovação (só no plano Equipe). */
    canAssign: boolean;
  };
};

/* ----------------------------------------------------------------------------------------
 * Rótulos
 * -------------------------------------------------------------------------------------- */

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  DRAFT: "Rascunho",
  APPROVED: "Aprovado",
  REJECTED: "Recusado",
};

export const QUOTE_STATUS_TONES: Record<QuoteStatus, "amber" | "green" | "red"> = {
  DRAFT: "amber",
  APPROVED: "green",
  REJECTED: "red",
};

/** Abas da lista: Todos, Rascunho, Aprovado, Recusado. */
export const QUOTE_TABS: { value: "" | QuoteStatus; label: string }[] = [
  { value: "", label: "Todos" },
  { value: "DRAFT", label: "Rascunho" },
  { value: "APPROVED", label: "Aprovado" },
  { value: "REJECTED", label: "Recusado" },
];

/** Contador de uma aba ("Todos" soma as três situações). */
export function quoteTabCount(counts: QuoteList["counts"], tab: "" | QuoteStatus): number {
  if (tab) return counts[tab] ?? 0;
  return (counts.DRAFT ?? 0) + (counts.APPROVED ?? 0) + (counts.REJECTED ?? 0);
}

/** Frase do histórico do orçamento. */
export function describeQuoteEvent(event: Pick<QuoteEvent, "type" | "note">): {
  title: string;
  detail: string;
} {
  const note = event.note?.trim() ?? "";
  switch (event.type) {
    case "CREATED":
      return { title: "Orçamento criado", detail: note || "Rascunho" };
    case "UPDATED":
      return { title: "Orçamento editado", detail: note ? `Mudou: ${note}` : "Dados alterados" };
    case "APPROVED":
      return { title: "Aprovado", detail: note || "OS criada" };
    case "REJECTED":
      return { title: "Recusado", detail: note ? `Motivo: ${note}` : "Sem motivo informado" };
    default:
      return { title: "Atualização", detail: note };
  }
}

/* ----------------------------------------------------------------------------------------
 * Chamadas da API
 * -------------------------------------------------------------------------------------- */

const BASE = "/api/v1/quotes";

export const quotePath = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

/** "/api/v1/quotes?page=1&pageSize=20&status=DRAFT&search=..." só com o que foi usado. */
export function quoteListPath(params: {
  page: number;
  pageSize?: number;
  search?: string;
  status?: "" | QuoteStatus;
}): string {
  const query = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize ?? 20),
  });
  const search = params.search?.trim();
  if (search) query.set("search", search);
  if (params.status) query.set("status", params.status);
  return `${BASE}?${query.toString()}`;
}

export type QuoteItemPayload = {
  kind: ItemKind;
  serviceId?: string | null;
  description: string;
  quantity: number;
  unitPriceCents: number;
};

export type QuotePayload = {
  customerId: string;
  address: string;
  notes: string;
  items: QuoteItemPayload[];
  /** Equipamentos do mesmo cliente (Fase G, até 20). Na edição, a lista completa substitui. */
  equipmentIds?: string[];
};

/** Aprovar: técnico (só plano Equipe) e data do atendimento, os dois opcionais. */
export type ApprovePayload = {
  technicianId?: string | null;
  scheduledDate?: string | null;
  /** Condição de pagamento da OS que nasce (sem ela, o servidor usa à vista). */
  paymentTerms?: PaymentTerms;
};

export const quotesApi = {
  create: (body: QuotePayload) => apiFetch<QuoteDetail>(BASE, { method: "POST", body }),
  update: (id: string, body: Partial<QuotePayload>) =>
    apiFetch<QuoteDetail>(quotePath(id), { method: "PATCH", body }),
  approve: (id: string, body: ApprovePayload) =>
    apiFetch<QuoteDetail>(`${quotePath(id)}/approve`, { method: "POST", body }),
  reject: (id: string, reason: string) =>
    apiFetch<QuoteDetail>(`${quotePath(id)}/reject`, {
      method: "POST",
      body: { reason: reason.trim() || null },
    }),
};

/* ----------------------------------------------------------------------------------------
 * Formulário
 * -------------------------------------------------------------------------------------- */

/** Limites (iguais aos do servidor). */
export const QUOTE_LIMITS = {
  address: 300,
  notes: 2000,
  maxItems: 50,
  rejectionReason: 500,
  maxUnitPriceCents: 100_000_000,
} as const;

export type QuoteFormValues = {
  customerId: string;
  address: string;
  notes: string;
  items: ItemDraft[];
};

export type QuoteFormErrors = Record<string, string>;

/** Validação antes de enviar. As chaves batem com a API ("items.0.unitPriceCents"). */
export function validateQuoteForm(values: QuoteFormValues): QuoteFormErrors {
  const errors: QuoteFormErrors = {};
  if (!values.customerId) errors.customerId = "Escolha o cliente.";
  if (values.address.trim().length > QUOTE_LIMITS.address) {
    errors.address = `Use no máximo ${QUOTE_LIMITS.address} caracteres.`;
  }
  if (values.notes.trim().length > QUOTE_LIMITS.notes) {
    errors.notes = `Use no máximo ${QUOTE_LIMITS.notes} caracteres.`;
  }
  if (values.items.length > QUOTE_LIMITS.maxItems) {
    errors.items = `No máximo ${QUOTE_LIMITS.maxItems} itens por orçamento.`;
  }
  values.items.forEach((item, i) => {
    if (!item.description.trim()) errors[`items.${i}.description`] = "Informe a descrição.";
    if (parseQuantity(item.quantity) === null) {
      errors[`items.${i}.quantity`] = "Maior que 0 e até 10.000, com até 3 casas (ex.: 1,5).";
    }
    const price = isDraftPricePending(item) ? null : parseMoneyToCents(item.price);
    if (price === null) errors[`items.${i}.unitPriceCents`] = "Informe o valor (ex.: 150,00).";
    else if (price > QUOTE_LIMITS.maxUnitPriceCents) {
      errors[`items.${i}.unitPriceCents`] = "Valor muito alto.";
    }
  });
  return errors;
}

/** Formulário -> corpo da API (só chamar depois de validar). O total é do servidor. */
export function quotePayload(values: QuoteFormValues): QuotePayload {
  return {
    customerId: values.customerId,
    address: values.address.trim(),
    notes: values.notes.trim(),
    items: values.items.map((item) => ({
      kind: item.kind,
      serviceId: item.serviceId,
      description: item.description.trim(),
      quantity: parseQuantity(item.quantity) ?? 1,
      unitPriceCents: parseMoneyToCents(item.price) ?? 0,
    })),
  };
}

/** Aprovar: precisa de pelo menos 1 item; a data, se vier, tem de ser um dia válido. */
export function validateApproval(input: { itemCount: number; date: string }): string | null {
  if (input.itemCount === 0) return "Inclua pelo menos um item antes de aprovar.";
  if (input.date && !isValidDayKey(input.date)) return "Data do atendimento inválida.";
  return null;
}

/** Motivo da recusa: opcional, até 500 letras. */
export function validateRejectionReason(reason: string): string | null {
  return reason.trim().length > QUOTE_LIMITS.rejectionReason
    ? `Use no máximo ${QUOTE_LIMITS.rejectionReason} caracteres.`
    : null;
}

/** Papéis da gestão (iguais ao servidor): só eles criam, editam, aprovam e recusam. */
const MANAGEMENT_ROLES = ["OWNER", "ADMIN", "MANAGER"];

/** Pode criar orçamento? Gestão com quotes:write (o plano entra nas permissões efetivas). */
export function canWriteQuotes(role: string | undefined, permissions: readonly string[]): boolean {
  return permissions.includes("quotes:write") && MANAGEMENT_ROLES.includes(role ?? "");
}
