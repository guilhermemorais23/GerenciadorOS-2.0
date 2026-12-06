import { z } from "zod";
import { CUSTOMER_TYPES } from "../../shared/constants.js";
import { isValidCnpj, isValidCpf, onlyDigits } from "../../shared/documents.js";
import {
  optionalEmail,
  optionalText,
  registryListQuerySchema,
  requiredName,
  requiredPhone,
} from "../../shared/registry.js";

/** Lista: além da busca e de Ativos/Arquivados, filtra por Empresa ou Pessoa. */
export const listCustomersQuerySchema = registryListQuerySchema.extend({
  type: z.enum(CUSTOMER_TYPES).optional(),
});
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;

/** Documento opcional: aceita com máscara, guarda só os dígitos; vazio = null. */
const optionalDocument = z
  .union([z.string().max(30), z.null()])
  .transform((v) => (v === null ? null : onlyDigits(v) || null))
  .optional();

const customerFields = {
  type: z.enum(CUSTOMER_TYPES, { error: "Escolha Empresa ou Pessoa." }),
  name: requiredName,
  phone: requiredPhone,
  document: optionalDocument,
  email: optionalEmail,
  city: optionalText(80),
  address: optionalText(300),
  notes: optionalText(1000),
};

/**
 * Confere o documento contra o tipo: Empresa exige CNPJ válido, Pessoa exige CPF válido.
 * Só roda quando há tipo e documento no mesmo corpo (na edição o service completa com o
 * valor atual antes de validar — ver CustomersService.update).
 */
export function documentIssue(type: string, document: string | null | undefined) {
  if (!document) return null;
  if (type === "COMPANY" && !isValidCnpj(document)) return "CNPJ inválido. Confira os números.";
  if (type === "PERSON" && !isValidCpf(document)) return "CPF inválido. Confira os números.";
  return null;
}

export const createCustomerSchema = z.object(customerFields).superRefine((value, ctx) => {
  const issue = documentIssue(value.type, value.document);
  if (issue) ctx.addIssue({ code: "custom", path: ["document"], message: issue });
});
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

export const updateCustomerSchema = z
  .object({
    type: customerFields.type.optional(),
    name: requiredName.optional(),
    phone: requiredPhone.optional(),
    document: optionalDocument,
    email: optionalEmail,
    city: optionalText(80),
    address: optionalText(300),
    notes: optionalText(1000),
  })
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
