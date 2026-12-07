/**
 * Envio do PDF da OS ao cliente (Fase E, etapa 2): o pedido entra numa fila no servidor e a
 * tela acompanha o envio até ele sair (ou falhar). Aqui ficam os tipos, os rótulos, as
 * chamadas e as regras puras (canal disponível, status, quando parar de acompanhar, textos do
 * aviso). Testado em tests/envios.test.ts. Quem decide de verdade é sempre o servidor.
 */
import { apiFetch } from "./api";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API
 * -------------------------------------------------------------------------------------- */

/** Canais que a tela pode pedir. BOTH = e-mail e WhatsApp juntos. */
export type DeliveryChannel = "EMAIL" | "WHATSAPP" | "BOTH";
/** PENDING = na fila; SENDING = saindo agora; SENT = enviado; FAILED = falhou de vez. */
export type DeliveryStatus = "PENDING" | "SENDING" | "SENT" | "FAILED";

/** Resposta do pedido de envio (202 = entrou na fila; 200 = já existia um igual). */
export type SendResult = {
  id: string;
  status: DeliveryStatus;
  channel: DeliveryChannel;
  destination: string;
  /** E-mail de quem pediu o envio, quando marcou "cópia para mim" (o servidor preenche). */
  copyTo: string | null;
  /** true = clique duplo / pedido repetido: o servidor devolveu o envio que já existia. */
  deduplicated: boolean;
};

/** Um envio da OS (lista e acompanhamento). */
export type ReportDelivery = {
  id: string;
  channel: DeliveryChannel;
  destination: string;
  copyTo: string | null;
  message: string | null;
  status: DeliveryStatus;
  /** Quantas vezes a fila já tentou mandar (até 3). */
  attempts: number;
  /** Motivo curto da última falha, sem dado pessoal (ex.: "Resend respondeu 500"). */
  lastError: string | null;
  requestedByName: string;
  nextAttemptAt: string | null;
  sentAt: string | null;
  createdAt: string;
  reportId: string;
  /** Versão do PDF anexada. */
  reportVersion: number;
  reportVerifyCode: string;
};

/** Corpo do POST /work-orders/:id/reports/send. */
export type SendRequestBody = {
  to: string;
  message: string | null;
  /** O servidor usa o e-mail de quem está logado e devolve em `copyTo`. */
  copyToMe: boolean;
  channel: DeliveryChannel;
  /** Só vai quando é reenvio de propósito (cria outro envio mesmo se o anterior já saiu). */
  resend?: true;
};

/* ----------------------------------------------------------------------------------------
 * Canais
 * -------------------------------------------------------------------------------------- */

/** Opções da escolha de canal, na ordem da tela. WhatsApp e Ambos ainda não existem. */
export const SEND_CHANNELS: { value: DeliveryChannel; label: string; available: boolean }[] = [
  { value: "EMAIL", label: "E-mail", available: true },
  { value: "WHATSAPP", label: "WhatsApp", available: false },
  { value: "BOTH", label: "Ambos", available: false },
];

/** O canal já pode ser usado? (o servidor responde 422 CHANNEL_UNAVAILABLE para os outros) */
export function isChannelAvailable(channel: DeliveryChannel): boolean {
  return SEND_CHANNELS.some((c) => c.value === channel && c.available);
}

/* ----------------------------------------------------------------------------------------
 * Status
 * -------------------------------------------------------------------------------------- */

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  PENDING: "Na fila",
  SENDING: "Enviando",
  SENT: "Enviado",
  FAILED: "Falhou",
};

/** Rótulo do status ("Na fila", "Enviando", "Enviado", "Falhou"); desconhecido sai como veio. */
export function deliveryStatusLabel(status: string): string {
  return DELIVERY_STATUS_LABELS[status as DeliveryStatus] ?? status;
}

/** Cor do selo do status (classes badge-*). */
export function deliveryStatusTone(status: string): "blue" | "green" | "red" | "gray" {
  if (status === "SENT") return "green";
  if (status === "FAILED") return "red";
  if (status === "SENDING") return "blue";
  return "gray";
}

/** O envio terminou (enviado ou falhou de vez)? */
export function isFinalDeliveryStatus(status: string): boolean {
  return status === "SENT" || status === "FAILED";
}

/* ----------------------------------------------------------------------------------------
 * Acompanhamento (polling)
 * -------------------------------------------------------------------------------------- */

/** Intervalo entre as consultas do envio. */
export const POLL_INTERVAL_MS = 2_000;
/** Tempo máximo acompanhando um envio (depois disso, só a lista mostra o resultado). */
export const POLL_MAX_MS = 120_000;

export type PollStep = "continue" | "sent" | "failed" | "timeout";

/**
 * Decide o próximo passo do acompanhamento depois de uma consulta:
 * - SENT ou FAILED: para e avisa;
 * - ainda na fila/enviando (ou a consulta falhou, `status` null): continua, até passar de
 *   `maxMs` desde o pedido — aí para sem dizer que falhou (a fila pode ainda mandar).
 */
export function pollStep(input: {
  status: string | null;
  startedAt: number;
  now: number;
  maxMs?: number;
}): PollStep {
  if (input.status === "SENT") return "sent";
  if (input.status === "FAILED") return "failed";
  if (input.now - input.startedAt >= (input.maxMs ?? POLL_MAX_MS)) return "timeout";
  return "continue";
}

/** Texto e tom do aviso (canto da tela) quando o acompanhamento termina. */
export function deliveryToast(input: {
  step: Exclude<PollStep, "continue">;
  orderCode: string;
  destination: string;
  lastError?: string | null;
}): { tone: "success" | "error" | "info"; text: string } {
  if (input.step === "sent") {
    return {
      tone: "success",
      text: `Relatório da ${input.orderCode} enviado para ${input.destination}`,
    };
  }
  if (input.step === "failed") {
    const reason = input.lastError?.trim() ? ` Motivo: ${input.lastError.trim()}.` : "";
    return {
      tone: "error",
      text: `Não foi possível enviar o relatório da ${input.orderCode} para ${input.destination}.${reason} Tente de novo ou baixe o PDF.`,
    };
  }
  return {
    tone: "info",
    text: `O envio da ${input.orderCode} ainda está na fila. Confira a lista de envios daqui a pouco.`,
  };
}

/* ----------------------------------------------------------------------------------------
 * Pedido repetido (clique duplo) e reenvio
 * -------------------------------------------------------------------------------------- */

/** Aviso quando o servidor devolve um envio que já existia (`deduplicated`). */
export function duplicateNotice(status: string): string {
  if (status === "SENT") return "Esse envio já foi enviado para este e-mail.";
  return "Esse envio já está na fila. Avisamos no canto da tela quando ele sair.";
}

/**
 * Pode oferecer "Enviar de novo"? Só quando o envio igual JÁ SAIU: se ainda está na fila,
 * o servidor devolveria o mesmo envio (mandar outro seria e-mail repetido).
 */
export function canOfferResend(status: string): boolean {
  return status === "SENT";
}

/**
 * Corpo do envio: e-mail sem espaços, mensagem vazia vira null, canal escolhido e
 * `resend: true` só no reenvio de propósito.
 */
export function sendRequestBody(values: {
  to: string;
  message: string;
  copyToMe: boolean;
  channel: DeliveryChannel;
  resend?: boolean;
}): SendRequestBody {
  const message = values.message.trim();
  return {
    to: values.to.trim(),
    message: message || null,
    copyToMe: values.copyToMe,
    channel: values.channel,
    ...(values.resend ? { resend: true as const } : {}),
  };
}

/* ----------------------------------------------------------------------------------------
 * Caminhos e chamadas da API
 * -------------------------------------------------------------------------------------- */

const orderBase = (orderId: string) => `/api/v1/work-orders/${encodeURIComponent(orderId)}`;

export const deliveryPaths = {
  send: (orderId: string) => `${orderBase(orderId)}/reports/send`,
  list: (orderId: string) => `${orderBase(orderId)}/reports/deliveries`,
  one: (orderId: string, deliveryId: string) =>
    `${orderBase(orderId)}/reports/deliveries/${encodeURIComponent(deliveryId)}`,
};

export const deliveriesApi = {
  send: (orderId: string, body: SendRequestBody) =>
    apiFetch<SendResult>(deliveryPaths.send(orderId), { method: "POST", body }),
  get: (orderId: string, deliveryId: string, signal?: AbortSignal) =>
    apiFetch<ReportDelivery>(deliveryPaths.one(orderId, deliveryId), { signal }),
};
