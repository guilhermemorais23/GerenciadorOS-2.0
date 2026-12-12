/**
 * Chamados (Fase G, etapa 5): a caixa de entrada dos pedidos que chegam por telefone,
 * WhatsApp, balcão... Aqui ficam os tipos da API (/api/v1/tickets), os rótulos, as chamadas e
 * as regras PURAS do registro rápido (validação, corpo da API, selo "há X horas", histórico e
 * a ida/volta do "Cadastrar cliente"). Testado em tests/chamados.test.ts.
 * Quem decide de verdade é o servidor; aqui é conforto (avisar antes de enviar).
 */
import { apiFetch } from "./api";
import type { PaymentTerms } from "./financeiro";
import { formatPhone, isValidPhone, onlyDigits } from "./format";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API
 * -------------------------------------------------------------------------------------- */

export type TicketUrgency = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type TicketChannel = "PHONE" | "WHATSAPP" | "IN_PERSON" | "EMAIL" | "OTHER";
/** Novo -> Em análise -> Convertido (virou orçamento/OS) ou Cancelado. */
export type TicketStatus = "NEW" | "ANALYZING" | "CONVERTED" | "CANCELED";

/** Resumo do equipamento ligado ao chamado. */
export type TicketEquipment = {
  id: string;
  /** "EQ-0001" */
  code: string;
  name: string;
  brand?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  location?: string | null;
};

export type TicketRow = {
  id: string;
  number: number;
  /** "CH-0001" */
  code: string;
  customerId: string | null;
  /** Nome avulso (quando ainda não é cliente do cadastro). */
  contactName: string | null;
  contactPhone: string | null;
  address: string | null;
  description: string;
  urgency: TicketUrgency;
  channel: TicketChannel;
  status: TicketStatus;
  cancelReason: string | null;
  convertedAt: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: string; name: string; phone: string | null; archivedAt: string | null } | null;
  /** Quem pediu: o nome do cliente do cadastro ou o nome avulso. */
  requesterName: string;
  equipment: TicketEquipment | null;
  quote: { id: string; code: string } | null;
  workOrder: { id: string; code: string } | null;
};

export type TicketCounts = Record<TicketStatus, number>;

export type TicketList = {
  data: TicketRow[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
  /** Quantos chamados em cada situação (com a mesma busca). */
  counts: Partial<TicketCounts>;
};

export type TicketEventType = "CREATED" | "STATUS_CHANGED" | "UPDATED" | "CONVERTED";

export type TicketEvent = {
  id: string;
  type: TicketEventType;
  fromValue: string | null;
  toValue: string | null;
  note: string | null;
  userName: string;
  createdAt: string;
};

export type TicketDetail = TicketRow & {
  events: TicketEvent[];
  /** O que ESTE usuário pode fazer agora (decidido pelo servidor). */
  permissions: {
    canEdit: boolean;
    canCancel: boolean;
    canConvertToQuote: boolean;
    canConvertToWorkOrder: boolean;
    /** Chamado avulso: precisa ligar a um cliente do cadastro para virar orçamento. */
    needsCustomer: boolean;
  };
};

/* ----------------------------------------------------------------------------------------
 * Rótulos
 * -------------------------------------------------------------------------------------- */

export const URGENCY_LABELS: Record<TicketUrgency, string> = {
  LOW: "Baixa",
  NORMAL: "Normal",
  HIGH: "Alta",
  URGENT: "Urgente",
};

/** Ordem dos botões de urgência (da menor para a maior). */
export const URGENCIES: TicketUrgency[] = ["LOW", "NORMAL", "HIGH", "URGENT"];

/** Cor do selo de urgência (classes badge-*). Urgente em vermelho. */
export const URGENCY_TONES: Record<TicketUrgency, "gray" | "blue" | "amber" | "red"> = {
  LOW: "gray",
  NORMAL: "blue",
  HIGH: "amber",
  URGENT: "red",
};

export const CHANNEL_LABELS: Record<TicketChannel, string> = {
  PHONE: "Telefone",
  WHATSAPP: "WhatsApp",
  IN_PERSON: "Presencial",
  EMAIL: "E-mail",
  OTHER: "Outro",
};

export const CHANNELS: TicketChannel[] = ["PHONE", "WHATSAPP", "IN_PERSON", "EMAIL", "OTHER"];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  NEW: "Novo",
  ANALYZING: "Em análise",
  CONVERTED: "Convertido",
  CANCELED: "Cancelado",
};

export const TICKET_STATUS_TONES: Record<TicketStatus, "blue" | "amber" | "green" | "gray"> = {
  NEW: "blue",
  ANALYZING: "amber",
  CONVERTED: "green",
  CANCELED: "gray",
};

/** Abas da caixa de entrada, na ordem do trabalho. Abre em "Novos". */
export const TICKET_TABS: { value: TicketStatus; label: string }[] = [
  { value: "NEW", label: "Novos" },
  { value: "ANALYZING", label: "Em análise" },
  { value: "CONVERTED", label: "Convertidos" },
  { value: "CANCELED", label: "Cancelados" },
];

/** Chamado ainda em aberto (pode editar, mudar de situação, converter ou cancelar)? */
export function isTicketOpen(status: TicketStatus): boolean {
  return status === "NEW" || status === "ANALYZING";
}

/** Começo da descrição para a lista (uma linha): corta na palavra e põe "…". */
export function descriptionPreview(text: string, max = 110): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** "EQ-0003 · Split 12.000 BTUs" */
export function equipmentLabel(equipment: Pick<TicketEquipment, "code" | "name">): string {
  return `${equipment.code} · ${equipment.name}`;
}

/** Telefone de quem pediu: o avulso ou o do cadastro do cliente (formatado). */
export function requesterPhone(ticket: Pick<TicketRow, "contactPhone" | "customer">): string {
  const phone = ticket.contactPhone || ticket.customer?.phone || "";
  return phone ? formatPhone(phone) : "";
}

/* ----------------------------------------------------------------------------------------
 * Selo "há X horas" (chamado Novo parado)
 * -------------------------------------------------------------------------------------- */

export type WaitingBadge = {
  text: string;
  /** recent: < 1 h · waiting: 1 h a 24 h · late: 1 dia ou mais (selo mais forte). */
  tone: "recent" | "waiting" | "late";
};

/**
 * Há quanto tempo o chamado está parado, a partir de `now` e da criação:
 * "agora", "há 5 min", "há 1 hora", "há 3 horas", "há 1 dia", "há 4 dias".
 * Data inválida ou no futuro (relógio do aparelho adiantado/atrasado) -> "agora".
 */
export function waitingBadge(now: Date | number, createdAt: string | Date): WaitingBadge {
  const nowMs = typeof now === "number" ? now : now.getTime();
  const created = new Date(createdAt).getTime();
  const minutes = Number.isFinite(created) ? Math.floor((nowMs - created) / 60_000) : 0;
  if (minutes < 1) return { text: "agora", tone: "recent" };
  if (minutes < 60) return { text: `há ${minutes} min`, tone: "recent" };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return { text: `há ${hours} ${hours === 1 ? "hora" : "horas"}`, tone: "waiting" };
  }
  const days = Math.floor(hours / 24);
  return { text: `há ${days} ${days === 1 ? "dia" : "dias"}`, tone: "late" };
}

/* ----------------------------------------------------------------------------------------
 * Histórico
 * -------------------------------------------------------------------------------------- */

/** Rótulo de uma situação vinda do histórico ("NEW" -> "Novo"); outro texto volta igual. */
function statusLabel(value: string | null): string {
  if (!value) return "—";
  return TICKET_STATUS_LABELS[value as TicketStatus] ?? value;
}

/** Frase do histórico: título + detalhe (de/para, motivo, código criado). */
export function describeTicketEvent(
  event: Pick<TicketEvent, "type" | "fromValue" | "toValue" | "note">,
): { title: string; detail: string } {
  const note = event.note?.trim() ?? "";
  switch (event.type) {
    case "CREATED":
      return { title: "Chamado registrado", detail: note };
    case "STATUS_CHANGED":
      if (event.toValue === "CANCELED") {
        return { title: "Cancelado", detail: note ? `Motivo: ${note}` : "" };
      }
      return {
        title: `${statusLabel(event.fromValue)} → ${statusLabel(event.toValue)}`,
        detail: note,
      };
    case "UPDATED":
      // Troca de urgência: o servidor grava de/para com os rótulos ("Normal" -> "Urgente").
      if (event.fromValue || event.toValue) {
        return {
          title: "Urgência alterada",
          detail: `${event.fromValue ?? "—"} → ${event.toValue ?? "—"}`,
        };
      }
      return { title: "Chamado editado", detail: note ? `Mudou: ${note}` : "Dados alterados" };
    case "CONVERTED":
      return { title: "Convertido", detail: note ? `Criado: ${note}` : "" };
    default:
      return { title: "Atualização", detail: note };
  }
}

/* ----------------------------------------------------------------------------------------
 * Formulário rápido
 * -------------------------------------------------------------------------------------- */

/** Limites (iguais aos do servidor). */
export const TICKET_LIMITS = {
  description: 2000,
  descriptionMin: 3,
  contactName: 120,
  address: 300,
  cancelReason: 500,
  cancelReasonMin: 3,
} as const;

export type TicketFormValues = {
  /** Cliente do cadastro (vazio = chamado avulso). */
  customerId: string;
  contactName: string;
  contactPhone: string;
  address: string;
  description: string;
  urgency: TicketUrgency;
  channel: TicketChannel;
  /** Equipamento do cliente (opcional; só com cliente do cadastro). */
  equipmentId: string;
};

export const EMPTY_TICKET_FORM: TicketFormValues = {
  customerId: "",
  contactName: "",
  contactPhone: "",
  address: "",
  description: "",
  urgency: "NORMAL",
  channel: "PHONE",
  equipmentId: "",
};

/** Erros por campo, com as chaves da API (customerId, contactPhone, description...). */
export type TicketFormErrors = Partial<Record<keyof TicketFormValues, string>>;

/**
 * Validação do registro rápido:
 * - cliente do cadastro OU nome de quem pediu (um dos dois);
 * - telefone avulso é opcional, mas se vier precisa de DDD + número (10 ou 11 dígitos);
 * - descrição de 3 a 2000 letras; nome e endereço dentro do limite.
 */
export function validateTicketForm(values: TicketFormValues): TicketFormErrors {
  const errors: TicketFormErrors = {};
  const avulso = !values.customerId;
  if (avulso && !values.contactName.trim()) {
    errors.customerId = "Escolha o cliente ou digite o nome de quem pediu.";
  }
  if (avulso && values.contactName.trim().length > TICKET_LIMITS.contactName) {
    errors.contactName = `Use no máximo ${TICKET_LIMITS.contactName} caracteres.`;
  }
  if (avulso && onlyDigits(values.contactPhone) && !isValidPhone(values.contactPhone)) {
    errors.contactPhone = "Telefone com DDD + número. Ex.: (11) 98888-1234.";
  }
  const description = values.description.trim();
  if (description.length < TICKET_LIMITS.descriptionMin) {
    errors.description = "Descreva o problema em pelo menos 3 letras.";
  } else if (description.length > TICKET_LIMITS.description) {
    errors.description = `Use no máximo ${TICKET_LIMITS.description} caracteres.`;
  }
  if (values.address.trim().length > TICKET_LIMITS.address) {
    errors.address = `Use no máximo ${TICKET_LIMITS.address} caracteres.`;
  }
  return errors;
}

export type TicketPayload = {
  customerId?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  address?: string | null;
  description: string;
  urgency: TicketUrgency;
  channel: TicketChannel;
  equipmentId?: string | null;
};

/**
 * Formulário -> corpo da API (chamar depois de validar).
 * - Com cliente: manda o cliente e o equipamento; o nome/telefone avulso não vai.
 * - Avulso: manda nome e telefone (só dígitos); equipamento não existe sem cliente.
 * - Registro novo: endereço vazio não vai (o servidor usa o do cadastro).
 * - Edição: manda tudo, inclusive vazios como null (limpar o campo).
 */
export function ticketPayload(values: TicketFormValues, mode: "create" | "edit"): TicketPayload {
  const address = values.address.trim();
  const base: TicketPayload = {
    description: values.description.trim(),
    urgency: values.urgency,
    channel: values.channel,
  };
  if (address) base.address = address;
  else if (mode === "edit") base.address = null;

  if (values.customerId) {
    return {
      ...base,
      customerId: values.customerId,
      ...(values.equipmentId || mode === "edit" ? { equipmentId: values.equipmentId || null } : {}),
    };
  }
  const phone = onlyDigits(values.contactPhone);
  return {
    ...base,
    ...(mode === "edit" ? { customerId: null, equipmentId: null } : {}),
    contactName: values.contactName.trim(),
    ...(phone ? { contactPhone: phone } : mode === "edit" ? { contactPhone: null } : {}),
  };
}

/** Chamado -> valores do formulário de edição. */
export function ticketFormValues(ticket: TicketRow): TicketFormValues {
  return {
    customerId: ticket.customerId ?? "",
    contactName: ticket.contactName ?? "",
    contactPhone: formatPhone(ticket.contactPhone),
    address: ticket.address ?? "",
    description: ticket.description,
    urgency: ticket.urgency,
    channel: ticket.channel,
    equipmentId: ticket.equipment?.id ?? "",
  };
}

/** Motivo do cancelamento: obrigatório, de 3 a 500 letras. */
export function validateCancelReason(reason: string): string | null {
  const text = reason.trim();
  if (text.length < TICKET_LIMITS.cancelReasonMin) {
    return "Explique o motivo em pelo menos 3 letras.";
  }
  if (text.length > TICKET_LIMITS.cancelReason) {
    return `Use no máximo ${TICKET_LIMITS.cancelReason} caracteres.`;
  }
  return null;
}

/* ----------------------------------------------------------------------------------------
 * "Cadastrar cliente" (chamado avulso): ida para /clientes/novo e volta para o chamado
 * -------------------------------------------------------------------------------------- */

/** Parâmetro que a tela do cliente põe na volta com o id do cliente criado. */
export const NEW_CUSTOMER_PARAM = "novoCliente";

const NEW_CUSTOMER_MARK = "chamado-novo-cliente:";

/** Marca (nesta aba) que a gestão saiu do chamado para cadastrar o cliente. */
export function markNewCustomer(ticketId: string): void {
  try {
    sessionStorage.setItem(NEW_CUSTOMER_MARK + ticketId, "1");
  } catch {
    // Sem sessionStorage (modo restrito): a volta só não liga sozinha.
  }
}

/** Lê e apaga a marca: true só se esta aba saiu deste chamado pelo "Cadastrar cliente". */
export function consumeNewCustomerMark(ticketId: string): boolean {
  try {
    const key = NEW_CUSTOMER_MARK + ticketId;
    const ok = sessionStorage.getItem(key) === "1";
    sessionStorage.removeItem(key);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Só aceita voltar para uma tela DESTE sistema: caminho que começa com "/" (e não "//" nem
 * "/\", que o navegador trataria como outro site). Evita "redirecionamento aberto".
 */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return null;
  }
  return /[\s]/.test(value) ? null : value;
}

/** "/clientes/novo?name=...&phone=...&returnTo=/chamados/abc" (só o que existir). */
export function newCustomerHref(input: {
  name?: string | null;
  phone?: string | null;
  returnTo: string;
}): string {
  const query = new URLSearchParams();
  if (input.name?.trim()) query.set("name", input.name.trim());
  const phone = onlyDigits(input.phone);
  if (phone) query.set("phone", phone);
  query.set("returnTo", input.returnTo);
  return `/clientes/novo?${query.toString()}`;
}

/** Lê a query de /clientes/novo: nome e telefone para preencher e para onde voltar. */
export function readCustomerPrefill(params: { get: (key: string) => string | null }): {
  name: string;
  phone: string;
  returnTo: string | null;
} {
  return {
    name: (params.get("name") ?? "").trim().slice(0, 120),
    phone: onlyDigits(params.get("phone")).slice(0, 11),
    returnTo: safeReturnTo(params.get("returnTo")),
  };
}

/** Endereço da volta com o cliente criado: "/chamados/abc?novoCliente=c1". */
export function customerReturnHref(returnTo: string, customerId: string): string {
  const [path, query = ""] = returnTo.split("?");
  const params = new URLSearchParams(query);
  params.set(NEW_CUSTOMER_PARAM, customerId);
  return `${path}?${params.toString()}`;
}

/* ----------------------------------------------------------------------------------------
 * Chamadas da API
 * -------------------------------------------------------------------------------------- */

const BASE = "/api/v1/tickets";

export const ticketPath = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

/** "/api/v1/tickets?page=1&pageSize=20&status=NEW&search=..." só com o que foi usado. */
export function ticketListPath(params: {
  page: number;
  pageSize?: number;
  search?: string;
  status?: TicketStatus | "";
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

/** Equipamentos ativos de um cliente (para o campo opcional do chamado). */
export function customerEquipmentPath(customerId: string): string {
  const query = new URLSearchParams({
    customerId,
    status: "active",
    page: "1",
    pageSize: "100",
  });
  return `/api/v1/equipment?${query.toString()}`;
}

export type ConvertQuoteResult = { created: boolean; quote: { id: string; code: string } };
export type ConvertWorkOrderResult = {
  created: boolean;
  workOrder: { id: string; code: string };
};

export const ticketsApi = {
  create: (body: TicketPayload) => apiFetch<TicketDetail>(BASE, { method: "POST", body }),
  update: (id: string, body: Partial<TicketPayload>) =>
    apiFetch<TicketDetail>(ticketPath(id), { method: "PATCH", body }),
  setStatus: (id: string, status: "NEW" | "ANALYZING") =>
    apiFetch<TicketDetail>(`${ticketPath(id)}/status`, { method: "POST", body: { status } }),
  cancel: (id: string, reason: string) =>
    apiFetch<TicketDetail>(`${ticketPath(id)}/cancel`, {
      method: "POST",
      body: { reason: reason.trim() },
    }),
  // 201 (criou) e 200 (já existia: o servidor é idempotente) levam ao mesmo lugar.
  convertToQuote: (id: string) =>
    apiFetch<ConvertQuoteResult>(`${ticketPath(id)}/convert/quote`, { method: "POST" }),
  convertToWorkOrder: (id: string, serviceId: string | null, paymentTerms?: PaymentTerms) =>
    apiFetch<ConvertWorkOrderResult>(`${ticketPath(id)}/convert/work-order`, {
      method: "POST",
      body: { ...(serviceId ? { serviceId } : {}), ...(paymentTerms ? { paymentTerms } : {}) },
    }),
};
