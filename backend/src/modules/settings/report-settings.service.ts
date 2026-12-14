import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { onlyDigits } from "../../shared/documents.js";
import { optionalText } from "../../shared/registry.js";
import {
  optionsFromColumns,
  REPORT_OPTION_COLUMNS,
  REPORT_OPTIONS,
  REPORT_TEMPLATES,
  reportOptionSelect,
  type ReportOption,
  type ReportOptions,
} from "../reports/report-data.js";
import { assertOwnedKey, buildFileKey, type FileStorage } from "../storage/file-storage.js";
import { processLogo } from "../storage/images.js";

/** Cor no formato #rrggbb (o PDF calcula os tons claros a partir dela). */
export const hexColor = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, "Use uma cor no formato #1264ed.");

/**
 * Nome do interruptor na API: "prices" -> "showPrices". O mesmo nome vale no GET, no PATCH
 * e na consulta do "Ver exemplo".
 */
export function optionField(option: ReportOption) {
  return `show${option[0]!.toUpperCase()}${option.slice(1)}` as `show${Capitalize<ReportOption>}`;
}
type OptionFields = { [K in ReportOption as `show${Capitalize<K>}`]: boolean };

/** Interruptores na API (flat): { showPrices: true, showPayment: false, ... }. */
export function optionsToApi(options: ReportOptions): OptionFields {
  return Object.fromEntries(
    REPORT_OPTIONS.map((option) => [optionField(option), options[option]]),
  ) as OptionFields;
}

/** Um campo de schema por interruptor (showPrices, showPayment...). */
function perOption<T extends z.ZodType>(make: () => T) {
  return Object.fromEntries(REPORT_OPTIONS.map((option) => [optionField(option), make()])) as {
    [K in keyof OptionFields]: T;
  };
}

/** Interruptores opcionais (todos booleanos) para o PATCH. */
const optionsSchema = perOption(() => z.boolean({ error: "Use verdadeiro ou falso." }).optional());

/**
 * Interruptores na consulta do "Ver exemplo" ("true"/"false" ou "1"/"0"). Os que não vierem
 * usam o que está salvo na empresa.
 */
export const sampleOptionsQuerySchema = z.object(
  perOption(() =>
    z
      .enum(["true", "false", "1", "0"], { error: "Use true ou false." })
      .transform((v) => v === "true" || v === "1")
      .optional(),
  ),
);

/** Interruptores da API (showPrices...) -> opções do PDF (prices...), só os que vieram. */
export function optionsFromApi(input: Partial<OptionFields>): Partial<ReportOptions> {
  const out: Partial<ReportOptions> = {};
  for (const option of REPORT_OPTIONS) {
    const value = input[optionField(option)];
    if (value !== undefined) out[option] = value;
  }
  return out;
}

/**
 * Dados da empresa que saem no cabeçalho do PDF. Compartilhados com Configurações › Empresa
 * (company-settings): null/"" apaga o campo, CNPJ/CPF e telefone guardam só dígitos.
 */
export const companyContactFields = {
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
};

/** Configurações › Relatório PDF (e os dados da empresa que saem no cabeçalho). */
export const updateReportSettingsSchema = z
  .object({
    template: z.enum(REPORT_TEMPLATES, { error: "Modelo inválido." }).optional(),
    brandColor: hexColor.optional(),
    ...companyContactFields,
    warrantyTerms: optionalText(300),
    // O que sai no PDF (sim/não). Valem para os PRÓXIMOS PDFs gerados.
    ...optionsSchema,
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
  ...reportOptionSelect,
} as const;

/** Lê e grava as configurações do PDF da empresa da sessão. */
export class ReportSettingsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: FileStorage,
  ) {}

  private toApi(row: Prisma.OrganizationGetPayload<{ select: typeof fields }>) {
    return {
      name: row.name,
      document: row.document,
      phone: row.phone,
      email: row.email,
      address: row.address,
      brandColor: row.brandColor,
      warrantyTerms: row.warrantyTerms,
      template: row.reportTemplate,
      hasLogo: row.logoKey !== null,
      templates: REPORT_TEMPLATES,
      ...optionsToApi(optionsFromColumns(row)),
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
    const { template, brandColor, document, phone, email, address, warrantyTerms } = input;
    // Interruptores: showPrices -> coluna reportShowPrices (só os que vieram).
    const options = optionsFromApi(input);
    const optionColumns = Object.fromEntries(
      (Object.entries(options) as [ReportOption, boolean][]).map(([option, value]) => [
        REPORT_OPTION_COLUMNS[option],
        value,
      ]),
    );
    const row = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        brandColor,
        document,
        phone,
        email,
        address,
        warrantyTerms,
        ...optionColumns,
        ...(template ? { reportTemplate: template } : {}),
      },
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
