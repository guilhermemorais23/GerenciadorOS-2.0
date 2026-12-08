import { z } from "zod";
import { onlyDigits } from "../../shared/documents.js";
import { paginationQuerySchema } from "../../shared/pagination.js";
import { optionalText } from "../../shared/registry.js";
import { paymentTermsSchema } from "../finance/receivable-rules.js";
import {
  TICKET_CHANNELS,
  TICKET_LIMITS,
  TICKET_STATUSES,
  TICKET_URGENCIES,
} from "./ticket-rules.js";

const refId = z.string().min(1).max(64);
const optionalRef = z.union([refId, z.null()]).optional();

export const listTicketsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(TICKET_STATUSES).optional(),
});
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;

const description = z
  .string({ error: "Descreva o problema." })
  .trim()
  .min(3, "Descreva o problema em pelo menos 3 letras.")
  .max(TICKET_LIMITS.description, `Use no máximo ${TICKET_LIMITS.description} caracteres.`);

/** Telefone avulso opcional: guarda só os dígitos (DDD + número = 10 ou 11). */
const optionalPhone = z
  .union([z.string().max(30), z.null()])
  .transform((v) => (v === null ? null : onlyDigits(v) || null))
  .refine(
    (d) => d === null || d.length === 10 || d.length === 11,
    "Telefone deve ter DDD + número.",
  )
  .optional();

const fields = {
  customerId: optionalRef,
  contactName: optionalText(TICKET_LIMITS.contactName),
  contactPhone: optionalPhone,
  address: optionalText(TICKET_LIMITS.address),
  description,
  urgency: z.enum(TICKET_URGENCIES, { error: "Urgência inválida." }),
  channel: z.enum(TICKET_CHANNELS, { error: "Canal inválido." }),
  equipmentId: optionalRef,
};

/** Cliente do cadastro OU nome avulso (com telefone opcional). */
export const createTicketSchema = z
  .object({
    ...fields,
    urgency: fields.urgency.default("NORMAL"),
    channel: fields.channel.default("PHONE"),
  })
  .superRefine((value, ctx) => {
    if (!value.customerId && !value.contactName) {
      ctx.addIssue({
        code: "custom",
        path: ["customerId"],
        message: "Escolha o cliente ou digite o nome de quem pediu.",
      });
    }
    if (value.equipmentId && !value.customerId) {
      ctx.addIssue({
        code: "custom",
        path: ["equipmentId"],
        message: "Equipamento só com cliente do cadastro.",
      });
    }
  });
export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const updateTicketSchema = z
  .object({
    customerId: fields.customerId,
    contactName: fields.contactName,
    contactPhone: fields.contactPhone,
    address: fields.address,
    description: description.optional(),
    urgency: fields.urgency.optional(),
    channel: fields.channel.optional(),
    equipmentId: fields.equipmentId,
  })
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;

/** Novo <-> Em análise (convertido e cancelado têm rotas próprias). */
export const ticketStatusSchema = z.object({
  status: z.enum(["NEW", "ANALYZING"], { error: "Situação inválida." }),
});

export const cancelTicketSchema = z.object({
  reason: z
    .string({ error: "Informe o motivo do cancelamento." })
    .trim()
    .min(3, "Explique o motivo em pelo menos 3 letras.")
    .max(TICKET_LIMITS.cancelReason, `Use no máximo ${TICKET_LIMITS.cancelReason} caracteres.`),
});

/** "Virar OS": serviço opcional (vira o primeiro item, com o preço do cadastro). */
export const convertToWorkOrderSchema = z
  // Condição de pagamento da OS (Fase H). Sem ela: à vista.
  .object({ serviceId: optionalRef, paymentTerms: paymentTermsSchema.optional() })
  .nullish()
  .transform((value) => value ?? {});
