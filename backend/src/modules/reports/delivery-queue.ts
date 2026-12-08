// Fila de envio do PDF da OS, dentro do próprio processo do servidor, com os pedidos
// gravados no banco (ReportDelivery). A rota só enfileira e "acorda" a fila; quem envia de
// fato é esta classe.
//
// Regras:
// - UM envio por vez, na ordem de criação (createdAt), entre os que já podem sair agora;
// - antes de enviar, marca SENDING com update condicional (só se ainda está PENDING): duas
//   voltas da fila nunca pegam o mesmo envio;
// - até 3 tentativas, com espera de 30 s e depois 2 min (nextAttemptAt); depois, FAILED;
// - falha "permanente" (PDF substituído, arquivo sumiu ou o Resend recusou com 4xx, menos
//   429) vira FAILED na hora;
// - se gravar a falha der erro, o envio volta para PENDING com nova tentativa agendada;
// - envio preso em SENDING há mais que a validade (sendingLeaseMs, padrão 10 min, contada
//   pelo updatedAt) volta para PENDING a cada passagem da fila;
// - ao subir o servidor (onReady), o que ficou SENDING volta para PENDING e a fila roda.
//   Se o servidor caiu DEPOIS de o e-mail sair e ANTES de gravar SENT, esse envio sai de
//   novo: aceitamos esse caso raro (e-mail repetido) em troca de nunca perder um envio.
//   Isso vale porque hoje há UM processo só. A validade (sendingLeaseMs) já existe, mas o
//   recover() da subida devolve TODO SENDING; com vários servidores, ele precisa passar a
//   respeitar a validade (e ter dono por envio) antes de rodar em paralelo.
import type { FastifyBaseLogger } from "fastify";
import type { PrismaClient } from "../../database.js";
import {
  notifyWorkOrderSendFailed,
  notifyWorkOrderSent,
} from "../notifications/notifications.service.js";
import { recordWorkOrderEvent } from "../work-orders/work-order-access.js";
import { isPermanentDeliveryError, shortDeliveryError } from "./delivery-rules.js";

/** Envio como a fila entrega para quem manda o e-mail. */
export type QueuedDelivery = {
  id: string;
  organizationId: string;
  workOrderId: string;
  reportId: string;
  channel: string;
  destination: string;
  copyTo: string | null;
  message: string | null;
  attempts: number;
  requestedById: string | null;
  requestedByName: string;
};

export type DeliveryQueueOptions = {
  /** Espera antes da 2ª, 3ª... tentativa. O total de tentativas é este tamanho + 1. */
  retryDelaysMs: readonly number[];
  /**
   * Validade de um envio em SENDING (pelo updatedAt). Passou disso, a fila entende que ele
   * ficou preso (erro ao gravar o resultado) e o devolve para PENDING. Padrão: 10 min.
   */
  sendingLeaseMs?: number;
};

/** Validade padrão de um envio em SENDING: 10 minutos. */
export const DEFAULT_SENDING_LEASE_MS = 10 * 60_000;

/** Padrão: 3 tentativas — na hora, depois de 30 s e depois de 2 min. */
export const DEFAULT_DELIVERY_QUEUE_OPTIONS: DeliveryQueueOptions = {
  retryDelaysMs: [30_000, 120_000],
  sendingLeaseMs: DEFAULT_SENDING_LEASE_MS,
};

const queuedFields = {
  id: true,
  organizationId: true,
  workOrderId: true,
  reportId: true,
  channel: true,
  destination: true,
  copyTo: true,
  message: true,
  attempts: true,
  requestedById: true,
  requestedByName: true,
} as const;

export class ReportDeliveryQueue {
  private running: Promise<void> | null = null;
  /** Alguém acordou a fila enquanto ela rodava: dá mais uma volta no fim. */
  private again = false;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private readonly maxAttempts: number;
  private readonly leaseMs: number;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly log: FastifyBaseLogger,
    /** Envia de fato (e-mail). Lança erro se falhar. */
    private readonly send: (delivery: QueuedDelivery) => Promise<void>,
    private readonly options: DeliveryQueueOptions = DEFAULT_DELIVERY_QUEUE_OPTIONS,
  ) {
    this.maxAttempts = options.retryDelaysMs.length + 1;
    this.leaseMs = options.sendingLeaseMs ?? DEFAULT_SENDING_LEASE_MS;
  }

  /**
   * Na subida do servidor: o que ficou SENDING (o processo caiu no meio do envio) volta
   * para PENDING e a fila roda. Ver o comentário do topo sobre o raro e-mail repetido.
   */
  async recover() {
    const result = await this.prisma.reportDelivery.updateMany({
      where: { status: "SENDING" },
      data: { status: "PENDING", nextAttemptAt: null },
    });
    if (result.count > 0) {
      this.log.warn({ count: result.count }, "Envios do PDF interrompidos voltaram para a fila");
    }
    this.wake();
  }

  /** Acorda a fila (chamado ao enfileirar). Se já está rodando, dá mais uma volta no fim. */
  wake() {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.running = this.loop()
      .catch((err: unknown) => this.log.error({ err }, "Falha na fila de envio do PDF"))
      .finally(() => {
        this.running = null;
        if (this.again) {
          this.again = false;
          this.wake();
        }
      });
  }

  /**
   * Para os testes (e o encerramento): espera até não haver mais nada PENDING nem SENDING,
   * inclusive as novas tentativas agendadas. Com tempos de espera curtos nos testes.
   */
  async drain(timeoutMs = 10_000) {
    const limit = Date.now() + timeoutMs;
    for (;;) {
      if (this.running) await this.running;
      const left = await this.prisma.reportDelivery.count({
        where: { status: { in: ["PENDING", "SENDING"] } },
      });
      if (left === 0 && !this.running) return;
      if (Date.now() > limit) throw new Error("A fila de envio não esvaziou a tempo.");
      await new Promise((resolve) => setTimeout(resolve, 5));
      // Se nada está rodando nem agendado, cutuca (ex.: envio criado direto no banco).
      if (!this.running && !this.timer) this.wake();
    }
  }

  /** Encerramento do app: não agenda mais nada e espera o envio em curso terminar. */
  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.running) await this.running;
  }

  /** Processa os envios que já podem sair, um por vez; depois agenda a próxima tentativa. */
  private async loop() {
    await this.releaseStaleSending();
    while (!this.stopped) {
      const now = new Date();
      const next = await this.prisma.reportDelivery.findFirst({
        where: {
          status: "PENDING",
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: queuedFields,
      });
      if (!next) break;
      await this.process(next);
    }
    if (!this.stopped) await this.scheduleNextRetry();
  }

  /**
   * Devolve para PENDING os envios presos em SENDING há mais que a validade (updatedAt
   * antigo). Acontece quando o e-mail falhou e nem a gravação da falha deu certo. Como no
   * recover(), o raro e-mail repetido é aceito em troca de nunca perder um envio.
   * Devolve quantos voltaram.
   */
  async releaseStaleSending(): Promise<number> {
    const result = await this.prisma.reportDelivery.updateMany({
      where: { status: "SENDING", updatedAt: { lt: new Date(Date.now() - this.leaseMs) } },
      data: { status: "PENDING", nextAttemptAt: null },
    });
    if (result.count > 0) {
      this.log.warn(
        { count: result.count, leaseMs: this.leaseMs },
        "Envios do PDF presos em SENDING voltaram para a fila",
      );
    }
    return result.count;
  }

  /**
   * Arma um timer para a próxima tentativa agendada (se houver) ou para o fim da validade
   * de um envio preso em SENDING (o que vier primeiro).
   */
  private async scheduleNextRetry() {
    const [waiting, stuck] = await Promise.all([
      this.prisma.reportDelivery.findFirst({
        where: { status: "PENDING", nextAttemptAt: { not: null } },
        orderBy: { nextAttemptAt: "asc" },
        select: { nextAttemptAt: true },
      }),
      this.prisma.reportDelivery.findFirst({
        where: { status: "SENDING" },
        orderBy: { updatedAt: "asc" },
        select: { updatedAt: true },
      }),
    ]);
    const times = [
      waiting?.nextAttemptAt?.getTime(),
      stuck ? stuck.updatedAt.getTime() + this.leaseMs + 1 : undefined,
    ].filter((t): t is number => t !== undefined);
    if (times.length === 0 || this.stopped) return;
    const delay = Math.max(0, Math.min(...times) - Date.now());
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.wake();
    }, delay);
    // O timer não segura o processo aberto (o encerramento chama stop()).
    this.timer.unref();
  }

  private async process(delivery: QueuedDelivery) {
    // Pega o envio só se ele continua PENDING (ninguém pegou antes).
    const claimed = await this.prisma.reportDelivery.updateMany({
      where: { id: delivery.id, status: "PENDING" },
      data: { status: "SENDING", attempts: { increment: 1 } },
    });
    if (claimed.count === 0) return;
    const attempt = delivery.attempts + 1;
    const context = {
      deliveryId: delivery.id,
      workOrderId: delivery.workOrderId,
      organizationId: delivery.organizationId,
      requestedById: delivery.requestedById,
      channel: delivery.channel,
      attempt,
    };
    try {
      await this.send({ ...delivery, attempts: attempt });
    } catch (err) {
      try {
        await this.failed(delivery, attempt, err, context);
      } catch (saveErr) {
        // Não conseguiu gravar a falha: não deixa o envio preso em SENDING.
        await this.backToQueue(delivery, attempt, err, saveErr, context);
      }
      return;
    }
    await this.sent(delivery);
    // Quem pediu, o quê, quando (hora do log) e que deu certo. O e-mail do cliente não vai
    // para o log (dado pessoal): fica só no banco, no envio e no histórico da OS.
    this.log.info(context, "PDF da OS enviado ao cliente");
  }

  /** Deu certo: SENT, histórico "enviado" e aviso no sino, tudo na mesma transação. */
  private async sent(delivery: QueuedDelivery) {
    const author = {
      organizationId: delivery.organizationId,
      userId: delivery.requestedById,
      userName: delivery.requestedByName,
    };
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.reportDelivery.update({
          where: { id: delivery.id },
          data: { status: "SENT", sentAt: new Date(), lastError: null, nextAttemptAt: null },
        });
        await recordWorkOrderEvent(
          tx,
          author,
          delivery.workOrderId,
          "REPORT_SENT",
          delivery.channel,
          delivery.destination,
          delivery.copyTo ? `cópia para ${delivery.copyTo}` : null,
        );
        await notifyWorkOrderSent(tx, {
          organizationId: delivery.organizationId,
          workOrderId: delivery.workOrderId,
        });
      });
    } catch (err) {
      // O e-mail já saiu: não volta para a fila (evita mandar de novo). Fica registrado no
      // log para a equipe corrigir o status à mão se precisar.
      this.log.error(
        { err, deliveryId: delivery.id, workOrderId: delivery.workOrderId },
        "E-mail do PDF saiu, mas não foi possível registrar o envio",
      );
      await this.prisma.reportDelivery
        .update({ where: { id: delivery.id }, data: { status: "SENT", sentAt: new Date() } })
        .catch((saveErr: unknown) => {
          // Nem o SENT simples gravou: fica SENDING e, passada a validade, sai de novo
          // (e-mail repetido, caso raro). Registrado para a equipe acompanhar.
          this.log.error(
            { err: saveErr, deliveryId: delivery.id, workOrderId: delivery.workOrderId },
            "Não foi possível marcar o envio do PDF como enviado",
          );
        });
    }
  }

  /**
   * Gravar a falha deu erro (banco ocupado, por exemplo): devolve o envio para PENDING com
   * nova tentativa agendada, só se ele ainda está SENDING. Se nem isso gravar, registra no
   * log e a validade (releaseStaleSending) devolve o envio depois.
   */
  private async backToQueue(
    delivery: QueuedDelivery,
    attempt: number,
    err: unknown,
    saveErr: unknown,
    context: Record<string, unknown>,
  ) {
    const reason = shortDeliveryError(err);
    const delays = this.options.retryDelaysMs;
    const wait = delays[Math.min(attempt, delays.length) - 1] ?? 0;
    try {
      await this.prisma.reportDelivery.updateMany({
        where: { id: delivery.id, status: "SENDING" },
        data: { status: "PENDING", lastError: reason, nextAttemptAt: new Date(Date.now() + wait) },
      });
      this.log.error(
        { ...context, reason, err: saveErr, retryInMs: wait },
        "Falha ao gravar o resultado do envio do PDF; voltou para a fila",
      );
    } catch (backErr) {
      this.log.error(
        { ...context, reason, err: backErr, leaseMs: this.leaseMs },
        "Envio do PDF ficou em SENDING; volta para a fila quando vencer a validade",
      );
    }
  }

  /** Falhou: agenda nova tentativa ou, se acabaram (ou não adianta), FAILED + histórico + sino. */
  private async failed(
    delivery: QueuedDelivery,
    attempt: number,
    err: unknown,
    context: Record<string, unknown>,
  ) {
    const reason = shortDeliveryError(err);
    // PDF substituído/sumido ou recusa 4xx do Resend (menos 429): não adianta repetir.
    const permanent = isPermanentDeliveryError(err);
    if (!permanent && attempt < this.maxAttempts) {
      const wait = this.options.retryDelaysMs[attempt - 1] ?? 0;
      await this.prisma.reportDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "PENDING",
          lastError: reason,
          nextAttemptAt: new Date(Date.now() + wait),
        },
      });
      this.log.warn(
        { ...context, reason, retryInMs: wait },
        "Falha ao enviar o PDF; nova tentativa",
      );
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.reportDelivery.update({
        where: { id: delivery.id },
        data: { status: "FAILED", lastError: reason, nextAttemptAt: null },
      });
      await recordWorkOrderEvent(
        tx,
        {
          organizationId: delivery.organizationId,
          userId: delivery.requestedById,
          userName: delivery.requestedByName,
        },
        delivery.workOrderId,
        "REPORT_SEND_FAILED",
        delivery.channel,
        delivery.destination,
        reason,
      );
      // Sino da gestão (vermelho): a falha não fica escondida só no histórico da OS.
      await notifyWorkOrderSendFailed(tx, {
        organizationId: delivery.organizationId,
        workOrderId: delivery.workOrderId,
        channel: delivery.channel,
        destination: delivery.destination,
        reason,
      });
    });
    this.log.error({ ...context, reason }, "Envio do PDF falhou de vez");
  }
}
