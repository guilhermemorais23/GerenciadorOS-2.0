import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { assertOwnedKey, buildFileKey, type FileStorage } from "../storage/file-storage.js";
import { processPhoto, processSignature } from "../storage/images.js";
import {
  findScopedWorkOrder,
  recordWorkOrderEvent,
  type Actor,
} from "../work-orders/work-order-access.js";
import { isFinalStatus } from "../work-orders/work-order-rules.js";

/** Fotos por fase (decisão: até 4 de ANTES e 4 de DEPOIS por OS). */
export const MAX_PHOTOS_PER_PHASE = 4;
export const PHOTO_PHASES = ["BEFORE", "AFTER"] as const;
export type PhotoPhase = (typeof PHOTO_PHASES)[number];
export const SIGNATURE_ROLES = ["CUSTOMER", "TECHNICIAN"] as const;
export type SignatureRole = (typeof SIGNATURE_ROLES)[number];

const photoFields = {
  id: true,
  phase: true,
  caption: true,
  width: true,
  height: true,
  uploadedByName: true,
  createdAt: true,
} as const;

const signatureFields = {
  id: true,
  role: true,
  signerName: true,
  signedAt: true,
  collectedByName: true,
} as const;

/**
 * Fotos de antes/depois e assinaturas da OS.
 * - Mesmo escopo da OS: técnico só nas OS dele; outra empresa = 404.
 * - Só enquanto a OS está em andamento (não concluída/cancelada): o PDF é uma "foto" do
 *   momento da conclusão; para mudar, a gestão reabre a OS.
 * - Arquivo gravado ANTES da linha no banco; se o banco falhar, o arquivo é apagado.
 */
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: FileStorage,
  ) {}

  /** OS no escopo e ainda editável (ou erro claro). */
  private async editableOrder(actor: Actor, workOrderId: string) {
    const order = await findScopedWorkOrder(this.prisma, actor, workOrderId, {
      id: true,
      status: true,
      technician: { select: { name: true } },
      customer: { select: { name: true } },
    });
    if (isFinalStatus(order.status)) {
      throw new AppError(
        409,
        "WORK_ORDER_LOCKED",
        "OS concluída ou cancelada não recebe fotos nem assinatura. Peça à gestão para reabrir.",
      );
    }
    return order;
  }

  /* ------------------------------------------------------------------ fotos */

  async listPhotos(actor: Actor, workOrderId: string) {
    await findScopedWorkOrder(this.prisma, actor, workOrderId, { id: true });
    const rows = await this.prisma.workOrderPhoto.findMany({
      where: { workOrderId, organizationId: actor.organizationId },
      select: photoFields,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return { data: rows, maxPerPhase: MAX_PHOTOS_PER_PHASE };
  }

  async addPhoto(
    actor: Actor,
    workOrderId: string,
    input: { phase: PhotoPhase; caption: string | null; data: Buffer },
  ) {
    await this.editableOrder(actor, workOrderId);
    const where = { workOrderId, organizationId: actor.organizationId, phase: input.phase };
    const tooMany = () =>
      new AppError(
        409,
        "PHOTO_LIMIT",
        `Limite de ${MAX_PHOTOS_PER_PHASE} fotos de ${input.phase === "BEFORE" ? "antes" : "depois"} por OS. Apague uma para trocar.`,
      );
    if ((await this.prisma.workOrderPhoto.count({ where })) >= MAX_PHOTOS_PER_PHASE) {
      throw tooMany();
    }
    const image = await processPhoto(input.data);
    const key = buildFileKey(actor.organizationId, "photos", "jpg");
    await this.storage.put(key, image.data);
    try {
      const photo = await this.prisma.workOrderPhoto.create({
        data: {
          organizationId: actor.organizationId,
          workOrderId,
          phase: input.phase,
          caption: input.caption,
          fileKey: key,
          width: image.width,
          height: image.height,
          sizeBytes: image.data.length,
          uploadedById: actor.userId,
          uploadedByName: actor.userName,
        },
        select: photoFields,
      });
      // Dois envios ao mesmo tempo podem passar do limite: confere de novo e desfaz.
      if ((await this.prisma.workOrderPhoto.count({ where })) > MAX_PHOTOS_PER_PHASE) {
        await this.prisma.workOrderPhoto.delete({ where: { id: photo.id } });
        await this.storage.delete(key);
        throw tooMany();
      }
      return photo;
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  async photoFile(actor: Actor, workOrderId: string, photoId: string) {
    await findScopedWorkOrder(this.prisma, actor, workOrderId, { id: true });
    const photo = await this.prisma.workOrderPhoto.findFirst({
      where: { id: photoId, workOrderId, organizationId: actor.organizationId },
      select: { fileKey: true },
    });
    if (!photo) throw notFound("Foto não encontrada.");
    return this.read(photo.fileKey, actor.organizationId);
  }

  async deletePhoto(actor: Actor, workOrderId: string, photoId: string) {
    await this.editableOrder(actor, workOrderId);
    const photo = await this.prisma.workOrderPhoto.findFirst({
      where: { id: photoId, workOrderId, organizationId: actor.organizationId },
      select: { id: true, fileKey: true },
    });
    if (!photo) throw notFound("Foto não encontrada.");
    await this.prisma.workOrderPhoto.delete({ where: { id: photo.id } });
    await this.storage.delete(photo.fileKey);
  }

  /* ------------------------------------------------------------------ assinaturas */

  async listSignatures(actor: Actor, workOrderId: string) {
    await findScopedWorkOrder(this.prisma, actor, workOrderId, { id: true });
    const rows = await this.prisma.workOrderSignature.findMany({
      where: { workOrderId, organizationId: actor.organizationId },
      select: signatureFields,
      orderBy: { role: "asc" },
    });
    return { data: rows };
  }

  /** Grava (ou troca) a assinatura do cliente ou do técnico. */
  async sign(
    actor: Actor,
    workOrderId: string,
    role: SignatureRole,
    input: { signerName: string; image: string },
  ) {
    await this.editableOrder(actor, workOrderId);
    const image = await processSignature(input.image);
    const key = buildFileKey(actor.organizationId, "signatures", "png");
    await this.storage.put(key, image.data);
    let previousKey: string | null = null;
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        const previous = await tx.workOrderSignature.findFirst({
          where: { workOrderId, organizationId: actor.organizationId, role },
          select: { id: true, fileKey: true },
        });
        if (previous) {
          previousKey = previous.fileKey;
          await tx.workOrderSignature.delete({ where: { id: previous.id } });
        }
        const row = await tx.workOrderSignature.create({
          data: {
            organizationId: actor.organizationId,
            workOrderId,
            role,
            signerName: input.signerName,
            fileKey: key,
            collectedById: actor.userId,
            collectedByName: actor.userName,
          },
          select: signatureFields,
        });
        await recordWorkOrderEvent(
          tx,
          actor,
          workOrderId,
          "SIGNED",
          null,
          role === "CUSTOMER" ? "Cliente" : "Técnico",
          input.signerName,
        );
        return row;
      });
      if (previousKey) await this.storage.delete(previousKey).catch(() => undefined);
      return saved;
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  async signatureFile(actor: Actor, workOrderId: string, role: SignatureRole) {
    await findScopedWorkOrder(this.prisma, actor, workOrderId, { id: true });
    const row = await this.prisma.workOrderSignature.findFirst({
      where: { workOrderId, organizationId: actor.organizationId, role },
      select: { fileKey: true },
    });
    if (!row) throw notFound("Assinatura não encontrada.");
    return this.read(row.fileKey, actor.organizationId);
  }

  async deleteSignature(actor: Actor, workOrderId: string, role: SignatureRole) {
    await this.editableOrder(actor, workOrderId);
    const row = await this.prisma.workOrderSignature.findFirst({
      where: { workOrderId, organizationId: actor.organizationId, role },
      select: { id: true, fileKey: true },
    });
    if (!row) throw notFound("Assinatura não encontrada.");
    await this.prisma.workOrderSignature.delete({ where: { id: row.id } });
    await this.storage.delete(row.fileKey);
  }

  /** Lê o arquivo conferindo de novo que a chave é desta empresa. */
  private async read(key: string, organizationId: string) {
    assertOwnedKey(key, organizationId);
    const data = await this.storage.get(key);
    if (!data) throw notFound("Arquivo não encontrado.");
    return data;
  }
}

function notFound(message: string) {
  return new AppError(404, "FILE_NOT_FOUND", message);
}
