// Regras puras do envio do PDF (sem banco): canais, status e a chave de idempotência que
// impede o clique duplo de mandar dois e-mails. Testadas direto em tests/report-delivery.test.ts.

/** Canais que a tela pode pedir. BOTH = e-mail e WhatsApp juntos. */
export const DELIVERY_REQUEST_CHANNELS = ["EMAIL", "WHATSAPP", "BOTH"] as const;
export type DeliveryRequestChannel = (typeof DELIVERY_REQUEST_CHANNELS)[number];

/** Canais que existem de fato hoje. WhatsApp vem depois ("em breve"). */
export const AVAILABLE_CHANNELS: readonly DeliveryRequestChannel[] = ["EMAIL"];

export const DELIVERY_STATUSES = ["PENDING", "SENDING", "SENT", "FAILED"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** Status que contam como "envio em andamento ou feito" (deduplicam e entram no limite). */
export const ACTIVE_DELIVERY_STATUSES: readonly DeliveryStatus[] = ["PENDING", "SENDING", "SENT"];

/** Base da chave: a mesma OS, a mesma versão do PDF, o mesmo canal e o mesmo destino. */
export function deliveryKeyBase(input: {
  workOrderId: string;
  reportId: string;
  channel: string;
  destination: string;
}): string {
  return `${input.workOrderId}:${input.reportId}:${input.channel}:${input.destination.toLowerCase()}`;
}

/** Número do sufixo "#n" de uma chave (0 se não tiver). */
export function keySuffix(key: string): number {
  const match = /#(\d+)$/.exec(key);
  return match ? Number(match[1]) : 0;
}

export type DeliveryPlan<T> =
  | { action: "reuse"; existing: T }
  | { action: "create"; idempotencyKey: string };

/**
 * Decide se um pedido de envio cria um envio novo ou devolve o que já existe.
 *
 * `previous` = envios com a MESMA base de chave (qualquer ordem). Vale o mais recente
 * (maior sufixo):
 * - nenhum envio anterior: cria o #1;
 * - o último está PENDING, SENDING ou SENT e o pedido NÃO é reenvio: devolve o existente
 *   (é o clique duplo ou o mesmo pedido repetido);
 * - o último está PENDING ou SENDING e o pedido É reenvio: devolve o existente também — o
 *   anterior ainda nem saiu, mandar outro seria e-mail repetido (o clique duplo no botão
 *   "Reenviar" cai aqui);
 * - o último está SENT e o pedido é reenvio (`resend: true`): cria o próximo (#2, #3...);
 * - o último FALHOU: cria o próximo, sem precisar de reenvio.
 */
export function deliveryRequestPlan<T extends { idempotencyKey: string; status: string }>(
  base: string,
  previous: readonly T[],
  resend: boolean,
): DeliveryPlan<T> {
  const latest = [...previous].sort(
    (a, b) => keySuffix(b.idempotencyKey) - keySuffix(a.idempotencyKey),
  )[0];
  if (!latest) return { action: "create", idempotencyKey: `${base}#1` };
  const inFlight = latest.status === "PENDING" || latest.status === "SENDING";
  if (inFlight || (latest.status === "SENT" && !resend)) {
    return { action: "reuse", existing: latest };
  }
  return { action: "create", idempotencyKey: `${base}#${keySuffix(latest.idempotencyKey) + 1}` };
}

/**
 * Motivo curto da falha para guardar no banco e mostrar na tela, SEM dado pessoal: a
 * mensagem do Resend ("Resend respondeu 500") passa; qualquer outra vira só o tipo do erro
 * (a mensagem poderia trazer e-mail ou texto do cliente).
 */
export function shortDeliveryError(err: unknown): string {
  if (err instanceof PermanentDeliveryError) return err.message;
  if (err instanceof Error) {
    if (/^Resend respondeu \d{3}$/.test(err.message)) return err.message;
    return (err.name || "Erro").slice(0, 100);
  }
  return "Erro";
}

/**
 * Falha que não adianta tentar de novo (ex.: o PDF daquela versão foi substituído ou o
 * arquivo sumiu). A fila marca FAILED na hora, sem esperar as outras tentativas.
 * A mensagem é fixa e sem dado pessoal (vai para o banco e para a tela).
 */
export class PermanentDeliveryError extends Error {
  override readonly name = "PermanentDeliveryError";
}

/**
 * A falha é permanente (não adianta tentar de novo)?
 * - PermanentDeliveryError (PDF substituído, arquivo sumido...);
 * - resposta 4xx do Resend ("Resend respondeu 422", e-mail recusado, chave inválida...),
 *   MENOS a 429 (limite de envios por minuto), que passa com o tempo e merece nova tentativa.
 * 5xx, falha de rede e qualquer outro erro continuam temporários (tenta de novo).
 */
export function isPermanentDeliveryError(err: unknown): boolean {
  if (err instanceof PermanentDeliveryError) return true;
  if (!(err instanceof Error)) return false;
  const match = /^Resend respondeu (4\d\d)$/.exec(err.message);
  return match !== null && match[1] !== "429";
}
