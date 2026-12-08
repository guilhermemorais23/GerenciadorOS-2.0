// Regras puras dos chamados (Etapa 5), sem banco: código CH-0001, urgência, canais,
// situações e o que pode mudar. Testadas em tests/tickets.test.ts.

export const TICKET_URGENCIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type TicketUrgency = (typeof TICKET_URGENCIES)[number];

export const TICKET_CHANNELS = ["PHONE", "WHATSAPP", "IN_PERSON", "EMAIL", "OTHER"] as const;
export type TicketChannel = (typeof TICKET_CHANNELS)[number];

export const TICKET_STATUSES = ["NEW", "ANALYZING", "CONVERTED", "CANCELED"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_URGENCY_LABELS: Record<TicketUrgency, string> = {
  LOW: "Baixa",
  NORMAL: "Normal",
  HIGH: "Alta",
  URGENT: "Urgente",
};

export const TICKET_CHANNEL_LABELS: Record<TicketChannel, string> = {
  PHONE: "Telefone",
  WHATSAPP: "WhatsApp",
  IN_PERSON: "Presencial",
  EMAIL: "E-mail",
  OTHER: "Outro",
};

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  NEW: "Novo",
  ANALYZING: "Em análise",
  CONVERTED: "Convertido",
  CANCELED: "Cancelado",
};

export const TICKET_LIMITS = {
  description: 2000,
  contactName: 120,
  address: 300,
  cancelReason: 500,
} as const;

/** Ordem da lista: Urgente primeiro (0) ... Baixa por último (3). */
export function urgencyRank(urgency: TicketUrgency): number {
  return { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 }[urgency];
}

/** Prioridade da OS criada a partir do chamado. */
export const URGENCY_TO_PRIORITY: Record<TicketUrgency, string> = {
  LOW: "LOW",
  NORMAL: "MEDIUM",
  HIGH: "HIGH",
  URGENT: "URGENT",
};

/** 7 -> "CH-0007". */
export function formatTicketNumber(number: number): string {
  return `CH-${String(number).padStart(4, "0")}`;
}

/** "CH-0007", "ch 7" ou "CH7" -> 7. Outro texto -> null. */
export function parseTicketNumber(text: string): number | null {
  const match = /^ch[\s-]*0*(\d{1,9})$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}

/** Chamado em aberto (Novo ou Em análise): ainda pode ser editado, convertido ou cancelado. */
export function isTicketOpen(status: string): boolean {
  return status === "NEW" || status === "ANALYZING";
}

/**
 * Título da OS/orçamento a partir da descrição: a primeira linha, cortada em 120 letras
 * (com "…" quando cortou).
 */
export function titleFromDescription(description: string): string {
  const first = description.trim().split(/\r?\n/)[0]!.trim();
  return first.length > 120 ? `${first.slice(0, 119).trimEnd()}…` : first;
}
