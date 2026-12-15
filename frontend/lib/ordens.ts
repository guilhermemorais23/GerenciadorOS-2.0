/**
 * Ordens de Serviço e Agenda (Fase D; data sem hora na Fase F): tipos da API, rótulos,
 * chamadas e regras puras (datas, totais, transições, agenda por dia). As telas só montam a
 * interface; o que é regra mora aqui para ser testado em tests/ordens.test.ts.
 * Quem decide de verdade é sempre o servidor — aqui é conforto (avisar antes de enviar).
 */
import { apiFetch } from "./api";
import type { EquipmentRef } from "./equipamentos";
import type { PaymentTerms } from "./financeiro";
import { parseMoneyToCents } from "./format";
import {
  PAYMENT_METHOD_LABELS,
  type CompletionPayload,
  type LatestReport,
  type PaymentMethod,
  type PaymentStatus,
} from "./relatorio";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API (base /api/v1/work-orders)
 * -------------------------------------------------------------------------------------- */

export type WorkOrderStatus =
  | "OPEN"
  | "SCHEDULED"
  | "IN_PROGRESS"
  | "WAITING"
  | "COMPLETED"
  | "CANCELED";
export type WorkOrderPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export type ItemKind = "SERVICE" | "MATERIAL";
/**
 * Orçamento da OS: APPROVED = aprovado pela gestão (itens mudam só com motivo; toda OS nova
 * nasce assim desde a Fase F, venha do cadastro de Orçamentos ou da "Nova OS" direta);
 * DRAFT = rascunho gravado na Fase E (não agenda, não inicia, não conclui); NONE = OS antiga.
 */
export type QuoteStatus = "NONE" | "DRAFT" | "APPROVED";

/** Cadastro ligado à OS. `archived` = arquivado depois (a OS antiga continua com o nome). */
export type LinkedRef = { id: string; name: string; archived: boolean };

export type WorkOrderSummaryRow = {
  id: string;
  number: number;
  /** "OS-00012" */
  code: string;
  title: string;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  address: string | null;
  /** Data do atendimento, só o dia ("2026-12-10"). Null = sem data (ou OS antiga com hora). */
  scheduledDate: string | null;
  /** Agendamento com hora: só nas OS de antes da Fase F. */
  scheduledStart: string | null;
  scheduledEnd: string | null;
  /** Dia marcado já resolvido pelo servidor: o scheduledDate ou o dia do início (OS antiga). */
  scheduledDay: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  totalCents: number;
  quoteStatus: QuoteStatus;
  /** Situação do pagamento (null = não informado, conta como "a receber"). */
  paymentStatus: PaymentStatus | null;
  /** Orçamento que gerou esta OS (null na OS aberta direto ou antiga). */
  quote: { id: string; code: string } | null;
  createdAt: string;
  updatedAt: string;
  /** Em aberto com o dia marcado já passado (calculado no servidor). */
  overdue: boolean;
  customer: LinkedRef;
  technician: LinkedRef | null;
  service: LinkedRef | null;
};

export type WorkOrderItem = {
  id: string;
  kind: ItemKind;
  serviceId: string | null;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  /**
   * Material lançado pelo técnico (OS antigas, antes do orçamento) com preço "a definir pela
   * gestão" (unitPriceCents 0). Enquanto houver item assim, a OS não pode ser concluída nem
   * ter o orçamento aprovado (409 PRICE_PENDING).
   */
  pricePending: boolean;
};

export type WorkOrderEventType =
  | "CREATED"
  | "STATUS_CHANGED"
  | "ASSIGNED"
  | "RESCHEDULED"
  | "UPDATED"
  | "REOPENED"
  | "REPORT_GENERATED"
  | "REPORT_FAILED"
  | "REPORT_SENT"
  | "REPORT_SEND_FAILED"
  | "SIGNED"
  | "QUOTE_APPROVED"
  | "QUOTE_AMENDED"
  | "PAYMENT_UPDATED"
  // Condição de pagamento trocada (Fase H): fromValue/toValue = texto antes/depois.
  | "PAYMENT_TERMS_UPDATED";

export type WorkOrderEvent = {
  id: string;
  type: WorkOrderEventType;
  fromValue: string | null;
  toValue: string | null;
  /** Observação do evento (na reabertura, o motivo informado pela gestão). */
  note?: string | null;
  userName: string;
  createdAt: string;
};

export type WorkOrderDetail = Omit<WorkOrderSummaryRow, "customer" | "technician"> & {
  description: string | null;
  /** Data e nome de quem aprovou o orçamento (null em rascunho e nas OS antigas). */
  quoteApprovedAt: string | null;
  quoteApprovedBy: string | null;
  /** Relatório de conclusão (vai no PDF): o técnico preenche serviço realizado e observações. */
  workPerformed: string | null;
  technicianNotes: string | null;
  /** Pagamento e garantia: só a gestão preenche. */
  paymentMethod: PaymentMethod | null;
  /** Quando foi marcada como paga (Financeiro). */
  paidAt: string | null;
  /** "Este serviço tem garantia?" Ligada = dias de 1 a 3650; desligada = sem bloco no PDF. */
  warrantyEnabled: boolean;
  warrantyDays: number | null;
  /** Última versão do PDF (null = OS ainda sem PDF). */
  latestReport: LatestReport | null;
  customer: LinkedRef & {
    type: "COMPANY" | "PERSON";
    phone: string | null;
    email: string | null;
    city: string | null;
    address: string | null;
  };
  technician: (LinkedRef & { phone: string | null; specialty: string | null }) | null;
  items: WorkOrderItem[];
  events: WorkOrderEvent[];
  /** Equipamentos atendidos (Fase G); vazio = nenhum. Pode ter arquivado já ligado. */
  equipment: EquipmentRef[];
  /** OS de preventiva gerada por um contrato (Fase G). */
  contract: { id: string; code: string; title: string } | null;
  /** Dia da preventiva ("AAAA-MM-DD") que esta OS atende; null fora de contrato. */
  contractPeriod: string | null;
  /** Chamado que virou esta OS (Fase G). */
  ticket: { id: string; code: string } | null;
  /** O que ESTE usuário pode fazer nesta OS (decidido pelo servidor). */
  permissions: {
    canEdit: boolean;
    canEditAll: boolean;
    canAssign: boolean;
    /** Pode definir/alterar preço dos itens (só gestão e OS não finalizada). */
    canEditPrices: boolean;
    /** Pode mexer nos itens (só a gestão, OS não finalizada). O técnico só vê. */
    canEditItems: boolean;
    /** Pode aprovar o orçamento (gestão, OS em aberto e orçamento em rascunho). */
    canApproveQuote: boolean;
    /** Orçamento aprovado: mudar os itens pede motivo (itemsChangeReason, "aditivo"). */
    itemsChangeNeedsReason: boolean;
    /** Pode reabrir a OS concluída (só gestão). */
    canReopen: boolean;
    /** Pode tirar/apagar fotos e coletar assinaturas (quem edita, OS não finalizada). */
    canCollect: boolean;
    /** Pode enviar o PDF ao cliente (só a gestão, OS concluída com PDF pronto). */
    canSendReport: boolean;
    /** Pode pedir "Gerar de novo" (OS concluída e a última versão não está pronta). */
    canRegenerateReport: boolean;
    /** Pode baixar o PDF e ver os envios (técnico não). Ausente = pode. */
    canDownloadReport?: boolean;
    transitions: WorkOrderStatus[];
  };
};

/** Linha da agenda: a OS com o dia marcado (scheduledDay) sempre preenchido. */
export type AgendaRow = WorkOrderSummaryRow;

export type DashboardSummary = {
  byStatus: Partial<Record<WorkOrderStatus, number>>;
  total: number;
  open: number;
  inProgress: number;
  overdue: number;
  completedInPeriod: number;
  createdInPeriod: number;
  upcoming: number;
  unassigned: number;
  daily: { date: string; created: number; completed: number }[];
  team: {
    id: string;
    name: string;
    specialty: string | null;
    inProgress: number;
    scheduledToday: number;
  }[];
};

/* ----------------------------------------------------------------------------------------
 * Rótulos
 * -------------------------------------------------------------------------------------- */

export const STATUS_LABELS: Record<WorkOrderStatus, string> = {
  OPEN: "Aberta",
  SCHEDULED: "Agendada",
  IN_PROGRESS: "Em andamento",
  WAITING: "Aguardando",
  COMPLETED: "Concluída",
  CANCELED: "Cancelada",
};

/** Cor do selo de status (classes badge-*). */
export const STATUS_TONES: Record<WorkOrderStatus, "blue" | "green" | "amber" | "red" | "gray"> = {
  OPEN: "gray",
  SCHEDULED: "amber",
  IN_PROGRESS: "blue",
  WAITING: "gray",
  COMPLETED: "green",
  CANCELED: "red",
};

/** Texto do botão que leva a cada status (na tela de detalhe). */
export const TRANSITION_LABELS: Record<WorkOrderStatus, string> = {
  OPEN: "Desagendar",
  SCHEDULED: "Marcar como agendada",
  IN_PROGRESS: "Iniciar atendimento",
  WAITING: "Pausar (aguardando)",
  COMPLETED: "Concluir OS",
  CANCELED: "Cancelar OS",
};

export const PRIORITY_LABELS: Record<WorkOrderPriority, string> = {
  LOW: "Baixa",
  MEDIUM: "Média",
  HIGH: "Alta",
  URGENT: "Urgente",
};

export const PRIORITIES: WorkOrderPriority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

/** Classe CSS da prioridade (as classes antigas usam o rótulo em minúsculas). */
export function priorityClass(priority: WorkOrderPriority): string {
  return `priority priority-${PRIORITY_LABELS[priority].toLowerCase()}`;
}

/** Status exibido: "Atrasada" tem precedência quando o prazo passou. */
export function displayStatus(row: { status: WorkOrderStatus; overdue: boolean }): {
  label: string;
  tone: "blue" | "green" | "amber" | "red" | "gray";
} {
  if (row.overdue) return { label: "Atrasada", tone: "red" };
  return { label: STATUS_LABELS[row.status], tone: STATUS_TONES[row.status] };
}

/** Abas da lista de OS: valor enviado à API e rótulo. "overdue" vira ?overdue=true. */
export const LIST_TABS: { value: "" | WorkOrderStatus | "overdue"; label: string }[] = [
  { value: "", label: "Todas" },
  { value: "OPEN", label: "Abertas" },
  { value: "SCHEDULED", label: "Agendadas" },
  { value: "IN_PROGRESS", label: "Em andamento" },
  { value: "WAITING", label: "Aguardando" },
  { value: "COMPLETED", label: "Concluídas" },
  { value: "CANCELED", label: "Canceladas" },
  { value: "overdue", label: "Atrasadas" },
];

/* ----------------------------------------------------------------------------------------
 * Chamadas da API
 * -------------------------------------------------------------------------------------- */

const BASE = "/api/v1/work-orders";

export type OrderListParams = {
  page: number;
  pageSize?: number;
  search?: string;
  tab?: "" | WorkOrderStatus | "overdue";
  priority?: "" | WorkOrderPriority;
  technicianId?: string;
  customerId?: string;
  /** Datas do período no formato do <input type="date"> ("2026-12-01"), horário local. */
  fromDate?: string;
  toDate?: string;
};

/** Monta "/api/v1/work-orders?page=1&pageSize=20&status=..." só com os filtros preenchidos. */
export function orderListPath(params: OrderListParams): string {
  const query = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize ?? 20),
  });
  const search = params.search?.trim();
  if (search) query.set("search", search);
  if (params.tab === "overdue") query.set("overdue", "true");
  else if (params.tab) query.set("status", params.tab);
  if (params.priority) query.set("priority", params.priority);
  if (params.technicianId) query.set("technicianId", params.technicianId);
  if (params.customerId) query.set("customerId", params.customerId);
  // O período é por dia inteiro: do início do dia "de" até o fim do dia "até".
  const from = params.fromDate ? localDateToDate(params.fromDate) : null;
  const to = params.toDate ? localDateToDate(params.toDate) : null;
  if (from) query.set("from", from.toISOString());
  if (to) query.set("to", addDays(to, 1).toISOString());
  // Período e "atrasadas" dependem do dia local: manda o fuso do navegador (Brasília = -180).
  if (from || to || params.tab === "overdue") {
    query.set("utcOffsetMinutes", String(-(from ?? to ?? new Date()).getTimezoneOffset()));
  }
  return `${BASE}?${query.toString()}`;
}

export const orderPath = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

/** Período do painel (últimos N dias até agora) com o fuso do navegador. */
export function summaryPath(days: number, now: Date = new Date()): string {
  const to = addDays(startOfDay(now), 1);
  const from = addDays(to, -days);
  const query = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
    utcOffsetMinutes: String(-now.getTimezoneOffset()),
  });
  return `${BASE}/summary?${query.toString()}`;
}

/** Agenda do período (meia-noite local de `from` até a de `to`), com o fuso do navegador. */
export function agendaPath(from: Date, to: Date, technicianId?: string): string {
  const query = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
    utcOffsetMinutes: String(-from.getTimezoneOffset()),
  });
  if (technicianId) query.set("technicianId", technicianId);
  return `${BASE}/agenda?${query.toString()}`;
}

/**
 * Corpo de criar/editar. Data do atendimento só com o dia ("2026-12-10"); null = remover.
 * Inclui os campos do relatório de conclusão (serviço realizado, observações, pagamento e
 * garantia).
 */
export type OrderPayload = CompletionPayload & {
  /** Condição de pagamento (Fase H), só na Nova OS. Sem ela: à vista. */
  paymentTerms?: PaymentTerms;
  customerId?: string;
  title?: string;
  description?: string;
  priority?: WorkOrderPriority;
  address?: string;
  serviceId?: string | null;
  technicianId?: string | null;
  scheduledDate?: string | null;
  items?: {
    id?: string;
    kind: ItemKind;
    serviceId?: string | null;
    description: string;
    quantity: number;
    /**
     * Ausente = o servidor decide: item salvo mantém o preço gravado (ou continua "a
     * definir", nas OS antigas) e serviço novo usa o preço do cadastro.
     */
    unitPriceCents?: number;
  }[];
  /** Motivo da mudança nos itens de um orçamento já aprovado (aditivo, 3 a 500 letras). */
  itemsChangeReason?: string;
  /**
   * Equipamentos atendidos (Fase G), do mesmo cliente, até 20. Na edição, a lista completa
   * substitui a anterior. O técnico nunca manda (403).
   */
  equipmentIds?: string[];
};

export const ordersApi = {
  create: (body: OrderPayload) => apiFetch<WorkOrderDetail>(BASE, { method: "POST", body }),
  update: (id: string, body: OrderPayload) =>
    apiFetch<WorkOrderDetail>(orderPath(id), { method: "PATCH", body }),
  // Concluir gera o PDF antes de responder: dá mais tempo para o servidor.
  changeStatus: (id: string, status: WorkOrderStatus) =>
    apiFetch<WorkOrderDetail>(`${orderPath(id)}/status`, {
      method: "POST",
      body: { status },
      timeoutMs: status === "COMPLETED" ? 90_000 : undefined,
    }),
  /** Reabre uma OS concluída (só gestão): volta para "Em andamento" e o motivo vai ao histórico. */
  reopen: (id: string, reason: string) =>
    apiFetch<WorkOrderDetail>(`${orderPath(id)}/reopen`, {
      method: "POST",
      body: { reason: reason.trim() },
    }),
  /** Aprova o orçamento (só a gestão; 409 com mensagem pronta se não der). */
  approveQuote: (id: string) =>
    apiFetch<WorkOrderDetail>(`${orderPath(id)}/quote/approve`, { method: "POST" }),
};

/* ----------------------------------------------------------------------------------------
 * Orçamento antes da execução (espelho de backend/.../work-order-rules.ts)
 * -------------------------------------------------------------------------------------- */

/** Próximos status possíveis pelo caminho normal (igual ao servidor). */
export const STATUS_TRANSITIONS: Record<WorkOrderStatus, readonly WorkOrderStatus[]> = {
  OPEN: ["SCHEDULED", "IN_PROGRESS", "CANCELED"],
  SCHEDULED: ["OPEN", "IN_PROGRESS", "WAITING", "CANCELED"],
  IN_PROGRESS: ["WAITING", "COMPLETED", "CANCELED"],
  WAITING: ["SCHEDULED", "IN_PROGRESS", "CANCELED"],
  COMPLETED: [],
  CANCELED: [],
};

/** O técnico só inicia, pausa e conclui (cancelar e agendar são da gestão). */
const TECHNICIAN_TARGETS: readonly WorkOrderStatus[] = ["IN_PROGRESS", "WAITING", "COMPLETED"];

/** Status que esperam o orçamento aprovado (agendar, iniciar, pausar e concluir). */
export const QUOTE_GATED_TARGETS: readonly WorkOrderStatus[] = [
  "SCHEDULED",
  "IN_PROGRESS",
  "WAITING",
  "COMPLETED",
];

/**
 * Botões de status que existiriam se o orçamento estivesse aprovado. Com o orçamento em
 * rascunho o servidor tira esses status de `permissions.transitions`; a tela mostra os
 * botões desativados, com a explicação. Fora do rascunho (ou sem poder editar): nenhum.
 */
export function quoteBlockedTransitions(
  order: {
    status: WorkOrderStatus;
    quoteStatus: QuoteStatus;
    scheduledDay: string | null;
    permissions: { canEdit: boolean; transitions: readonly WorkOrderStatus[] };
  },
  options: { isTechnician: boolean },
): WorkOrderStatus[] {
  if (order.quoteStatus !== "DRAFT" || !order.permissions.canEdit) return [];
  return (STATUS_TRANSITIONS[order.status] ?? []).filter(
    (target) =>
      QUOTE_GATED_TARGETS.includes(target) &&
      !order.permissions.transitions.includes(target) &&
      (!options.isTechnician || TECHNICIAN_TARGETS.includes(target)) &&
      // "Agendada" exige data marcada (que só existe com o orçamento aprovado).
      (target !== "SCHEDULED" || order.scheduledDay !== null),
  );
}

/** Explicação dos botões travados pelo orçamento em rascunho. */
export function quoteDraftHint(isTechnician: boolean): string {
  return isTechnician
    ? "O orçamento desta OS ainda está em rascunho. Espere a gestão aprovar para iniciar o atendimento."
    : "Orçamento em rascunho: aprove o orçamento para agendar, iniciar ou concluir a OS. Antes disso, dá para editar, atribuir o técnico ou cancelar.";
}

/**
 * Selo do orçamento na OS: "Orçamento (rascunho)", "Orçamento aprovado em 07/12 por Ana"
 * ou nada (OS antiga, sem orçamento).
 */
export function quoteBadge(order: {
  quoteStatus: QuoteStatus;
  quoteApprovedAt: string | null;
  quoteApprovedBy: string | null;
}): { label: string; tone: "amber" | "green" } | null {
  if (order.quoteStatus === "DRAFT") return { label: "Orçamento (rascunho)", tone: "amber" };
  if (order.quoteStatus !== "APPROVED") return null;
  const date = order.quoteApprovedAt ? new Date(order.quoteApprovedAt) : null;
  const when =
    date && !Number.isNaN(date.getTime())
      ? ` em ${pad(date.getDate())}/${pad(date.getMonth() + 1)}`
      : "";
  const who = order.quoteApprovedBy?.trim() ? ` por ${order.quoteApprovedBy.trim()}` : "";
  return { label: `Orçamento aprovado${when}${who}`, tone: "green" };
}

/** Limites do motivo do aditivo (iguais aos do servidor). */
export const ITEMS_CHANGE_REASON_MIN = 3;
export const ITEMS_CHANGE_REASON_MAX = 500;

/** Motivo da alteração dos itens (aditivo): devolve o erro, ou null quando está ok. */
export function validateItemsChangeReason(reason: string): string | null {
  const text = reason.trim();
  if (!text) return "Informe o motivo da alteração (aditivo).";
  if (text.length < ITEMS_CHANGE_REASON_MIN) return "Explique o motivo em pelo menos 3 letras.";
  if (text.length > ITEMS_CHANGE_REASON_MAX) {
    return `Use no máximo ${ITEMS_CHANGE_REASON_MAX} caracteres.`;
  }
  return null;
}

/* ----------------------------------------------------------------------------------------
 * Datas. A data do atendimento é só o DIA ("2026-12-10", sem hora nem fuso). Os períodos
 * de busca usam o horário local do navegador e vão para a API em ISO (UTC).
 * -------------------------------------------------------------------------------------- */

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-06" (input type=date) -> meia-noite local. Inválido -> null. */
export function localDateToDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return date.getDate() === Number(m[3]) && date.getMonth() === Number(m[2]) - 1 ? date : null;
}

/** "2026-12-10" é um dia que existe (2000 a 2100)? Igual à regra do servidor. */
export function isValidDayKey(value: string): boolean {
  const date = localDateToDate(value);
  return date !== null && date.getFullYear() >= 2000 && date.getFullYear() <= 2100;
}

/**
 * Dia da OS para o formulário ("2026-12-10"): o dia gravado ou, na OS antiga com hora, o dia
 * local do início. Vazio = sem data.
 */
export function orderDayInput(order: {
  scheduledDate: string | null;
  scheduledStart: string | null;
}): string {
  if (order.scheduledDate) return order.scheduledDate;
  return order.scheduledStart ? dateToLocalDay(new Date(order.scheduledStart)) : "";
}

/** Date -> "2026-12-06" (input type=date). */
export function dateToLocalDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, days: number): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + days);
  return copy;
}

/** Segunda-feira da semana de `d` (a agenda começa na segunda). */
export function startOfWeek(d: Date): Date {
  const day = startOfDay(d);
  return addDays(day, -((day.getDay() + 6) % 7));
}

export function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "06 dez, 14:30" — formato curto e estável (não depende do idioma do navegador). */
export function formatDateTime(value: string | Date | null): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return `${pad(d.getDate())} ${MONTHS[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const WEEKDAYS_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "2026-12-10" -> "qui, 10 dez 2026" (sem hora). Vazio/inválido -> "Sem data marcada". */
export function formatDay(day: string | null | undefined): string {
  const date = day ? localDateToDate(day) : null;
  if (!date) return "Sem data marcada";
  return `${WEEKDAYS_SHORT[date.getDay()]}, ${pad(date.getDate())} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** "2026-12-10" -> "10/12/2026" (histórico). Outro formato volta como veio. */
export function formatDayShort(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : day;
}

/** "06 dez – 12 dez, 2026" (rótulo da semana na agenda). */
export function formatWeekRange(monday: Date): string {
  const sunday = addDays(monday, 6);
  const day = (d: Date) => `${pad(d.getDate())} ${MONTHS[d.getMonth()]}`;
  return `${day(monday)} – ${day(sunday)}, ${sunday.getFullYear()}`;
}

/* ----------------------------------------------------------------------------------------
 * Agenda por dia (sem horário)
 * -------------------------------------------------------------------------------------- */

/**
 * Agrupa as OS por dia ("2026-12-10" -> lista), na ordem em que vieram da API (por número).
 * OS sem dia marcado ficam de fora.
 */
export function rowsByDay<T extends { scheduledDay: string | null }>(rows: readonly T[]) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    if (!row.scheduledDay) continue;
    const list = map.get(row.scheduledDay) ?? [];
    list.push(row);
    map.set(row.scheduledDay, list);
  }
  return map;
}

/** Cor do bloco na agenda conforme o status. */
export function agendaColor(status: WorkOrderStatus): "blue" | "amber" | "purple" | "green" {
  if (status === "IN_PROGRESS") return "amber";
  if (status === "WAITING") return "purple";
  if (status === "COMPLETED") return "green";
  return "blue";
}

/** Soma das horas agendadas (para o resumo da agenda): 150 min -> "2h30". */
export function formatHours(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = Math.round(totalMinutes % 60);
  return m ? `${h}h${pad(m)}` : `${h}h`;
}

/* ----------------------------------------------------------------------------------------
 * Itens e formulário
 * -------------------------------------------------------------------------------------- */

/** Linha editável de item no formulário (valores como digitados). */
export type ItemDraft = {
  /** Chave da linha na tela (id do item salvo ou um id temporário). */
  key: string;
  /** Id do item já salvo na OS (ausente em item novo). */
  id?: string;
  kind: ItemKind;
  serviceId: string | null;
  description: string;
  quantity: string;
  price: string;
  /**
   * Preço "a definir pela gestão": item salvo assim no servidor (OS antigas; o técnico não
   * lança mais itens). Com o campo de valor vazio, o preço não é enviado.
   */
  pricePending?: boolean;
};

/** Maior quantidade aceita (igual ao servidor). */
export const MAX_QUANTITY = 10_000;
/** A quantidade é guardada em milésimos (3 casas decimais). */
const QUANTITY_SCALE = 1000;

/**
 * Quantidade digitada -> número (ou null se inválida). Aceita vírgula ou ponto como
 * separador decimal ("1,5", "1.5", "0,25", "2") com até 3 casas; precisa ser maior que
 * zero e no máximo 10.000. Não aceita separador de milhar nem sinal.
 * A conta é feita em milésimos inteiros para não sofrer com arredondamento de ponto flutuante.
 */
export function parseQuantity(value: string): number | null {
  const m = /^(\d{1,5})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!m) return null;
  const milli = Number(m[1]) * QUANTITY_SCALE + Number((m[2] ?? "").padEnd(3, "0"));
  if (milli <= 0 || milli > MAX_QUANTITY * QUANTITY_SCALE) return null;
  return milli / QUANTITY_SCALE;
}

/** Quantidade -> milésimos inteiros (1.5 -> 1500), como o servidor guarda. */
export function quantityToMilli(quantity: number): number {
  return Math.round(quantity * QUANTITY_SCALE);
}

/**
 * Quantidade no formato brasileiro, sem zeros sobrando: 1.5 -> "1,5", 2 -> "2",
 * 0.25 -> "0,25". Sem separador de milhar, para o texto voltar igual em parseQuantity.
 */
export function formatQuantity(quantity: number): string {
  const milli = quantityToMilli(quantity);
  const whole = Math.floor(milli / QUANTITY_SCALE);
  const fraction = String(milli % QUANTITY_SCALE)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole},${fraction}` : String(whole);
}

/**
 * Total da linha em centavos, IGUAL ao servidor: quantidade x valor unitário, arredondando
 * o meio centavo para cima (1,5 x R$ 3,33 = R$ 4,995 -> R$ 5,00). O total da OS é a soma
 * das linhas já arredondadas.
 */
export function itemTotalCents(quantity: number, unitPriceCents: number): number {
  const milli = quantityToMilli(quantity);
  return Math.floor((milli * unitPriceCents + QUANTITY_SCALE / 2) / QUANTITY_SCALE);
}

/** A linha está com preço "a definir" (marcada como pendente e sem valor digitado)? */
export function isDraftPricePending(item: Pick<ItemDraft, "price" | "pricePending">): boolean {
  return Boolean(item.pricePending) && !item.price.trim();
}

/** Total da linha em centavos (0 se a quantidade ou o valor estão inválidos ou "a definir"). */
export function draftTotal(item: Pick<ItemDraft, "quantity" | "price" | "pricePending">): number {
  if (isDraftPricePending(item)) return 0;
  const quantity = parseQuantity(item.quantity);
  const price = parseMoneyToCents(item.price);
  return quantity === null || price === null ? 0 : itemTotalCents(quantity, price);
}

/** Total da OS mostrado na tela enquanto edita (o servidor recalcula ao salvar). */
export function draftsTotal(
  items: Pick<ItemDraft, "quantity" | "price" | "pricePending">[],
): number {
  return items.reduce((sum, item) => sum + draftTotal(item), 0);
}

/** Só há o que pagar quando o total dos itens é maior que zero (OS sem itens não tem cobrança). */
export function hasPayableTotal(totalCents: number): boolean {
  return totalCents > 0;
}

/**
 * Regras do formulário de OS:
 * - `itemsLocked` = quem edita NÃO mexe nos itens (técnico, em qualquer OS): a lista
 *   aparece só para leitura, não é validada e NÃO vai na requisição (o servidor daria 403);
 * - `scheduleBlocked` = orçamento em rascunho: não dá para marcar data (409 no servidor).
 */
export type ItemRules = {
  itemsLocked?: boolean;
  scheduleBlocked?: boolean;
};

export type OrderFormValues = {
  customerId: string;
  title: string;
  description: string;
  priority: WorkOrderPriority;
  address: string;
  serviceId: string;
  technicianId: string;
  /** Data do atendimento ("2026-12-10"), opcional. Sem hora. */
  date: string;
  items: ItemDraft[];
};

export type OrderFormErrors = Record<string, string>;

/** Validação antes de enviar. Devolve erros por campo (as chaves batem com a API). */
export function validateOrderForm(values: OrderFormValues, rules: ItemRules = {}): OrderFormErrors {
  const errors: OrderFormErrors = {};
  if (!values.customerId) errors.customerId = "Escolha o cliente.";
  const title = values.title.trim();
  if (title.length < 3) errors.title = "Descreva o problema (pelo menos 3 letras).";
  else if (title.length > 120) errors.title = "Use no máximo 120 caracteres.";
  if (values.description.length > 2000) errors.description = "Use no máximo 2000 caracteres.";
  if (values.address.length > 300) errors.address = "Use no máximo 300 caracteres.";
  if (values.date && !isValidDayKey(values.date)) errors.scheduledDate = "Data inválida.";
  else if (rules.scheduleBlocked && values.date) {
    errors.scheduledDate = "Aprove o orçamento antes de agendar a OS.";
  }
  // Itens travados (técnico): não vão na requisição, então não há o que validar.
  if (rules.itemsLocked) return errors;
  if (values.items.length > 50) errors.items = "No máximo 50 itens por OS.";
  values.items.forEach((item, i) => {
    if (!item.description.trim()) errors[`items.${i}.description`] = "Informe a descrição.";
    if (parseQuantity(item.quantity) === null) {
      errors[`items.${i}.quantity`] = "Maior que 0 e até 10.000, com até 3 casas (ex.: 1,5).";
    }
    // Preço "a definir" (OS antiga) deixado em branco: o valor não vai à API.
    if (isDraftPricePending(item)) return;
    const price = parseMoneyToCents(item.price);
    if (price === null) errors[`items.${i}.unitPriceCents`] = "Valor inválido.";
    else if (price > 100_000_000) errors[`items.${i}.unitPriceCents`] = "Valor muito alto.";
  });
  return errors;
}

/**
 * Itens do formulário -> corpo da API (só chamar depois de validar; só a gestão manda).
 * Item "a definir" (OS antiga) deixado em branco segue sem preço (continua pendente).
 */
export function itemsPayload(items: ItemDraft[]): NonNullable<OrderPayload["items"]> {
  return items.map((item) => ({
    ...(item.id ? { id: item.id } : {}),
    kind: item.kind,
    ...(item.id ? {} : { serviceId: item.serviceId }),
    description: item.description.trim(),
    quantity: parseQuantity(item.quantity) ?? 1,
    ...(isDraftPricePending(item) ? {} : { unitPriceCents: parseMoneyToCents(item.price) ?? 0 }),
  }));
}

/**
 * O que quem edita pode fazer com os itens. Regra nova (orçamento antes da execução): os
 * itens são da gestão em QUALQUER OS. O técnico só vê — não adiciona, não remove e não
 * muda descrição, quantidade nem preço (o servidor responde 403 ITEM_LOCKED/QUOTE_LOCKED).
 */
export function itemEditRules(rules: ItemRules = {}): {
  canAdd: boolean;
  canRemove: boolean;
  canEdit: boolean;
} {
  const editable = !rules.itemsLocked;
  return { canAdd: editable, canRemove: editable, canEdit: editable };
}

/**
 * Os itens da tela são diferentes dos gravados? (mesma ordem, tipo, descrição, quantidade e
 * preço — igual à comparação do servidor). Itens iguais não pedem motivo do aditivo e nem
 * precisam ir na requisição.
 */
export function itemsChanged(
  drafts: readonly Pick<
    ItemDraft,
    "id" | "kind" | "description" | "quantity" | "price" | "pricePending"
  >[],
  saved: readonly Pick<
    WorkOrderItem,
    "id" | "kind" | "description" | "quantity" | "unitPriceCents" | "pricePending"
  >[],
): boolean {
  if (drafts.length !== saved.length) return true;
  return drafts.some((draft, i) => {
    const item = saved[i]!;
    if (!draft.id || draft.id !== item.id || draft.kind !== item.kind) return true;
    if (draft.description.trim() !== item.description) return true;
    const quantity = parseQuantity(draft.quantity);
    if (quantity === null || quantityToMilli(quantity) !== quantityToMilli(item.quantity)) {
      return true;
    }
    // Preço "a definir" em branco = continua pendente; senão o valor tem que bater.
    if (isDraftPricePending(draft)) return !item.pricePending;
    return item.pricePending || parseMoneyToCents(draft.price) !== item.unitPriceCents;
  });
}

/** Quantos itens da OS estão com preço "a definir pela gestão". */
export function pendingPriceCount(items: readonly Pick<WorkOrderItem, "pricePending">[]): number {
  return items.filter((item) => item.pricePending).length;
}

/* ----------------------------------------------------------------------------------------
 * Reabertura
 * -------------------------------------------------------------------------------------- */

/** Limites do motivo da reabertura (iguais aos do servidor). */
export const REOPEN_REASON_MIN = 3;
export const REOPEN_REASON_MAX = 500;

/** Motivo da reabertura: devolve a mensagem de erro, ou null quando está ok. */
export function validateReopenReason(reason: string): string | null {
  const text = reason.trim();
  if (text.length < REOPEN_REASON_MIN) return "Explique o motivo em pelo menos 3 letras.";
  if (text.length > REOPEN_REASON_MAX) return `Use no máximo ${REOPEN_REASON_MAX} caracteres.`;
  return null;
}

/* ----------------------------------------------------------------------------------------
 * Histórico
 * -------------------------------------------------------------------------------------- */

/** "v2" -> "Versão 2" (versão do PDF gravada no histórico). */
function reportVersionLabel(value: string | null): string {
  const number = /^v?(\d+)$/.exec(value ?? "")?.[1];
  return number ? `Versão ${number}` : "Nova versão";
}

/** Frase do histórico: "Status: Aberta → Em andamento", "Técnico: Carlos Silva" etc. */
export function describeEvent(
  event: Pick<WorkOrderEvent, "type" | "fromValue" | "toValue" | "note">,
): {
  title: string;
  detail: string;
} {
  const status = (v: string | null) => (v ? (STATUS_LABELS[v as WorkOrderStatus] ?? v) : "—");
  switch (event.type) {
    case "CREATED":
      // note = "Criada a partir do orçamento ORC-00001" (OS que veio de um orçamento).
      return {
        title: "OS criada",
        detail: event.note?.trim()
          ? `${event.note.trim()} · Status inicial: ${status(event.toValue)}`
          : `Status inicial: ${status(event.toValue)}`,
      };
    case "STATUS_CHANGED":
      return {
        title: `Status: ${status(event.toValue)}`,
        detail: `${status(event.fromValue)} → ${status(event.toValue)}`,
      };
    case "ASSIGNED":
      return event.toValue
        ? {
            title: "Técnico designado",
            detail: event.fromValue
              ? `${event.fromValue} → ${event.toValue}`
              : `${event.toValue} foi vinculado à OS`,
          }
        : { title: "Técnico removido", detail: `${event.fromValue ?? "—"} saiu da OS` };
    case "RESCHEDULED": {
      // Fase F: dias "2026-12-10"; antes: data e hora em ISO (histórico antigo).
      const when = (v: string) =>
        /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDayShort(v) : formatDateTime(v);
      return event.toValue
        ? {
            title: event.fromValue ? "Reagendada" : "Agendada",
            detail: event.fromValue
              ? `${when(event.fromValue)} → ${when(event.toValue)}`
              : `Para ${when(event.toValue)}`,
          }
        : { title: "Agendamento removido", detail: "A OS ficou sem data marcada" };
    }
    case "REOPENED":
      // Reabertura pela gestão: mostra o motivo que ficou registrado.
      return {
        title: "Reaberta",
        detail: event.note?.trim()
          ? `Motivo: ${event.note.trim()}`
          : `${status(event.fromValue)} → ${status(event.toValue)}`,
      };
    case "REPORT_GENERATED":
      return { title: "PDF gerado", detail: reportVersionLabel(event.toValue) };
    case "REPORT_FAILED":
      return {
        title: "Falha ao gerar o PDF",
        detail: `${reportVersionLabel(event.toValue)} · use “Gerar de novo” no bloco Relatório PDF`,
      };
    case "REPORT_SENT": {
      // fromValue = canal ("EMAIL"); toValue = destino; note = "cópia para x" (opcional).
      const channel = !event.fromValue || event.fromValue === "EMAIL" ? "e-mail" : event.fromValue;
      const copy = event.note?.trim() ? ` (${event.note.trim()})` : "";
      return {
        title: "Relatório enviado ao cliente",
        detail: `Por ${channel} para ${event.toValue ?? "—"}${copy}`,
      };
    }
    case "REPORT_SEND_FAILED": {
      // fromValue = canal; toValue = destino; note = motivo curto (sem dado pessoal).
      const channel = !event.fromValue || event.fromValue === "EMAIL" ? "e-mail" : event.fromValue;
      const reason = event.note?.trim() ? ` · Motivo: ${event.note.trim()}` : "";
      return {
        title: "Falha no envio do relatório",
        detail: `Por ${channel} para ${event.toValue ?? "—"}${reason}`,
      };
    }
    case "SIGNED":
      // toValue = "Cliente" ou "Técnico"; note = nome de quem assinou.
      return {
        title: `Assinatura do ${(event.toValue ?? "cliente").toLowerCase()}`,
        detail: event.note?.trim() ? `Assinado por ${event.note.trim()}` : "Assinatura coletada",
      };
    case "QUOTE_APPROVED":
      // toValue = total aprovado já formatado ("R$ 250,00").
      return {
        title: "Orçamento aprovado",
        detail: event.toValue ? `Total aprovado: ${event.toValue}` : "Itens e valores aprovados",
      };
    case "QUOTE_AMENDED": {
      // Aditivo: fromValue/toValue = total antes/depois; note = motivo informado pela gestão.
      const totals =
        event.fromValue && event.toValue ? `${event.fromValue} → ${event.toValue}` : "";
      const reason = event.note?.trim() ? `Motivo: ${event.note.trim()}` : "";
      // Primeiros itens de uma OS aberta sem itens: partem de R$ 0,00 e não pedem motivo.
      const firstItems = !reason && /^R\$\s0,00$/.test(event.fromValue ?? "");
      return {
        title: firstItems ? "Itens incluídos" : "Orçamento alterado (aditivo)",
        detail: [totals, reason].filter(Boolean).join(" · ") || "Itens alterados",
      };
    }
    case "PAYMENT_UPDATED": {
      // fromValue/toValue = "A receber" / "Parcial" / "Pago"; note = forma de pagamento (PIX,
      // CASH...) ou, na baixa por parcela (Fase H), "OS-00012 · Parcela 1/2 paga · R$ 83,34".
      const method = event.note
        ? (PAYMENT_METHOD_LABELS[event.note as PaymentMethod] ?? event.note)
        : "";
      return {
        title: `Pagamento: ${event.toValue ?? "—"}`,
        detail: [`${event.fromValue ?? "—"} → ${event.toValue ?? "—"}`, method]
          .filter(Boolean)
          .join(" · "),
      };
    }
    case "PAYMENT_TERMS_UPDATED":
      return {
        title: "Condição de pagamento trocada",
        detail: `${event.fromValue ?? "—"} → ${event.toValue ?? "—"}`,
      };
    default:
      return { title: "Dados atualizados", detail: "Resumo, itens ou outros campos" };
  }
}

/**
 * Destaque do evento na linha do tempo: falha (vermelho), aditivo (amarelo), orçamento
 * aprovado e envio feito (verde) e o resto no tom normal.
 */
export function eventTone(type: WorkOrderEventType): "danger" | "warn" | "ok" | "done" {
  if (type === "REPORT_FAILED" || type === "REPORT_SEND_FAILED") return "danger";
  if (type === "QUOTE_AMENDED") return "warn";
  if (type === "QUOTE_APPROVED" || type === "REPORT_SENT" || type === "PAYMENT_UPDATED") {
    return "ok";
  }
  return "done";
}

/* ----------------------------------------------------------------------------------------
 * Permissões e erros
 * -------------------------------------------------------------------------------------- */

/**
 * Pode abrir OS? Precisa de work-orders:write e não ser técnico (o técnico atua nas OS
 * que recebe; quem abre é a gestão). O servidor aplica a mesma regra.
 */
export function canOpenOrders(role: string | undefined, permissions: readonly string[]): boolean {
  return permissions.includes("work-orders:write") && role !== "TECHNICIAN";
}

/**
 * Erros de campo do servidor (400 VALIDATION_ERROR) com o caminho COMPLETO
 * ("items.0.unitPriceCents"), para marcar a linha certa da lista de itens.
 */
export function orderFieldErrors(err: unknown): OrderFormErrors {
  const e = err as { code?: unknown; details?: unknown } | null;
  if (!e || e.code !== "VALIDATION_ERROR" || !Array.isArray(e.details)) return {};
  const errors: OrderFormErrors = {};
  for (const item of e.details as { path?: unknown; message?: unknown }[]) {
    const path = Array.isArray(item?.path) ? item.path.join(".") : item?.path;
    if (typeof path === "string" && path && typeof item.message === "string" && !errors[path]) {
      errors[path] = item.message;
    }
  }
  return errors;
}

/* ----------------------------------------------------------------------------------------
 * Painel (dashboard)
 * -------------------------------------------------------------------------------------- */

/** Fatias do gráfico de rosca: concluídas, em andamento, em espera (aberta/agendada/aguardando), canceladas. */
export function statusShares(byStatus: DashboardSummary["byStatus"]) {
  const n = (s: WorkOrderStatus) => byStatus[s] ?? 0;
  const slices = [
    { key: "done", label: "Concluídas", color: "green", value: n("COMPLETED") },
    { key: "progress", label: "Em andamento", color: "blue", value: n("IN_PROGRESS") },
    {
      key: "waiting",
      label: "Abertas e aguardando",
      color: "amber",
      value: n("OPEN") + n("SCHEDULED") + n("WAITING"),
    },
    { key: "canceled", label: "Canceladas", color: "red", value: n("CANCELED") },
  ] as const;
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  return {
    total,
    slices: slices.map((s) => ({
      ...s,
      percent: total ? Math.round((s.value / total) * 100) : 0,
    })),
  };
}

/** Cores das fatias (as mesmas do gráfico original). */
const SLICE_COLORS = { green: "#28b87e", blue: "#3a8cff", amber: "#f3ae3d", red: "#f35e68" };

/** CSS conic-gradient da rosca. Sem OS: anel cinza. */
export function donutGradient(slices: { color: keyof typeof SLICE_COLORS; value: number }[]) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  if (!total) return "conic-gradient(var(--line) 0 100%)";
  let at = 0;
  const parts = slices
    .filter((s) => s.value > 0)
    .map((s) => {
      const startAt = at;
      at += (s.value / total) * 100;
      return `${SLICE_COLORS[s.color]} ${startAt.toFixed(2)}% ${at.toFixed(2)}%`;
    });
  return `conic-gradient(${parts.join(", ")})`;
}

/**
 * Linha do gráfico de volume (SVG): um ponto por dia, de 0 (embaixo) até o maior valor
 * (perto do topo). Devolve o traço da linha e a área preenchida embaixo dela.
 */
export function chartPaths(values: number[], width = 720, height = 190) {
  if (values.length === 0) return { line: "", area: "" };
  const max = Math.max(1, ...values);
  const top = 20;
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  const points = values.map((v, i) => {
    const x = values.length > 1 ? i * step : width / 2;
    const y = height - 10 - (v / max) * (height - 10 - top);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  const line = `M${points.join(" L")}`;
  const first = points[0]!.split(" ")[0];
  const last = points.at(-1)!.split(" ")[0];
  return { line, area: `${line} L${last} ${height} L${first} ${height}Z` };
}
