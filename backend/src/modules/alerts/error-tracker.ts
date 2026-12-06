import { createHash } from "node:crypto";
import type { FastifyBaseLogger, FastifyRequest } from "fastify";
import type { PrismaClient } from "../../database.js";
import type { PlatformAlerts } from "./platform-alerts.js";

/** Limites para não guardar textos enormes no banco. */
const MAX_MESSAGE = 500;
const MAX_STACK = 4000;
/** No máximo este tanto de e-mails de erro por hora (o resto fica só no painel). */
export const MAX_ERROR_EMAILS_PER_HOUR = 10;
/** Grupos resolvidos há mais que isso são apagados na limpeza periódica. */
export const RESOLVED_RETENTION_DAYS = 90;

const HOUR_MS = 60 * 60 * 1000;

/**
 * Remove dados sensíveis que às vezes aparecem em mensagens de erro (principalmente do
 * Prisma): e-mails, hashes de senha/token e tokens longos.
 */
export function maskSensitive(text: string): string {
  return text
    .replace(/[^\s"'<>@]+@[^\s"'<>@]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\$argon2[^\s"']*/gi, "[hash]")
    .replace(/\b[a-f0-9]{32,}\b/gi, "[hash]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[token]");
}

/**
 * Versão "genérica" da mensagem para agrupar: números, ids e textos entre aspas viram
 * marcadores. Assim "OS 123 não encontrada" e "OS 456 não encontrada" são o mesmo grupo.
 */
export function normalizeForGrouping(message: string): string {
  return maskSensitive(message)
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "?")
    .replace(/\bc[a-z0-9]{20,}\b/g, "[id]")
    .replace(/\d+/g, "N");
}

/**
 * Registra erros inesperados (500) agrupados, para o painel /plataforma/erros.
 * Avisa o dono da plataforma por e-mail só quando o grupo é novo ou volta depois de
 * resolvido, com limite de e-mails por hora. Nunca lança: se o registro falhar, só vai
 * para o log.
 */
export class ErrorTracker {
  /** Horários dos e-mails de erro enviados na última hora (limite por hora). */
  private emailTimes: number[] = [];

  constructor(
    private readonly prisma: PrismaClient,
    private readonly alerts: PlatformAlerts,
    private readonly log: FastifyBaseLogger,
  ) {}

  async record(error: Error, request: FastifyRequest) {
    try {
      // Rota "modelo" (/api/v1/x/:id) agrupa melhor que a URL real; sem query string.
      const route = request.routeOptions?.url ?? request.url.split("?")[0] ?? request.url;
      const method = request.method;
      const errorName = error.name || "Error";
      const message = maskSensitive(error.message || "(sem mensagem)").slice(0, MAX_MESSAGE);
      const fingerprint = createHash("sha256")
        .update(`${method}|${route}|${errorName}|${normalizeForGrouping(message)}`)
        .digest("hex");
      const organizationId =
        request.auth && request.auth.kind === "organization" ? request.auth.organizationId : null;
      const stack = error.stack ? maskSensitive(error.stack).slice(0, MAX_STACK) : null;
      const now = new Date();

      let notify = false;
      let reopened = false;
      const existing = await this.prisma.systemError.findUnique({
        where: { fingerprint },
        select: { id: true },
      });
      if (!existing) {
        try {
          await this.prisma.systemError.create({
            data: { fingerprint, method, route, errorName, message, stack, organizationId },
          });
          notify = true;
        } catch {
          // Outro pedido criou o mesmo grupo ao mesmo tempo: só soma.
          await this.bump(fingerprint, now, organizationId, stack);
        }
      } else {
        // Reabre de forma atômica: se dois pedidos chegarem juntos, só um "reabre" e avisa.
        const reopenedNow = await this.prisma.systemError.updateMany({
          where: { fingerprint, resolvedAt: { not: null } },
          data: { resolvedAt: null },
        });
        reopened = reopenedNow.count === 1;
        notify = reopened;
        await this.bump(fingerprint, now, organizationId, stack);
      }

      if (notify && this.takeEmailSlot(now.getTime())) {
        const organization = organizationId
          ? await this.prisma.organization.findUnique({
              where: { id: organizationId },
              select: { name: true },
            })
          : null;
        await this.alerts.systemError({
          method,
          route,
          message,
          organizationName: organization?.name,
          reopened,
          at: now,
        });
      }
    } catch (err) {
      this.log.error({ err }, "Falha ao registrar erro no painel da plataforma");
    }
  }

  /** Apaga grupos de erro resolvidos há mais de RESOLVED_RETENTION_DAYS dias. */
  async purgeOldResolved(now = new Date()) {
    const cutoff = new Date(now.getTime() - RESOLVED_RETENTION_DAYS * 24 * HOUR_MS);
    const result = await this.prisma.systemError.deleteMany({
      where: { resolvedAt: { not: null, lt: cutoff } },
    });
    return result.count;
  }

  /** Reserva uma "vaga" de e-mail na hora atual; falso se o limite já foi atingido. */
  private takeEmailSlot(now: number) {
    this.emailTimes = this.emailTimes.filter((t) => now - t < HOUR_MS);
    if (this.emailTimes.length >= MAX_ERROR_EMAILS_PER_HOUR) {
      this.log.warn("Limite de e-mails de erro por hora atingido; erro só registrado no painel");
      return false;
    }
    this.emailTimes.push(now);
    return true;
  }

  private bump(
    fingerprint: string,
    now: Date,
    organizationId: string | null,
    stack: string | null,
  ) {
    return this.prisma.systemError.update({
      where: { fingerprint },
      data: {
        count: { increment: 1 },
        lastSeenAt: now,
        stack,
        ...(organizationId ? { organizationId } : {}),
      },
    });
  }
}
