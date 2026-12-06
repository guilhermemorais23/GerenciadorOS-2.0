// Regras puras da OS (sem banco): transições de status, quem pode o quê e cálculo de
// totais. Ficam separadas do service para serem testadas direto e para o frontend
// poder espelhar a mesma tabela (frontend/lib/ordens.ts).
import type { WorkOrderStatus } from "../../shared/constants.js";

/**
 * Caminho normal: OPEN (aberta) -> SCHEDULED (agendada) -> IN_PROGRESS (em andamento)
 * -> WAITING (aguardando peça/cliente) -> COMPLETED (concluída). CANCELED em qualquer
 * ponto antes da conclusão.
 *
 * COMPLETED e CANCELED são finais: a OS concluída vira documento (PDF e envio ao
 * cliente na próxima fase) e não muda mais. Se for preciso refazer, abre-se outra OS.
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

/** Próximos status que ESTE usuário pode escolher (o botão da tela usa a mesma lista). */
export function allowedTransitions(
  status: string,
  options: { isTechnician: boolean; hasSchedule: boolean },
): WorkOrderStatus[] {
  const next = STATUS_TRANSITIONS[status as WorkOrderStatus] ?? [];
  return next.filter((target) => {
    if (options.isTechnician && !TECHNICIAN_TARGETS.includes(target)) return false;
    // "Agendada" exige data marcada; sem agendamento a OS não pode ir para lá.
    if (target === "SCHEDULED" && !options.hasSchedule) return false;
    return true;
  });
}

/** true se a mudança de status é permitida para este usuário. */
export function canTransition(
  from: string,
  to: string,
  options: { isTechnician: boolean; hasSchedule: boolean },
): boolean {
  return allowedTransitions(from, options).includes(to as WorkOrderStatus);
}

/** Total de um item: quantidade x valor unitário (centavos inteiros, sem arredondamento). */
export function itemTotal(quantity: number, unitPriceCents: number): number {
  return quantity * unitPriceCents;
}

/** Soma dos itens da OS. */
export function orderTotal(items: readonly { quantity: number; unitPriceCents: number }[]) {
  return items.reduce((sum, item) => sum + itemTotal(item.quantity, item.unitPriceCents), 0);
}

/**
 * OS atrasada: ainda em aberto e o horário marcado para terminar já passou.
 * Sem agendamento não há prazo, então nunca é "atrasada".
 */
export function isOverdue(
  order: { status: string; scheduledEnd: Date | null },
  now: Date = new Date(),
): boolean {
  return (
    (ACTIVE_STATUSES as readonly string[]).includes(order.status) &&
    order.scheduledEnd !== null &&
    order.scheduledEnd.getTime() < now.getTime()
  );
}

/** Dois intervalos [início, fim) se sobrepõem? Encostar (um termina 10h, outro começa 10h) não conta. */
export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}
