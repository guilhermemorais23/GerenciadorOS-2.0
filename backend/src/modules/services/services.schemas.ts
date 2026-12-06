import { z } from "zod";
import { optionalText, registryListQuerySchema, requiredName } from "../../shared/registry.js";

/** Lista: busca, Ativos/Arquivados e filtro por categoria (valor exato). */
export const listServicesQuerySchema = registryListQuerySchema.extend({
  category: z.string().trim().min(1).max(60).optional(),
});
export type ListServicesQuery = z.infer<typeof listServicesQuerySchema>;

/** Preço máximo aceito: R$ 1.000.000,00 (em centavos) — evita números absurdos por engano. */
export const MAX_PRICE_CENTS = 100_000_000;
/** Duração máxima: 7 dias, em minutos. */
export const MAX_ESTIMATED_MINUTES = 7 * 24 * 60;

const serviceFields = {
  name: requiredName,
  category: z
    .string({ error: "Escolha a categoria." })
    .trim()
    .min(2, "Escolha a categoria.")
    .max(60, "Use no máximo 60 caracteres."),
  description: optionalText(500),
  // Minutos inteiros; null = "não informada".
  estimatedMinutes: z
    .number()
    .int("Duração em minutos inteiros.")
    .min(1, "Duração deve ser de pelo menos 1 minuto.")
    .max(MAX_ESTIMATED_MINUTES, "Duração máxima: 7 dias.")
    .nullable()
    .optional(),
  // Dinheiro SEMPRE em centavos inteiros (R$ 10,90 = 1090). É só sugestão: na OS dá para mudar.
  basePriceCents: z
    .number({ error: "Informe o preço em centavos." })
    .int("Preço em centavos inteiros.")
    .min(0, "Preço não pode ser negativo.")
    .max(MAX_PRICE_CENTS, "Preço máximo: R$ 1.000.000,00."),
};

export const createServiceSchema = z.object(serviceFields);
export type CreateServiceInput = z.infer<typeof createServiceSchema>;

export const updateServiceSchema = z
  .object({
    ...serviceFields,
    name: serviceFields.name.optional(),
    category: serviceFields.category.optional(),
    basePriceCents: serviceFields.basePriceCents.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;
