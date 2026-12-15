import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import type { Mailer } from "../alerts/mailer.js";
import { assertOwnedKey, buildFileKey, type FileStorage } from "../storage/file-storage.js";
import { photoForPdf } from "../storage/images.js";
import {
  findScopedWorkOrder,
  recordWorkOrderEvent,
  type Actor,
} from "../work-orders/work-order-access.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";
import { canDownloadReport, itemTotal, MANAGEMENT_ROLES } from "../work-orders/work-order-rules.js";
import type { QueuedDelivery } from "./delivery-queue.js";
import {
  AVAILABLE_CHANNELS,
  deliveryKeyBase,
  deliveryRequestPlan,
  PermanentDeliveryError,
  type DeliveryRequestChannel,
} from "./delivery-rules.js";
import { renderReportPdf } from "./pdf/templates.js";
import {
  formatDate,
  formatDateTime,
  formatDocument,
  formatLongDate,
  formatMoney,
  formatPayment,
  formatPhone,
  formatQuantity,
  formatTime,
  formatTimeRange,
  formatWarranty,
  applyReportOptions,
  optionsFromColumns,
  REPORT_TEMPLATES,
  reportOptionSelect,
  type ReportData,
  type ReportOptions,
  type ReportTemplate,
} from "./report-data.js";
import { sampleReportData } from "./sample.js";
import { equipmentDetails } from "../equipment/equipment-rules.js";
import { formatVerifyCode, newVerifyCode, normalizeVerifyCode, verifyUrl } from "./verify-code.js";

/** Limites de envio por e-mail (evita usar o sistema para mandar spam). */
export const SEND_LIMITS = {
  /** Envios da MESMA OS em 24 horas. */
  perWorkOrderPerDay: 10,
  /** Envios da empresa inteira em 24 horas. */
  perOrganizationPerDay: 100,
  messageMax: 1000,
} as const;

const DAY_MS = 86_400_000;

/**
 * Nome do arquivo do PDF, igual no download e no anexo do e-mail:
 * Relatorio-OS-00011.pdf na primeira versão e Relatorio-OS-00011-v2.pdf nas seguintes.
 */
export function reportFilename(number: number, version: number): string {
  const code = formatWorkOrderNumber(number);
  return `Relatorio-${code}${version > 1 ? `-v${version}` : ""}.pdf`;
}

/** Versão do PDF como sai na API (sem a chave do arquivo). */
const reportFields = {
  id: true,
  version: true,
  status: true,
  template: true,
  verifyCode: true,
  sha256: true,
  sizeBytes: true,
  pageCount: true,
  supersededAt: true,
  createdAt: true,
} as const;

type ReportRow = {
  id: string;
  version: number;
  status: string;
  template: string;
  verifyCode: string;
  sha256: string | null;
  sizeBytes: number | null;
  pageCount: number | null;
  supersededAt: Date | null;
  createdAt: Date;
};

/**
 * Envio (fila) como sai da consulta. A mensagem livre (`message`) NÃO é lida aqui: ela só
 * vai no e-mail (a fila lê direto do banco) e não aparece na lista nem no acompanhamento.
 */
const deliveryFields = {
  id: true,
  channel: true,
  destination: true,
  copyTo: true,
  status: true,
  attempts: true,
  lastError: true,
  idempotencyKey: true,
  requestedByName: true,
  nextAttemptAt: true,
  sentAt: true,
  createdAt: true,
  reportId: true,
} as const;

type DeliveryRow = {
  id: string;
  channel: string;
  destination: string;
  copyTo: string | null;
  status: string;
  attempts: number;
  lastError: string | null;
  idempotencyKey: string;
  requestedByName: string;
  nextAttemptAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
  reportId: string;
};

/** Contexto mínimo de quem gerou (a conclusão vem de um usuário; o histórico guarda o nome). */
type Author = Pick<Actor, "organizationId" | "userId" | "userName">;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * PDF da OS (relatório de conclusão).
 *
 * - Gerado SÓ quando a OS é concluída, FORA da transação da conclusão (gerar PDF é lento e
 *   pode falhar; a conclusão não pode depender disso). Falhou: fica uma versão FAILED no
 *   histórico e a tela oferece "Gerar de novo".
 * - Cada conclusão gera uma versão nova; a anterior fica marcada como substituída.
 * - O arquivo nunca é reescrito: o hash SHA-256 guardado confere com o PDF entregue.
 */
export class ReportsService {
  /** Fila de envio (acordada a cada pedido). */
  private queue: { wake(): void } | null = null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: FileStorage,
    private readonly mailer: Mailer,
    private readonly appUrl: string,
    private readonly log: FastifyBaseLogger,
  ) {}

  private toApi(row: ReportRow) {
    const { verifyCode, ...rest } = row;
    return {
      ...rest,
      current: row.status === "READY" && row.supersededAt === null,
      verifyCode: formatVerifyCode(verifyCode),
      verifyUrl: verifyUrl(this.appUrl, verifyCode),
    };
  }

  /* ------------------------------------------------------------------ geração */

  /**
   * Chamado depois que a conclusão foi gravada. NUNCA lança erro: qualquer falha vira uma
   * versão FAILED (com motivo técnico curto) e um registro no histórico.
   */
  async generateAfterCompletion(author: Author, workOrderId: string) {
    try {
      return await this.generate(author, workOrderId);
    } catch (err) {
      // Só o tipo do erro: a mensagem pode carregar dados da OS.
      this.log.error(
        { errName: err instanceof Error ? err.name : "Erro", workOrderId },
        "Falha ao gerar o PDF da OS",
      );
      return null;
    }
  }

  /** Gera uma nova versão do PDF da OS concluída. */
  async generate(author: Author, workOrderId: string) {
    const orgId = author.organizationId;
    const order = await this.prisma.workOrder.findFirst({
      where: { id: workOrderId, organizationId: orgId },
      select: { id: true, status: true },
    });
    if (!order) throw new AppError(404, "WORK_ORDER_NOT_FOUND", "Ordem de serviço não encontrada.");
    if (order.status !== "COMPLETED") {
      throw new AppError(409, "WORK_ORDER_NOT_COMPLETED", "O PDF só é gerado com a OS concluída.");
    }
    const code = newVerifyCode();
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
      select: { reportTemplate: true, name: true },
    });
    const template = (REPORT_TEMPLATES as readonly string[]).includes(org.reportTemplate)
      ? (org.reportTemplate as ReportTemplate)
      : "CLASSIC";

    let key: string | null = null;
    try {
      const data = await this.buildData(orgId, workOrderId, template, code);
      const { pdf, pageCount } = await renderReportPdf(data);
      const sha256 = createHash("sha256").update(pdf).digest("hex");
      key = buildFileKey(orgId, "reports", "pdf");
      await this.storage.put(key, pdf);
      const fileKey = key;
      const row = await this.prisma.$transaction(async (tx) => {
        const last = await tx.workOrderReport.findFirst({
          where: { workOrderId, organizationId: orgId },
          orderBy: { version: "desc" },
          select: { version: true },
        });
        const version = (last?.version ?? 0) + 1;
        // A versão anterior deixa de valer (a verificação passa a dizer "substituído").
        await tx.workOrderReport.updateMany({
          where: { workOrderId, organizationId: orgId, status: "READY", supersededAt: null },
          data: { supersededAt: new Date() },
        });
        const created = await tx.workOrderReport.create({
          data: {
            organizationId: orgId,
            workOrderId,
            version,
            status: "READY",
            template,
            // Nome da empresa na emissão (a verificação do QR usa este).
            companyName: org.name,
            verifyCode: code,
            fileKey,
            sha256,
            sizeBytes: pdf.length,
            pageCount,
          },
          select: reportFields,
        });
        await recordWorkOrderEvent(
          tx,
          author,
          workOrderId,
          "REPORT_GENERATED",
          null,
          `v${version}`,
        );
        return created;
      });
      return this.toApi(row);
    } catch (err) {
      if (key) await this.storage.delete(key).catch(() => undefined);
      await this.recordFailure(author, workOrderId, template, err);
      throw err instanceof AppError
        ? err
        : new AppError(500, "REPORT_FAILED", "Não foi possível gerar o PDF. Tente gerar de novo.");
    }
  }

  /** Versão FAILED: a tela mostra o aviso e o botão "Gerar de novo". */
  private async recordFailure(author: Author, workOrderId: string, template: string, err: unknown) {
    try {
      await this.prisma.$transaction(async (tx) => {
        const last = await tx.workOrderReport.findFirst({
          where: { workOrderId, organizationId: author.organizationId },
          orderBy: { version: "desc" },
          select: { version: true },
        });
        const version = (last?.version ?? 0) + 1;
        await tx.workOrderReport.create({
          data: {
            organizationId: author.organizationId,
            workOrderId,
            version,
            status: "FAILED",
            template,
            verifyCode: newVerifyCode(),
            // Só o tipo do erro (sem mensagem, que pode ter dado do cliente).
            errorMessage: err instanceof Error ? err.name.slice(0, 100) : "Erro",
          },
        });
        await recordWorkOrderEvent(tx, author, workOrderId, "REPORT_FAILED", null, `v${version}`);
      });
    } catch (inner) {
      this.log.error({ err: inner, workOrderId }, "Falha ao registrar erro do PDF");
    }
  }

  /** Junta tudo o que o PDF mostra, já formatado. */
  async buildData(
    organizationId: string,
    workOrderId: string,
    template: ReportTemplate,
    code: string,
  ): Promise<ReportData> {
    const order = await this.prisma.workOrder.findFirstOrThrow({
      where: { id: workOrderId, organizationId },
      select: {
        number: true,
        title: true,
        description: true,
        address: true,
        scheduledStart: true,
        completedAt: true,
        totalCents: true,
        workPerformed: true,
        technicianNotes: true,
        paymentMethod: true,
        paymentStatus: true,
        warrantyEnabled: true,
        warrantyDays: true,
        quoteStatus: true,
        quoteApprovedAt: true,
        organization: {
          select: {
            name: true,
            document: true,
            phone: true,
            email: true,
            address: true,
            brandColor: true,
            logoKey: true,
            warrantyTerms: true,
            ...reportOptionSelect,
          },
        },
        customer: {
          select: { name: true, document: true, phone: true, address: true, city: true },
        },
        technician: { select: { name: true } },
        service: { select: { name: true } },
        items: {
          select: { description: true, quantityMilli: true, unitPriceCents: true },
          orderBy: { position: "asc" },
        },
        // Equipamentos atendidos (Fase G), na ordem do código.
        equipment: {
          select: {
            equipment: {
              select: {
                code: true,
                name: true,
                brand: true,
                model: true,
                serialNumber: true,
                location: true,
              },
            },
          },
        },
        events: {
          where: { type: "STATUS_CHANGED", toValue: "IN_PROGRESS" },
          select: { createdAt: true },
          orderBy: { createdAt: "desc" },
        },
        photos: {
          select: { phase: true, caption: true, fileKey: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
        signatures: { select: { role: true, signerName: true, signedAt: true, fileKey: true } },
      },
    });
    const org = order.organization;
    const completedAt = order.completedAt ?? new Date();
    // Início do atendimento: a última vez que a OS entrou "Em andamento" antes de concluir.
    const started =
      order.events.find((e) => e.createdAt.getTime() <= completedAt.getTime())?.createdAt ?? null;
    const file = async (key: string) => {
      assertOwnedKey(key, organizationId);
      return this.storage.get(key);
    };

    // Uma foto por vez: assim cada PDF ocupa no máximo um lugar na fila do sharp (que tem
    // teto) e uma OS com muitas fotos não lota a fila sozinha (o que daria 503 BUSY).
    const photos: Array<{ phase: string; caption: string; data: Buffer } | null> = [];
    const showPhotos = order.organization.reportShowPhotos;
    for (const photo of showPhotos ? order.photos : []) {
      const data = await file(photo.fileKey);
      photos.push(
        data
          ? {
              phase: photo.phase,
              caption: photo.caption ?? (photo.phase === "BEFORE" ? "Antes" : "Depois"),
              data: await photoForPdf(data),
            }
          : null,
      );
    }
    const signatureOf = async (role: string) => {
      const sig = order.signatures.find((s) => s.role === role);
      if (!sig) return null;
      const image = await file(sig.fileKey);
      return image ? { image, name: sig.signerName, signedAt: formatDateTime(sig.signedAt) } : null;
    };
    const items = order.items.map((item) => ({
      description: item.description,
      quantity: formatQuantity(item.quantityMilli),
      unitPrice: formatMoney(item.unitPriceCents),
      total: formatMoney(itemTotal(item.quantityMilli, item.unitPriceCents)),
    }));
    const customerAddress =
      order.address ??
      ([order.customer.address, order.customer.city].filter(Boolean).join(" — ") || null);
    const code4 = formatVerifyCode(code);
    const url = verifyUrl(this.appUrl, code);
    const number = formatWorkOrderNumber(order.number);

    // Interruptores da empresa: o que está desligado nem é lido do armazenamento.
    const show = optionsFromColumns(org);
    return applyReportOptions({
      template,
      brandColor: org.brandColor,
      show,
      logo: org.logoKey ? await file(org.logoKey) : null,
      company: {
        name: org.name,
        document: formatDocument(org.document, false),
        contact: [formatPhone(org.phone), org.email].filter(Boolean).join(" · ") || null,
        address: org.address,
      },
      code: number,
      number: number.replace(/^OS-/, ""),
      completedDate: formatDate(completedAt),
      completedLongDate: formatLongDate(completedAt),
      customer: {
        name: order.customer.name,
        document: formatDocument(order.customer.document, true),
        phone: formatPhone(order.customer.phone),
        address: customerAddress,
      },
      technicianName: order.technician?.name ?? null,
      date: formatDate(started ?? completedAt),
      timeRange: started ? formatTimeRange(started, completedAt) : null,
      timeStart: started ? formatTime(started) : null,
      timeEnd: formatTime(completedAt),
      serviceType: order.service?.name ?? null,
      // Os itens do PDF são os atuais (orçamento aprovado + aditivos).
      quoteApprovedDate:
        order.quoteStatus === "APPROVED" && order.quoteApprovedAt
          ? formatDate(order.quoteApprovedAt)
          : null,
      problem: order.description ? `${order.title}\n${order.description}` : order.title,
      workPerformed: order.workPerformed,
      items,
      equipment: order.equipment
        .map((link) => link.equipment)
        .sort((a, b) => a.code - b.code)
        .map((e) => ({ name: e.name, details: equipmentDetails(e) })),
      total: formatMoney(order.totalCents),
      payment: formatPayment(order.paymentMethod, order.paymentStatus),
      // Garantia desligada na OS: o bloco de garantia não aparece no PDF.
      warranty: order.warrantyEnabled ? formatWarranty(order.warrantyDays, completedAt) : null,
      warrantyTerms: org.warrantyTerms,
      notes: order.technicianNotes,
      photosBefore: photos.filter((p) => p?.phase === "BEFORE").map((p) => p!),
      photosAfter: photos.filter((p) => p?.phase === "AFTER").map((p) => p!),
      customerSignature: await signatureOf("CUSTOMER"),
      technicianSignature: show.technicianSignature ? await signatureOf("TECHNICIAN") : null,
      verifyUrl: url,
      verifyLabel: code4,
      generatedAt: formatDateTime(new Date()),
    });
  }

  /* ------------------------------------------------------------------ consulta */

  /**
   * O PDF guardado mostra forma e situação do pagamento: o técnico não baixa o arquivo
   * nem vê o histórico de envios ao cliente (só a situação do PDF, em `list`).
   */
  private assertCanSeeReportFile(actor: Actor) {
    if (!canDownloadReport(actor.role)) {
      throw new AppError(403, "FORBIDDEN", "O PDF da OS fica com a gestão.");
    }
  }

  async list(actor: Actor, workOrderId: string) {
    await findScopedWorkOrder(this.prisma, actor, workOrderId, { id: true });
    const rows = await this.prisma.workOrderReport.findMany({
      where: { workOrderId, organizationId: actor.organizationId },
      select: reportFields,
      orderBy: { version: "desc" },
    });
    return { data: rows.map((row) => this.toApi(row)) };
  }

  /** Bytes do PDF de uma versão (sempre conferindo empresa e escopo da OS). */
  async file(actor: Actor, workOrderId: string, reportId: string) {
    this.assertCanSeeReportFile(actor);
    const order = await findScopedWorkOrder(this.prisma, actor, workOrderId, { number: true });
    const row = await this.prisma.workOrderReport.findFirst({
      where: { id: reportId, workOrderId, organizationId: actor.organizationId, status: "READY" },
      select: { fileKey: true, version: true },
    });
    if (!row?.fileKey) throw new AppError(404, "REPORT_NOT_FOUND", "PDF não encontrado.");
    assertOwnedKey(row.fileKey, actor.organizationId);
    const data = await this.storage.get(row.fileKey);
    if (!data) throw new AppError(404, "REPORT_NOT_FOUND", "PDF não encontrado.");
    return { data, filename: reportFilename(order.number, row.version) };
  }

  /**
   * "Gerar de novo": só para OS concluída cuja última versão falhou (ou OS concluída antes
   * de existir o PDF). Se já há uma versão válida, não gera outra (o documento é único).
   */
  async regenerate(actor: Actor, workOrderId: string) {
    const order = await findScopedWorkOrder(this.prisma, actor, workOrderId, { status: true });
    if (order.status !== "COMPLETED") {
      throw new AppError(409, "WORK_ORDER_NOT_COMPLETED", "O PDF só é gerado com a OS concluída.");
    }
    const current = await this.prisma.workOrderReport.findFirst({
      where: { workOrderId, organizationId: actor.organizationId },
      orderBy: { version: "desc" },
      select: { status: true },
    });
    if (current?.status === "READY") {
      throw new AppError(409, "REPORT_EXISTS", "Esta OS já tem um PDF válido.");
    }
    return this.generate(actor, workOrderId);
  }

  /* ------------------------------------------------------------------ envio */

  /** Liga a fila (o app cria a fila depois do service; ela é acordada a cada pedido). */
  attachQueue(queue: { wake(): void }) {
    this.queue = queue;
  }

  /**
   * Pedido de envio do PDF atual ao cliente. NÃO envia: grava o pedido (ReportDelivery) e
   * acorda a fila, que manda o e-mail, registra no histórico e avisa no sino.
   *
   * - Só a gestão (dono, administrador, gestor) envia; técnico e financeiro não.
   * - WhatsApp (e "Ambos") ainda não existe: 422 CHANNEL_UNAVAILABLE.
   * - Mesmo pedido com um envio ainda pendente, enviando ou já enviado: devolve o existente
   *   (`deduplicated: true`) — é o clique duplo. Reenviar de propósito: `resend: true`.
   * - Limites (10 por OS, somando as versões do PDF, e 100 por empresa em 24 h) contam os envios pedidos que não
   *   falharam; o pedido deduplicado não conta como envio novo.
   */
  async send(
    actor: Actor,
    workOrderId: string,
    input: {
      to: string;
      message: string | null;
      copyToMe: boolean;
      channel: DeliveryRequestChannel;
      resend: boolean;
    },
  ) {
    const orgId = actor.organizationId;
    const order = await findScopedWorkOrder(this.prisma, actor, workOrderId, { status: true });
    if (!MANAGEMENT_ROLES.includes(actor.role)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Só o dono, o administrador ou o gestor enviam o relatório ao cliente.",
      );
    }
    if (!AVAILABLE_CHANNELS.includes(input.channel)) {
      throw new AppError(422, "CHANNEL_UNAVAILABLE", "WhatsApp em breve.");
    }
    if (order.status !== "COMPLETED") {
      throw new AppError(
        409,
        "WORK_ORDER_NOT_COMPLETED",
        "Só OS concluída tem relatório para enviar.",
      );
    }
    // Pega a versão MAIS NOVA, qualquer que seja o status: se a última geração falhou,
    // não manda a anterior (que pode estar desatualizada) — pede para gerar de novo.
    const report = await this.prisma.workOrderReport.findFirst({
      where: { workOrderId, organizationId: orgId },
      orderBy: { version: "desc" },
      select: { id: true, fileKey: true, status: true, supersededAt: true },
    });
    if (!report?.fileKey || report.status !== "READY" || report.supersededAt) {
      throw new AppError(409, "REPORT_NOT_READY", "O PDF ainda não está pronto. Gere de novo.");
    }

    const channel = "EMAIL";
    const destination = input.to.toLowerCase();
    const base = deliveryKeyBase({ workOrderId, reportId: report.id, channel, destination });
    const previous = await this.prisma.reportDelivery.findMany({
      where: { organizationId: orgId, idempotencyKey: { startsWith: `${base}#` } },
      select: deliveryFields,
    });
    const plan = deliveryRequestPlan(base, previous, input.resend);
    if (plan.action === "reuse") return this.toDeliveryResponse(plan.existing, true);

    await this.checkSendLimits(orgId, workOrderId);
    const me = input.copyToMe
      ? await this.prisma.user.findFirst({
          where: { id: actor.userId, organizationId: orgId },
          select: { email: true },
        })
      : null;
    const copyTo = me?.email && me.email !== destination ? me.email : null;

    let created: DeliveryRow;
    try {
      created = await this.prisma.reportDelivery.create({
        data: {
          organizationId: orgId,
          workOrderId,
          reportId: report.id,
          channel,
          destination,
          copyTo,
          message: input.message,
          idempotencyKey: plan.idempotencyKey,
          requestedById: actor.userId,
          requestedByName: actor.userName,
        },
        select: deliveryFields,
      });
    } catch (err) {
      // Dois cliques ao mesmo tempo: os dois calcularam a mesma chave; o banco (chave
      // única) deixa passar só um. O outro devolve o envio que ganhou.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const winner = await this.prisma.reportDelivery.findFirst({
          where: { organizationId: orgId, idempotencyKey: plan.idempotencyKey },
          select: deliveryFields,
        });
        if (winner) return this.toDeliveryResponse(winner, true);
      }
      throw err;
    }
    this.queue?.wake();
    return this.toDeliveryResponse(created, false);
  }

  /**
   * 10 por OS (qualquer versão do PDF) e 100 por empresa em 24 h. Contam os pedidos na fila, enviados e também os que
   * FALHARAM depois de tentar (attempts > 0): cada tentativa chegou a falar com o provedor,
   * e sem isso e-mails recusados (4xx) poderiam ser repetidos sem limite. Só não conta o
   * FAILED que nem chegou a ser tentado.
   */
  private async checkSendLimits(organizationId: string, workOrderId: string) {
    const since = new Date(Date.now() - DAY_MS);
    const counted = {
      createdAt: { gte: since },
      NOT: { status: "FAILED", attempts: 0 },
    };
    const [perOrder, perOrg] = await Promise.all([
      this.prisma.reportDelivery.count({ where: { organizationId, workOrderId, ...counted } }),
      this.prisma.reportDelivery.count({ where: { organizationId, ...counted } }),
    ]);
    // Observação: contagem e gravação não são atômicas; dois pedidos simultâneos podem
    // passar 1 além do limite — aceitável (há também o limite por minuto na rota).
    if (perOrder >= SEND_LIMITS.perWorkOrderPerDay) {
      throw new AppError(
        429,
        "SEND_LIMIT",
        `Esta OS já foi enviada ${SEND_LIMITS.perWorkOrderPerDay} vezes nas últimas 24 horas. Tente amanhã ou use "Baixar".`,
      );
    }
    if (perOrg >= SEND_LIMITS.perOrganizationPerDay) {
      throw new AppError(
        429,
        "SEND_LIMIT",
        "Limite diário de envios da empresa atingido. Tente amanhã.",
      );
    }
  }

  private toDeliveryResponse(row: DeliveryRow, deduplicated: boolean) {
    return {
      id: row.id,
      status: row.status,
      channel: row.channel,
      destination: row.destination,
      copyTo: row.copyTo,
      deduplicated,
    };
  }

  /**
   * Envio como sai na listagem e no acompanhamento (com a versão do PDF). Sem a mensagem
   * livre e sem a chave de idempotência; a cópia (e-mail de quem pediu) só para a gestão —
   * técnico e financeiro recebem null.
   */
  private toDeliveryApi(
    actor: Actor,
    row: DeliveryRow & { report: { version: number; verifyCode: string } },
  ) {
    const { report, idempotencyKey: _key, ...rest } = row;
    void _key;
    return {
      ...rest,
      copyTo: MANAGEMENT_ROLES.includes(actor.role) ? rest.copyTo : null,
      reportVersion: report.version,
      reportVerifyCode: formatVerifyCode(report.verifyCode),
    };
  }

  /** Envios da OS, mais novo primeiro (escopo: empresa; técnico só nas OS dele). */
  async listDeliveries(actor: Actor, workOrderId: string) {
    this.assertCanSeeReportFile(actor);
    await findScopedWorkOrder(this.prisma, actor, workOrderId, { id: true });
    const rows = await this.prisma.reportDelivery.findMany({
      where: { workOrderId, organizationId: actor.organizationId },
      select: { ...deliveryFields, report: { select: { version: true, verifyCode: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    });
    return { data: rows.map((row) => this.toDeliveryApi(actor, row)) };
  }

  /** Um envio (a tela consulta até sair de PENDING/SENDING e mostra o aviso). */
  async getDelivery(actor: Actor, workOrderId: string, deliveryId: string) {
    this.assertCanSeeReportFile(actor);
    await findScopedWorkOrder(this.prisma, actor, workOrderId, { id: true });
    const row = await this.prisma.reportDelivery.findFirst({
      where: { id: deliveryId, workOrderId, organizationId: actor.organizationId },
      select: { ...deliveryFields, report: { select: { version: true, verifyCode: true } } },
    });
    if (!row) throw new AppError(404, "DELIVERY_NOT_FOUND", "Envio não encontrado.");
    return this.toDeliveryApi(actor, row);
  }

  /**
   * Chamado PELA FILA: monta e manda o e-mail de um envio. Lança erro se falhar (a fila
   * decide se tenta de novo). PDF substituído ou arquivo sumido: falha permanente.
   * Anexo, cópia, resposta para a empresa e o texto livre (marcado e escapado) são os
   * mesmos de antes da fila.
   */
  async deliverEmail(delivery: QueuedDelivery) {
    const orgId = delivery.organizationId;
    const report = await this.prisma.workOrderReport.findFirst({
      where: { id: delivery.reportId, workOrderId: delivery.workOrderId, organizationId: orgId },
      select: {
        fileKey: true,
        status: true,
        supersededAt: true,
        verifyCode: true,
        version: true,
      },
    });
    if (!report?.fileKey || report.status !== "READY") {
      throw new PermanentDeliveryError("PDF desta versão não está disponível.");
    }
    if (report.supersededAt) {
      throw new PermanentDeliveryError("PDF substituído por uma versão mais nova. Envie de novo.");
    }
    assertOwnedKey(report.fileKey, orgId);
    const pdf = await this.storage.get(report.fileKey);
    if (!pdf) throw new PermanentDeliveryError("Arquivo do PDF não encontrado. Gere de novo.");
    const order = await this.prisma.workOrder.findFirstOrThrow({
      where: { id: delivery.workOrderId, organizationId: orgId },
      select: { number: true, organization: { select: { name: true, email: true } } },
    });

    const code = formatWorkOrderNumber(order.number);
    const company = order.organization.name;
    const link = verifyUrl(this.appUrl, report.verifyCode);
    // Texto livre vem marcado como da empresa, para o cliente não confundir com o sistema.
    const intro = delivery.message
      ? `Mensagem de ${company}:
${delivery.message}`
      : `Olá! Segue o relatório do atendimento ${code}.`;
    const text = `${intro}\n\nO relatório está em anexo (PDF). Para conferir a autenticidade: ${link}\n\n${company}`;
    const html = `<p>${escapeHtml(intro).replace(/\n/g, "<br>")}</p><p>O relatório está em anexo (PDF). Para conferir a autenticidade, acesse <a href="${escapeHtml(link)}">${escapeHtml(link)}</a>.</p><p>${escapeHtml(company)}</p>`;
    await this.mailer.send({
      to: delivery.destination,
      ...(delivery.copyTo ? { cc: [delivery.copyTo] } : {}),
      // Resposta do cliente vai para a empresa, não para o remetente do sistema.
      ...(order.organization.email ? { replyTo: order.organization.email } : {}),
      subject: `Relatório de atendimento ${code} — ${company}`,
      text,
      html,
      attachments: [
        // Mesmo nome do download (com -v2, -v3... a partir da segunda versão).
        {
          filename: reportFilename(order.number, report.version),
          content: pdf,
          contentType: "application/pdf",
        },
      ],
    });
  }

  /* ------------------------------------------------------------------ verificação pública */

  /**
   * Página pública "este documento é verdadeiro?". Mostra SÓ: empresa, número da OS, datas,
   * versão e hash do PDF. Nada do cliente (nome, endereço, valores) — quem tem o PDF já vê;
   * quem só tem o código não descobre nada pessoal.
   */
  async verify(rawCode: string) {
    const code = normalizeVerifyCode(rawCode);
    const row = code
      ? await this.prisma.workOrderReport.findFirst({
          where: { verifyCode: code, status: "READY" },
          select: {
            version: true,
            sha256: true,
            pageCount: true,
            supersededAt: true,
            createdAt: true,
            companyName: true,
            organization: { select: { name: true } },
            workOrder: { select: { number: true, completedAt: true } },
          },
        })
      : null;
    if (!row) {
      throw new AppError(404, "REPORT_NOT_FOUND", "Documento não encontrado. Confira o código.");
    }
    return {
      status: row.supersededAt ? "SUPERSEDED" : "VALID",
      code: formatVerifyCode(code!),
      // Nome da época da emissão; o atual só serve de reserva para PDFs sem nome gravado.
      company: row.companyName ?? row.organization.name,
      workOrder: formatWorkOrderNumber(row.workOrder.number),
      version: row.version,
      issuedAt: row.createdAt,
      supersededAt: row.supersededAt,
      sha256: row.sha256,
      pageCount: row.pageCount,
    };
  }

  /* ------------------------------------------------------------------ exemplo */

  /**
   * PDF de exemplo com a logo/cor/dados da empresa (botão "Ver exemplo").
   * Interruptores: os enviados na consulta valem (a tela mostra antes de salvar); os que
   * não vierem usam o que está salvo na empresa.
   */
  async sample(
    organizationId: string,
    template: ReportTemplate,
    brandColor?: string,
    override: Partial<ReportOptions> = {},
  ) {
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: {
        name: true,
        document: true,
        phone: true,
        email: true,
        address: true,
        brandColor: true,
        logoKey: true,
        ...reportOptionSelect,
      },
    });
    let logo: Buffer | null = null;
    if (org.logoKey) {
      assertOwnedKey(org.logoKey, organizationId);
      logo = await this.storage.get(org.logoKey);
    }
    const data = await sampleReportData({
      template,
      brandColor: brandColor ?? org.brandColor,
      logo,
      company: {
        name: org.name,
        document: formatDocument(org.document, false),
        contact: [formatPhone(org.phone), org.email].filter(Boolean).join(" · ") || null,
        address: org.address,
      },
      verifyUrl: verifyUrl(this.appUrl, "EXEMPLO00000"),
      show: { ...optionsFromColumns(org), ...override },
    });
    return (await renderReportPdf(data)).pdf;
  }
}
