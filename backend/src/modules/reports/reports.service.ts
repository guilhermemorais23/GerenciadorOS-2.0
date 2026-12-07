import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import type { Mailer } from "../alerts/mailer.js";
import { notifyWorkOrderSent } from "../notifications/notifications.service.js";
import { assertOwnedKey, buildFileKey, type FileStorage } from "../storage/file-storage.js";
import { photoForPdf } from "../storage/images.js";
import {
  findScopedWorkOrder,
  recordWorkOrderEvent,
  type Actor,
} from "../work-orders/work-order-access.js";
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";
import { itemTotal } from "../work-orders/work-order-rules.js";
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
  REPORT_TEMPLATES,
  type ReportData,
  type ReportTemplate,
} from "./report-data.js";
import { sampleReportData } from "./sample.js";
import { formatVerifyCode, newVerifyCode, normalizeVerifyCode, verifyUrl } from "./verify-code.js";

/** Limites de envio por e-mail (evita usar o sistema para mandar spam). */
export const SEND_LIMITS = {
  /** Envios da MESMA OS em 24 horas. */
  perWorkOrderPerDay: 5,
  /** Envios da empresa inteira em 24 horas. */
  perOrganizationPerDay: 100,
  messageMax: 1000,
} as const;

const DAY_MS = 86_400_000;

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
      select: { reportTemplate: true },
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
        warrantyDays: true,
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
    for (const photo of order.photos) {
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

    return {
      template,
      brandColor: org.brandColor,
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
      problem: order.description ? `${order.title}\n${order.description}` : order.title,
      workPerformed: order.workPerformed,
      items,
      total: formatMoney(order.totalCents),
      payment: formatPayment(order.paymentMethod, order.paymentStatus),
      warranty: formatWarranty(order.warrantyDays, completedAt),
      warrantyTerms: org.warrantyTerms,
      notes: order.technicianNotes,
      photosBefore: photos.filter((p) => p?.phase === "BEFORE").map((p) => p!),
      photosAfter: photos.filter((p) => p?.phase === "AFTER").map((p) => p!),
      customerSignature: await signatureOf("CUSTOMER"),
      technicianSignature: await signatureOf("TECHNICIAN"),
      verifyUrl: url,
      verifyLabel: code4,
      generatedAt: formatDateTime(new Date()),
    };
  }

  /* ------------------------------------------------------------------ consulta */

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
    const order = await findScopedWorkOrder(this.prisma, actor, workOrderId, { number: true });
    const row = await this.prisma.workOrderReport.findFirst({
      where: { id: reportId, workOrderId, organizationId: actor.organizationId, status: "READY" },
      select: { fileKey: true, version: true },
    });
    if (!row?.fileKey) throw new AppError(404, "REPORT_NOT_FOUND", "PDF não encontrado.");
    assertOwnedKey(row.fileKey, actor.organizationId);
    const data = await this.storage.get(row.fileKey);
    if (!data) throw new AppError(404, "REPORT_NOT_FOUND", "PDF não encontrado.");
    const code = formatWorkOrderNumber(order.number);
    return { data, filename: `Relatorio-${code}${row.version > 1 ? `-v${row.version}` : ""}.pdf` };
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

  /**
   * Envia o PDF atual por e-mail (anexo + link de verificação). Registra no histórico quem
   * enviou, quando e para onde, e avisa a equipe no sino (notifyWorkOrderSent).
   */
  async send(
    actor: Actor,
    workOrderId: string,
    input: { to: string; message: string | null; copyToMe: boolean },
  ) {
    const orgId = actor.organizationId;
    const order = await findScopedWorkOrder(this.prisma, actor, workOrderId, {
      number: true,
      status: true,
      organization: { select: { name: true, email: true } },
      customer: { select: { name: true } },
    });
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
      select: { fileKey: true, verifyCode: true, status: true, supersededAt: true },
    });
    if (!report?.fileKey || report.status !== "READY" || report.supersededAt) {
      throw new AppError(409, "REPORT_NOT_READY", "O PDF ainda não está pronto. Gere de novo.");
    }

    const since = new Date(Date.now() - DAY_MS);
    const [perOrder, perOrg] = await Promise.all([
      this.prisma.workOrderEvent.count({
        where: {
          workOrderId,
          organizationId: orgId,
          type: "REPORT_SENT",
          createdAt: { gte: since },
        },
      }),
      this.prisma.workOrderEvent.count({
        where: { organizationId: orgId, type: "REPORT_SENT", createdAt: { gte: since } },
      }),
    ]);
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

    assertOwnedKey(report.fileKey, orgId);
    const pdf = await this.storage.get(report.fileKey);
    if (!pdf)
      throw new AppError(409, "REPORT_NOT_READY", "O PDF não foi encontrado. Gere de novo.");
    const me = input.copyToMe
      ? await this.prisma.user.findFirst({
          where: { id: actor.userId, organizationId: orgId },
          select: { email: true },
        })
      : null;

    const code = formatWorkOrderNumber(order.number);
    const company = order.organization.name;
    const link = verifyUrl(this.appUrl, report.verifyCode);
    // Texto livre vem marcado como da empresa, para o cliente não confundir com o sistema.
    // Observação: contagem e registro do envio não são atômicos; dois envios simultâneos
    // podem passar 1 além do limite — aceitável (há também o limite por minuto na rota).
    const intro = input.message
      ? `Mensagem de ${company}:
${input.message}`
      : `Olá! Segue o relatório do atendimento ${code}.`;
    const text = `${intro}\n\nO relatório está em anexo (PDF). Para conferir a autenticidade: ${link}\n\n${company}`;
    const html = `<p>${escapeHtml(intro).replace(/\n/g, "<br>")}</p><p>O relatório está em anexo (PDF). Para conferir a autenticidade, acesse <a href="${escapeHtml(link)}">${escapeHtml(link)}</a>.</p><p>${escapeHtml(company)}</p>`;
    try {
      await this.mailer.send({
        to: input.to,
        ...(me?.email && me.email !== input.to ? { cc: [me.email] } : {}),
        // Resposta do cliente vai para a empresa, não para o remetente do sistema.
        ...(order.organization.email ? { replyTo: order.organization.email } : {}),
        subject: `Relatório de atendimento ${code} — ${company}`,
        text,
        html,
        attachments: [
          { filename: `Relatorio-${code}.pdf`, content: pdf, contentType: "application/pdf" },
        ],
      });
    } catch (err) {
      this.log.error({ err, workOrderId }, "Falha ao enviar o PDF da OS por e-mail");
      throw new AppError(
        502,
        "MAIL_FAILED",
        "Não foi possível enviar o e-mail agora. Tente de novo.",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await recordWorkOrderEvent(
        tx,
        actor,
        workOrderId,
        "REPORT_SENT",
        "EMAIL",
        input.to,
        me?.email ? `cópia para ${me.email}` : null,
      );
      await notifyWorkOrderSent(tx, { organizationId: orgId, workOrderId });
    });
    return { sent: true, to: input.to, copyTo: me?.email ?? null };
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
      company: row.organization.name,
      workOrder: formatWorkOrderNumber(row.workOrder.number),
      version: row.version,
      issuedAt: row.createdAt,
      supersededAt: row.supersededAt,
      sha256: row.sha256,
      pageCount: row.pageCount,
    };
  }

  /* ------------------------------------------------------------------ exemplo */

  /** PDF de exemplo com a logo/cor/dados da empresa (botão "Ver exemplo"). */
  async sample(organizationId: string, template: ReportTemplate, brandColor?: string) {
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
    });
    return (await renderReportPdf(data)).pdf;
  }
}
