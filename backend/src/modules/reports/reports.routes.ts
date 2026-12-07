import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { PrismaClient } from "../../database.js";
import { requireOrganizationAuth, requirePermission } from "../../plugins/auth.js";
import { idParamsSchema } from "../../shared/registry.js";
import { AppError } from "../../errors/app-error.js";
import { parse } from "../../shared/validation.js";
import {
  AttachmentsService,
  PHOTO_PHASES,
  SIGNATURE_ROLES,
} from "../attachments/attachments.service.js";
import {
  ReportSettingsService,
  hexColor,
  optionsFromApi,
  sampleOptionsQuerySchema,
  updateReportSettingsSchema,
} from "../settings/report-settings.service.js";
import type { FileStorage } from "../storage/file-storage.js";
import { IMAGE_LIMITS } from "../storage/images.js";
import { actorOf } from "../work-orders/work-order-access.js";
import { DELIVERY_REQUEST_CHANNELS } from "./delivery-rules.js";
import { REPORT_TEMPLATES } from "./report-data.js";
import type { ReportsService } from "./reports.service.js";
import { SEND_LIMITS } from "./reports.service.js";

export type ReportsRoutesOptions = {
  prisma: PrismaClient;
  storage: FileStorage;
  reports: ReportsService;
};

/** Tipos aceitos no envio de imagem "cru" (o tipo REAL é conferido pelos bytes). */
const RAW_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/octet-stream"];

/**
 * Aceita o corpo da requisição como bytes (upload de foto/logo). O parser NÃO aumenta o
 * limite: vale o limite geral do servidor (1 MB). Só as rotas de upload declaram um
 * bodyLimit maior. Junto com a checagem de login no onRequest (antes de ler o corpo),
 * ninguém sem permissão consegue mandar 8 MB para qualquer rota destes plugins.
 */
function acceptRawImages(app: FastifyInstance) {
  app.addContentTypeParser(RAW_IMAGE_TYPES, { parseAs: "buffer" }, (_request, body, done) =>
    done(null, body),
  );
}

/** Lê a legenda da foto do cabeçalho x-photo-caption (codificada com encodeURIComponent). */
function captionFromHeader(value: string | string[] | undefined) {
  if (typeof value !== "string" || value === "") return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", "Legenda inválida.");
  }
}

/** Responde um arquivo sem cache compartilhado (é dado de empresa). */
function sendFile(
  reply: FastifyReply,
  data: Buffer,
  contentType: string,
  disposition?: { filename: string; download: boolean },
) {
  reply
    .header("Content-Type", contentType)
    .header("Cache-Control", "private, no-store")
    .header("X-Content-Type-Options", "nosniff");
  if (disposition) {
    reply.header(
      "Content-Disposition",
      `${disposition.download ? "attachment" : "inline"}; filename="${disposition.filename}"`,
    );
  }
  return reply.send(data);
}

const photoParams = z.object({ id: z.string().min(1).max(64), photoId: z.string().min(1).max(64) });
const reportParams = z.object({
  id: z.string().min(1).max(64),
  reportId: z.string().min(1).max(64),
});
const signatureParams = z.object({
  id: z.string().min(1).max(64),
  role: z.enum(SIGNATURE_ROLES, { error: "Assinatura inválida." }),
});
const photoQuery = z.object({
  phase: z.enum(PHOTO_PHASES, { error: "Informe se a foto é de antes ou depois." }),
});
// A legenda vem num cabeçalho (não na URL), para não ficar gravada em logs de acesso.
const photoCaption = z.object({
  caption: z
    .string()
    .trim()
    .max(120, "Legenda de no máximo 120 caracteres.")
    .optional()
    .transform((v) => v || null),
});
const signatureBody = z.object({
  signerName: z
    .string({ error: "Informe o nome de quem assinou." })
    .trim()
    .min(2, "Informe o nome de quem assinou.")
    .max(120, "Use no máximo 120 caracteres."),
  image: z.string({ error: "Assinatura vazia." }).max(IMAGE_LIMITS.maxSignatureDataUrlChars),
});
const sendBody = z.object({
  to: z
    .email("Informe um e-mail válido.")
    .max(160)
    .transform((v) => v.trim().toLowerCase()),
  message: z
    .union([z.string().max(SEND_LIMITS.messageMax * 2), z.null()])
    .optional()
    .transform((v) => v?.trim() || null)
    .pipe(
      z
        .string()
        .max(SEND_LIMITS.messageMax, `Mensagem de no máximo ${SEND_LIMITS.messageMax} caracteres.`)
        .nullable(),
    ),
  copyToMe: z.boolean().default(false),
  // EMAIL (padrão), WHATSAPP ou BOTH. WhatsApp ainda não existe: o service responde 422.
  channel: z.enum(DELIVERY_REQUEST_CHANNELS, { error: "Canal inválido." }).default("EMAIL"),
  // Reenvio de propósito (cria outro envio mesmo se o anterior já saiu).
  resend: z.boolean().default(false),
});
const deliveryParams = z.object({
  id: z.string().min(1).max(64),
  deliveryId: z.string().min(1).max(64),
});
const downloadQuery = z.object({ download: z.enum(["1"]).optional() });

/**
 * Prefixo: /api/v1/work-orders — fotos, assinaturas e PDF da OS.
 * Ler exige work-orders:read; mexer exige work-orders:write. O escopo (empresa e, para o
 * técnico, só as OS dele) é conferido no service em TODA chamada.
 */
export async function workOrderMediaRoutes(app: FastifyInstance, opts: ReportsRoutesOptions) {
  acceptRawImages(app);
  const attachments = new AttachmentsService(opts.prisma, opts.storage);
  const canRead = { onRequest: requirePermission("work-orders:read") };
  const canWrite = { onRequest: requirePermission("work-orders:write") };

  // ---------- fotos
  app.get("/:id/photos", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return attachments.listPhotos(actorOf(request), id);
  });

  app.post(
    "/:id/photos",
    { ...canWrite, bodyLimit: IMAGE_LIMITS.maxUploadBytes + 1024 },
    async (request, reply) => {
      const { id } = parse(idParamsSchema, request.params);
      const { phase } = parse(photoQuery, request.query);
      const { caption } = parse(photoCaption, {
        caption: captionFromHeader(request.headers["x-photo-caption"]),
      });
      const data = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      const photo = await attachments.addPhoto(actorOf(request), id, { phase, caption, data });
      return reply.status(201).send(photo);
    },
  );

  app.get("/:id/photos/:photoId/file", canRead, async (request, reply) => {
    const { id, photoId } = parse(photoParams, request.params);
    return sendFile(
      reply,
      await attachments.photoFile(actorOf(request), id, photoId),
      "image/jpeg",
    );
  });

  app.delete("/:id/photos/:photoId", canWrite, async (request, reply) => {
    const { id, photoId } = parse(photoParams, request.params);
    await attachments.deletePhoto(actorOf(request), id, photoId);
    return reply.status(204).send();
  });

  // ---------- assinaturas (cliente e técnico)
  app.get("/:id/signatures", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return attachments.listSignatures(actorOf(request), id);
  });

  app.put(
    "/:id/signatures/:role",
    { ...canWrite, bodyLimit: IMAGE_LIMITS.maxSignatureDataUrlChars + 4096 },
    async (request) => {
      const { id, role } = parse(signatureParams, request.params);
      return attachments.sign(actorOf(request), id, role, parse(signatureBody, request.body));
    },
  );

  app.get("/:id/signatures/:role/file", canRead, async (request, reply) => {
    const { id, role } = parse(signatureParams, request.params);
    return sendFile(
      reply,
      await attachments.signatureFile(actorOf(request), id, role),
      "image/png",
    );
  });

  app.delete("/:id/signatures/:role", canWrite, async (request, reply) => {
    const { id, role } = parse(signatureParams, request.params);
    await attachments.deleteSignature(actorOf(request), id, role);
    return reply.status(204).send();
  });

  // ---------- PDF
  app.get("/:id/reports", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return opts.reports.list(actorOf(request), id);
  });

  app.get("/:id/reports/:reportId/pdf", canRead, async (request, reply) => {
    const { id, reportId } = parse(reportParams, request.params);
    const { download } = parse(downloadQuery, request.query);
    const file = await opts.reports.file(actorOf(request), id, reportId);
    return sendFile(reply, file.data, "application/pdf", {
      filename: file.filename,
      download: download === "1",
    });
  });

  // "Gerar de novo" (quando a geração automática falhou).
  app.post("/:id/reports", canWrite, async (request, reply) => {
    const { id } = parse(idParamsSchema, request.params);
    return reply.status(201).send(await opts.reports.regenerate(actorOf(request), id));
  });

  // Pedido de envio ao cliente: só a GESTÃO (papel conferido no service). Responde 202:
  // o envio vai para a fila e a tela acompanha pelo GET do envio. Limite por minuto além
  // dos limites diários do service.
  app.post(
    "/:id/reports/send",
    { ...canWrite, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const { id } = parse(idParamsSchema, request.params);
      const delivery = await opts.reports.send(actorOf(request), id, parse(sendBody, request.body));
      // Pedido repetido (clique duplo) devolve o envio que já existe, com 200.
      return reply.status(delivery.deduplicated ? 200 : 202).send(delivery);
    },
  );

  // Envios da OS (mais novo primeiro) e um envio específico (para acompanhar o status).
  app.get("/:id/reports/deliveries", canRead, async (request) => {
    const { id } = parse(idParamsSchema, request.params);
    return opts.reports.listDeliveries(actorOf(request), id);
  });

  app.get("/:id/reports/deliveries/:deliveryId", canRead, async (request) => {
    const { id, deliveryId } = parse(deliveryParams, request.params);
    return opts.reports.getDelivery(actorOf(request), id, deliveryId);
  });
}

/**
 * Prefixo: /api/v1/settings/report — Configurações › Relatório PDF.
 * Só quem tem settings:manage (dono e administrador).
 */
export async function reportSettingsRoutes(app: FastifyInstance, opts: ReportsRoutesOptions) {
  acceptRawImages(app);
  const settings = new ReportSettingsService(opts.prisma, opts.storage);
  const canManage = { onRequest: requirePermission("settings:manage") };
  const orgOf = (request: Parameters<typeof requireOrganizationAuth>[0]) =>
    requireOrganizationAuth(request).organizationId;

  app.get("/", canManage, async (request) => settings.get(orgOf(request)));

  app.patch("/", canManage, async (request) =>
    settings.update(orgOf(request), parse(updateReportSettingsSchema, request.body)),
  );

  app.put(
    "/logo",
    { ...canManage, bodyLimit: IMAGE_LIMITS.maxUploadBytes + 1024 },
    async (request) => {
      const data = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      return settings.setLogo(orgOf(request), data);
    },
  );

  app.delete("/logo", canManage, async (request) => settings.removeLogo(orgOf(request)));

  app.get("/logo", canManage, async (request, reply) =>
    sendFile(reply, await settings.logo(orgOf(request)), "image/png"),
  );

  // "Ver exemplo": PDF com dados fictícios no modelo/cor/interruptores escolhidos (antes de
  // salvar). Interruptor que não vier na consulta usa o que está salvo.
  app.get(
    "/sample",
    { ...canManage, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const query = parse(
        z
          .object({
            template: z.enum(REPORT_TEMPLATES).default("CLASSIC"),
            color: hexColor.optional(),
          })
          .extend(sampleOptionsQuerySchema.shape),
        request.query,
      );
      const pdf = await opts.reports.sample(
        orgOf(request),
        query.template,
        query.color,
        optionsFromApi(query),
      );
      return sendFile(reply, pdf, "application/pdf", {
        filename: `Exemplo-${query.template}.pdf`,
        download: false,
      });
    },
  );
}

/**
 * Prefixo: /api/v1/public — sem login. Só a verificação do QR do PDF, com limite por IP
 * (impede tentar milhões de códigos).
 */
export async function publicReportRoutes(app: FastifyInstance, opts: ReportsRoutesOptions) {
  app.get(
    "/reports/:code",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request) => {
      const { code } = parse(z.object({ code: z.string().min(1).max(32) }), request.params);
      return opts.reports.verify(code);
    },
  );
}
