// Fila de envio do PDF da OS, dentro do próprio processo do servidor, com os pedidos
// gravados no banco (ReportDelivery). A rota só enfileira e "acorda" a fila; quem envia de
// fato é esta classe.
//
// Regras:
// - UM envio por vez, na ordem de criação (createdAt), entre os que já podem sair agora;
// - antes de enviar, marca SENDING com update condicional (só se ainda está PENDING): duas
//   voltas da fila nunca pegam o mesmo envio;
// - até 3 tentativas, com espera de 30 s e depois 2 min (nextAttemptAt); depois, FAILED;
// - falha "permanente" (PDF substituído ou arquivo sumiu) vira FAILED na hora;
// - ao subir o servidor (onReady), o que ficou SENDING volta para PENDING e a fila roda.
//   Se o servidor caiu DEPOIS de o e-mail sair e ANTES de gravar SENT, esse envio sai de
//   novo: aceitamos esse caso raro (e-mail repetido) em troca de nunca perder um envio.
//   Isso vale porque hoje há UM processo só; com vários servidores, a recuperação precisa
//   de dono/validade por envio (lease) antes de devolver SENDING para PENDING.
import type { FastifyBaseLogger } from "fastify";
import type { PrismaClient } from "../../database.js";
import { notifyWorkOrderSent } from "../notifications/notifications.service.js";
import { recordWorkOrderEvent } from "../work-orders/work-order-access.js";
import { PermanentDeliveryError, shortDeliveryError } from "./delivery-rules.js";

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
};

/** Padrão: 3 tentativas — na hora, depois de 30 s e depois de 2 min. */
export const DEFAULT_DELIVERY_QUEUE_OPTIONS: DeliveryQueueOptions = {
  retryDelaysMs: [30_000, 120_000],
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

  constructor(
    private readonly prisma: PrismaClient,
    private readonly log: FastifyBaseLogger,
    /** Envia de fato (e-mail). Lança erro se falhar. */
    private readonly send: (delivery: QueuedDelivery) => Promise<void>,
    private readonly options: DeliveryQueueOptions = DEFAULT_DELIVERY_QUEUE_OPTIONS,
  ) {
    this.maxAttempts = options.retryDelaysMs.length + 1;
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

  /** Arma um timer para a próxima tentativa agendada (se houver). */
  private async scheduleNextRetry() {
    const waiting = await this.prisma.reportDelivery.findFirst({
      where: { status: "PENDING", nextAttemptAt: { not: null } },
      orderBy: { nextAttemptAt: "asc" },
      select: { nextAttemptAt: true },
    });
    if (!waiting?.nextAttemptAt || this.stopped) return;
    const delay = Math.max(0, waiting.nextAttemptAt.getTime() - Date.now());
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
      await this.failed(delivery, attempt, err, context);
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
        .catch(() => undefined);
    }
  }

  /** Falhou: agenda nova tentativa ou, se acabaram (ou não adianta), FAILED + histórico. */
  private async failed(
    delivery: QueuedDelivery,
    attempt: number,
    err: unknown,
    context: Record<string, unknown>,
  ) {
    const reason = shortDeliveryError(err);
    const permanent = err instanceof PermanentDeliveryError;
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
    });
    this.log.error({ ...context, reason }, "Envio do PDF falhou de vez");
  }
}
