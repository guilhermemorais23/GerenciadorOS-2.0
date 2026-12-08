import { z } from "zod";
import { dayKeySchema } from "../../shared/day.js";
import { optionalText, registryListQuerySchema } from "../../shared/registry.js";
import { EQUIPMENT_LIMITS, EQUIPMENT_STATUSES } from "./equipment-rules.js";

const refId = z.string().min(1).max(64);

/** Lista: busca + Ativos/Arquivados + filtros de cliente e situação. */
export const listEquipmentQuerySchema = registryListQuerySchema.extend({
  customerId: refId.optional(),
  // "situation" (e não "status", que já é Ativos/Arquivados nos cadastros).
  situation: z.enum(EQUIPMENT_STATUSES).optional(),
});
export type ListEquipmentQuery = z.infer<typeof listEquipmentQuerySchema>;

/** Data opcional sem hora ("AAAA-MM-DD"); vazio ou null = sem data. */
const optionalDay = z
  .union([z.literal(""), dayKeySchema, z.null()])
  .transform((v) => (v ? v : null))
  .optional();

const name = z
  .string({ error: "Informe o nome ou tipo do equipamento." })
  .trim()
  .min(2, "Use pelo menos 2 letras.")
  .max(EQUIPMENT_LIMITS.name, `Use no máximo ${EQUIPMENT_LIMITS.name} caracteres.`);

const fields = {
  customerId: refId,
  name,
  brand: optionalText(EQUIPMENT_LIMITS.brand),
  model: optionalText(EQUIPMENT_LIMITS.model),
  serialNumber: optionalText(EQUIPMENT_LIMITS.serialNumber),
  location: optionalText(EQUIPMENT_LIMITS.location),
  installedOn: optionalDay,
  warrantyUntil: optionalDay,
  status: z.enum(EQUIPMENT_STATUSES, { error: "Situação inválida." }),
  notes: optionalText(EQUIPMENT_LIMITS.notes),
};

/** Garantia não pode terminar antes da instalação. */
function checkDates(
  value: { installedOn?: string | null; warrantyUntil?: string | null },
  ctx: z.RefinementCtx,
) {
  if (value.installedOn && value.warrantyUntil && value.warrantyUntil < value.installedOn) {
    ctx.addIssue({
      code: "custom",
      path: ["warrantyUntil"],
      message: "A garantia não pode terminar antes da instalação.",
    });
  }
}

export const createEquipmentSchema = z
  .object({ ...fields, status: fields.status.default("OPERATIONAL") })
  .superRefine(checkDates);
export type CreateEquipmentInput = z.infer<typeof createEquipmentSchema>;

export const updateEquipmentSchema = z
  .object({
    customerId: refId.optional(),
    name: name.optional(),
    brand: fields.brand,
    model: fields.model,
    serialNumber: fields.serialNumber,
    location: fields.location,
    installedOn: fields.installedOn,
    warrantyUntil: fields.warrantyUntil,
    status: fields.status.optional(),
    notes: fields.notes,
  })
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateEquipmentInput = z.infer<typeof updateEquipmentSchema>;
