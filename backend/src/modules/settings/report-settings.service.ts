import { z } from "zod";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { onlyDigits } from "../../shared/documents.js";
import { optionalText } from "../../shared/registry.js";
import { REPORT_TEMPLATES } from "../reports/report-data.js";
import { assertOwnedKey, buildFileKey, type FileStorage } from "../storage/file-storage.js";
import { processLogo } from "../storage/images.js";

/** Cor no formato #rrggbb (o PDF calcula os tons claros a partir dela). */
export const hexColor = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, "Use uma cor no formato #1264ed.");

/** Configurações › Relatório PDF (e os dados da empresa que saem no cabeçalho). */
export const updateReportSettingsSchema = z
  .object({
    template: z.enum(REPORT_TEMPLATES, { error: "Modelo inválido." }).optional(),
    brandColor: hexColor.optional(),
    document: z
      .union([z.string().max(40), z.null()])
      .transform((v) => (v ? onlyDigits(v) || null : null))
      .refine((v) => v === null || v.length === 11 || v.length === 14, "CNPJ ou CPF inválido.")
      .optional(),
    phone: z
      .union([z.string().max(40), z.null()])
      .transform((v) => (v ? onlyDigits(v) || null : null))
      .refine((v) => v === null || (v.length >= 10 && v.length <= 11), "Telefone inválido.")
      .optional(),
    email: z
      .union([z.email("E-mail inválido.").max(160), z.literal(""), z.null()])
      .transform((v) => (v ? v.trim().toLowerCase() : null))
      .optional(),
    address: optionalText(200),
    warrantyTerms: optionalText(300),
  })
  .refine((v) => Object.keys(v).length > 0, "Nada para alterar.");
export type UpdateReportSettingsInput = z.infer<typeof updateReportSettingsSchema>;

const fields = {
  name: true,
  document: true,
  phone: true,
  email: true,
  address: true,
  reportTemplate: true,
  brandColor: true,
  logoKey: true,
  warrantyTerms: true,
} as const;

/** Lê e grava as configurações do PDF da empresa da sessão. */
export class ReportSettingsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: FileStorage,
  ) {}

  private toApi(row: {
    name: string;
    document: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    reportTemplate: string;
    brandColor: string;
    logoKey: string | null;
    warrantyTerms: string | null;
  }) {
    const { logoKey, reportTemplate, ...rest } = row;
    return {
      ...rest,
      template: reportTemplate,
      hasLogo: logoKey !== null,
      templates: REPORT_TEMPLATES,
    };
  }

  async get(organizationId: string) {
    const row = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: fields,
    });
    return this.toApi(row);
  }

  async update(organizationId: string, input: UpdateReportSettingsInput) {
    const { template, ...rest } = input;
    const row = await this.prisma.organization.update({
      where: { id: organizationId },
      data: { ...rest, ...(template ? { reportTemplate: template } : {}) },
      select: fields,
    });
    return this.toApi(row);
  }

  /** Troca a logo: grava a nova, aponta a empresa para ela e apaga a antiga. */
  async setLogo(organizationId: string, data: Buffer) {
    const image = await processLogo(data);
    const key = buildFileKey(organizationId, "logos", "png");
    await this.storage.put(key, image.data);
    let previous: string | null = null;
    try {
      const current = await this.prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { logoKey: true },
      });
      previous = current.logoKey;
      await this.prisma.organization.update({
        where: { id: organizationId },
        data: { logoKey: key },
      });
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
    // PDFs já gerados guardam a logo dentro do próprio arquivo; apagar a antiga é seguro.
    if (previous) await this.storage.delete(previous).catch(() => undefined);
    return this.get(organizationId);
  }

  async removeLogo(organizationId: string) {
    const current = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { logoKey: true },
    });
    if (current.logoKey) {
      await this.prisma.organization.update({
        where: { id: organizationId },
        data: { logoKey: null },
      });
      await this.storage.delete(current.logoKey).catch(() => undefined);
    }
    return this.get(organizationId);
  }

  async logo(organizationId: string) {
    const current = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { logoKey: true },
    });
    if (!current.logoKey) throw new AppError(404, "FILE_NOT_FOUND", "Empresa sem logo.");
    assertOwnedKey(current.logoKey, organizationId);
    const data = await this.storage.get(current.logoKey);
    if (!data) throw new AppError(404, "FILE_NOT_FOUND", "Empresa sem logo.");
    return data;
  }
}
