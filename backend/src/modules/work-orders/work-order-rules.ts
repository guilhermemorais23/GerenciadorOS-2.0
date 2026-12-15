// Regras puras da OS (sem banco): transições de status, quem pode o quê e cálculo de
// totais. Ficam separadas do service para serem testadas direto e para o frontend
// poder espelhar a mesma tabela (frontend/lib/ordens.ts).
import type { WorkOrderStatus } from "../../shared/constants.js";
import { DEFAULT_UTC_OFFSET_MINUTES, localDayKey } from "../../shared/day.js";

/**
 * Caminho normal: OPEN (aberta) -> SCHEDULED (agendada) -> IN_PROGRESS (em andamento)
 * -> WAITING (aguardando peça/cliente) -> COMPLETED (concluída). CANCELED em qualquer
 * ponto antes da conclusão.
 *
 * COMPLETED e CANCELED são finais pelo caminho normal: a OS concluída vira documento (PDF
 * enviado ao cliente). Exceção: a gestão pode REABRIR uma OS concluída (ver canReopen),
 * com motivo no histórico; ao concluir de novo sai uma nova versão do PDF.
 */
export const STATUS_TRANSITIONS: Record<WorkOrderStatus, readonly WorkOrderStatus[]> = {
  OPEN: ["SCHEDULED", "IN_PROGRESS", "CANCELED"],
  SCHEDULED: ["OPEN", "IN_PROGRESS", "WAITING", "CANCELED"],
  IN_PROGRESS: ["WAITING", "COMPLETED", "CANCELED"],
  WAITING: ["SCHEDULED", "IN_PROGRESS", "CANCELED"],
  COMPLETED: [],
  CANCELED: [],
};

/** Status em que a OS não aceita mais edição nem mudança de status. */
export const FINAL_STATUSES: readonly WorkOrderStatus[] = ["COMPLETED", "CANCELED"];

/** Status que ainda contam como "em aberto" (para atrasadas, agenda e contadores). */
export const ACTIVE_STATUSES: readonly WorkOrderStatus[] = [
  "OPEN",
  "SCHEDULED",
  "IN_PROGRESS",
  "WAITING",
];

/**
 * O técnico de campo atua só nas OS atribuídas a ele e só no andamento do serviço:
 * iniciar, pausar (aguardando), retomar e concluir. Cancelar, desagendar e reagendar
 * são decisões da gestão.
 */
const TECHNICIAN_TARGETS: readonly WorkOrderStatus[] = ["IN_PROGRESS", "WAITING", "COMPLETED"];

export function isFinalStatus(status: string): boolean {
  return (FINAL_STATUSES as readonly string[]).includes(status);
}

/* ------------------------------------------------------------------ orçamento */

/**
 * Orçamento antes da execução:
 * - DRAFT (rascunho): OS nova. Só a gestão mexe nos itens e preços. Não agenda, não inicia
 *   e não conclui (409 QUOTE_NOT_APPROVED). Atribuir técnico e cancelar continuam valendo.
 * - APPROVED: a gestão aprovou (com pelo menos 1 item e nenhum preço a definir). O técnico
 *   não mexe nos itens; a gestão altera com motivo ("aditivo", evento QUOTE_AMENDED).
 * - NONE: OS criada antes do orçamento existir (fluxo antigo, segue como era).
 * Em QUALQUER caso o técnico não edita itens: o orçamento é da gestão.
 */
export const QUOTE_STATUSES = ["NONE", "DRAFT", "APPROVED"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** Status que dependem do orçamento aprovado (agendar, iniciar, pausar, concluir). */
export const QUOTE_GATED_TARGETS: readonly WorkOrderStatus[] = [
  "SCHEDULED",
  "IN_PROGRESS",
  "WAITING",
  "COMPLETED",
];

/** true se o orçamento ainda está em rascunho (trava agenda e execução). */
export function isQuoteDraft(quoteStatus: string): boolean {
  return quoteStatus === "DRAFT";
}

/** Quem mexe nos itens e preços: só a gestão, em qualquer situação do orçamento. */
export function canEditItems(role: string): boolean {
  return MANAGEMENT_ROLES.includes(role);
}

/** Aprovar o orçamento: só a gestão e só em rascunho. */
export function canApproveQuote(role: string, quoteStatus: string): boolean {
  return MANAGEMENT_ROLES.includes(role) && isQuoteDraft(quoteStatus);
}

/**
 * Depois de aprovado, mudar os itens exige motivo (fica no histórico como aditivo).
 * Exceção: OS aprovada que ainda não tem nenhum item (aberta sem itens) — incluir os
 * primeiros itens não é aditivo, é o preenchimento inicial.
 */
export function itemsChangeNeedsReason(quoteStatus: string, hasItems: boolean): boolean {
  return quoteStatus === "APPROVED" && hasItems;
}

/** Próximos status que ESTE usuário pode escolher (o botão da tela usa a mesma lista). */
export function allowedTransitions(
  status: string,
  options: { isTechnician: boolean; hasSchedule: boolean; quoteDraft?: boolean },
): WorkOrderStatus[] {
  const next = STATUS_TRANSITIONS[status as WorkOrderStatus] ?? [];
  return next.filter((target) => {
    if (options.isTechnician && !TECHNICIAN_TARGETS.includes(target)) return false;
    // "Agendada" exige data marcada; sem agendamento a OS não pode ir para lá.
    if (target === "SCHEDULED" && !options.hasSchedule) return false;
    // Orçamento em rascunho: só cancelar (agenda e execução esperam a aprovação).
    if (options.quoteDraft && QUOTE_GATED_TARGETS.includes(target)) return false;
    return true;
  });
}

/** true se a mudança de status é permitida para este usuário. */
export function canTransition(
  from: string,
  to: string,
  options: { isTechnician: boolean; hasSchedule: boolean; quoteDraft?: boolean },
): boolean {
  return allowedTransitions(from, options).includes(to as WorkOrderStatus);
}

/** Quantidade vem em milésimos: 1 unidade = 1000 (1,5 m = 1500). */
export const QUANTITY_SCALE = 1000;

/**
 * Converte a quantidade da API (1.5) para milésimos inteiros (1500).
 * Devolve null se tiver mais de 3 casas decimais (ex.: 1.2345) — não arredonda escondido.
 */
export function toQuantityMilli(quantity: number): number | null {
  const milli = Math.round(quantity * QUANTITY_SCALE);
  // Tolerância só para o erro de representação do número quebrado (1.005 * 1000 = 1004.999…).
  if (Math.abs(milli - quantity * QUANTITY_SCALE) > 1e-6) return null;
  return milli;
}

/** Milésimos (1500) -> quantidade da API (1.5). */
export function fromQuantityMilli(quantityMilli: number): number {
  return quantityMilli / QUANTITY_SCALE;
}

/**
 * Total de um item em centavos: quantidade (milésimos) x valor unitário, arredondado para o
 * centavo mais próximo; meio centavo arredonda para cima (0,5 -> 1). Ex.: 1,333 m x R$ 0,10
 * = 13,33 centavos -> 13; 1,5 x R$ 0,03 = 4,5 -> 5. Conta só com inteiros (o maior produto
 * possível, 10.000.000 x 100.000.000, fica abaixo do limite exato do Number).
 */
export function itemTotal(quantityMilli: number, unitPriceCents: number): number {
  return Math.floor((quantityMilli * unitPriceCents + QUANTITY_SCALE / 2) / QUANTITY_SCALE);
}

/** Soma dos itens da OS: soma dos totais JÁ arredondados de cada linha (bate com o PDF). */
export function orderTotal(
  items: readonly { quantityMilli: number; unitPriceCents: number }[],
): number {
  return items.reduce((sum, item) => sum + itemTotal(item.quantityMilli, item.unitPriceCents), 0);
}

/** Papéis da gestão: definem preço, reabrem OS concluída. */
export const MANAGEMENT_ROLES: readonly string[] = ["OWNER", "ADMIN", "MANAGER"];

/**
 * Quem pode definir ou mudar o PREÇO dos itens. No plano Básico quem usa é o dono (ele
 * mesmo faz o serviço), então pode. No plano Equipe o técnico de campo NÃO mexe em preço
 * nem em itens (o orçamento é da gestão; ver canEditItems).
 * A regra é por papel (vale nos dois planos): o papel TECHNICIAN nunca define preço.
 */
export function canSetPrices(role: string): boolean {
  return MANAGEMENT_ROLES.includes(role);
}

/** Baixar o PDF da OS e ver os envios ao cliente: todos, menos o técnico (o PDF mostra pagamento). */
export function canDownloadReport(role: string): boolean {
  return role !== "TECHNICIAN";
}

/**
 * Reabrir OS concluída: só a gestão ("o responsável libera"), nunca o técnico. Cancelada
 * continua final para todos (se for preciso, abre-se outra OS).
 */
export function canReopen(role: string, status: string): boolean {
  return status === "COMPLETED" && MANAGEMENT_ROLES.includes(role);
}

/** Status para onde a OS reaberta volta: "Em andamento" (trabalho em curso). */
export const REOPEN_TARGET: WorkOrderStatus = "IN_PROGRESS";

/** A OS tem data marcada? (dia da Fase F ou o agendamento com hora das OS antigas) */
export function hasScheduledDay(order: {
  scheduledDate: string | null;
  scheduledStart: Date | null;
}): boolean {
  return order.scheduledDate !== null || order.scheduledStart !== null;
}

/**
 * Dia marcado da OS ("AAAA-MM-DD"): o dia gravado ou, nas OS antigas, o dia local do início.
 * null = sem data.
 */
export function scheduledDayOf(
  order: { scheduledDate: string | null; scheduledStart: Date | null },
  utcOffsetMinutes = DEFAULT_UTC_OFFSET_MINUTES,
): string | null {
  if (order.scheduledDate) return order.scheduledDate;
  return order.scheduledStart ? localDayKey(order.scheduledStart, utcOffsetMinutes) : null;
}

/**
 * OS atrasada: ainda em aberto e o prazo já passou.
 * - Data sem hora (Fase F): atrasada a partir do dia SEGUINTE ao marcado (o dia todo vale).
 * - OS antiga com hora: atrasada quando o horário de término passou.
 * Sem data marcada não há prazo, então nunca é "atrasada".
 */
export function isOverdue(
  order: { status: string; scheduledDate: string | null; scheduledEnd: Date | null },
  now: Date = new Date(),
  utcOffsetMinutes = DEFAULT_UTC_OFFSET_MINUTES,
): boolean {
  if (!(ACTIVE_STATUSES as readonly string[]).includes(order.status)) return false;
  if (order.scheduledDate) return order.scheduledDate < localDayKey(now, utcOffsetMinutes);
  return order.scheduledEnd !== null && order.scheduledEnd.getTime() < now.getTime();
}
