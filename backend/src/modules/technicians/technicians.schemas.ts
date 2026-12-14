import { z } from "zod";
import {
  optionalEmail,
  optionalText,
  registryListQuerySchema,
  requiredName,
  requiredPhone,
} from "../../shared/registry.js";

/** Lista: busca, Ativos/Arquivados e filtro por especialidade (valor exato). */
export const listTechniciansQuerySchema = registryListQuerySchema.extend({
  specialty: z.string().trim().min(1).max(60).optional(),
});
export type ListTechniciansQuery = z.infer<typeof listTechniciansQuerySchema>;

// "Acesso ao sistema" (userId) fica para a fase de convite de funcionários: não é aceito aqui.
const technicianFields = {
  name: requiredName,
  phone: requiredPhone,
  email: optionalEmail,
  specialty: optionalText(60),
  city: optionalText(80),
  notes: optionalText(1000),
};

/** Convite de acesso: e-mail obrigatório (vira o login). */
export const inviteTechnicianSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("E-mail inválido.").max(254)),
});

export const createTechnicianSchema = z.object(technicianFields);
export type CreateTechnicianInput = z.infer<typeof createTechnicianSchema>;

export const updateTechnicianSchema = z
  .object({
    ...technicianFields,
    name: requiredName.optional(),
    phone: requiredPhone.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateTechnicianInput = z.infer<typeof updateTechnicianSchema>;
