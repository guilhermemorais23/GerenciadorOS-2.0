import { z } from "zod";
import { paginationQuerySchema } from "../../shared/pagination.js";
import { optionalText } from "../../shared/registry.js";
import {
  optionalScheduledDate,
  WORK_ORDER_LIMITS,
  workOrderItemSchema,
} from "../work-orders/work-orders.schemas.js";
import { QUOTE_STATUSES } from "./quote-rules.js";
import { equipmentIdsSchema } from "../equipment/equipment-links.js";
import { paymentTermsSchema } from "../finance/receivable-rules.js";

/** Limites do orçamento (repetidos no frontend em lib/orcamentos.ts). */
export const QUOTE_LIMITS = {
  address: WORK_ORDER_LIMITS.address,
  notes: WORK_ORDER_LIMITS.description,
  maxItems: WORK_ORDER_LIMITS.maxItems,
  rejectionReason: 500,
} as const;

const refId = z.string().min(1).max(64);

/**
 * Item do orçamento: o mesmo formato do item da OS (serviço do cadastro ou material avulso,
 * quantidade fracionada com até 3 casas, preço em centavos). Sem `id`: a edição manda a
 * lista inteira de novo.
 */
const items = z
  .array(workOrderItemSchema.omit({ id: true }))
  .max(QUOTE_LIMITS.maxItems, `No máximo ${QUOTE_LIMITS.maxItems} itens por orçamento.`);
export type QuoteItemInput = z.infer<typeof items>[number];

export const createQuoteSchema = z.object({
  customerId: refId,
  address: optionalText(QUOTE_LIMITS.address),
  notes: optionalText(QUOTE_LIMITS.notes),
  // O rascunho pode nascer vazio; para aprovar precisa de pelo menos 1 item.
  items: items.default([]),
  // Equipamentos do cliente (Fase G, opcional). Vão para a OS na aprovação.
  equipmentIds: equipmentIdsSchema.optional(),
});
export type CreateQuoteInput = z.infer<typeof createQuoteSchema>;

export const updateQuoteSchema = z
  .object({
    customerId: refId.optional(),
    address: optionalText(QUOTE_LIMITS.address),
    notes: optionalText(QUOTE_LIMITS.notes),
    // Lista COMPLETA de itens: o que não vier sai do orçamento.
    items: items.optional(),
    // Lista COMPLETA de equipamentos (Fase G).
    equipmentIds: equipmentIdsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateQuoteInput = z.infer<typeof updateQuoteSchema>;

/**
 * Aprovar = criar a OS. Depois de aprovar a pessoa só escolhe quem vai (técnico, só no plano
 * Equipe) e, se quiser, a data do atendimento (só o dia). Os dois são opcionais.
 */
export const approveQuoteSchema = z
  .object({
    technicianId: z.union([refId, z.null()]).optional(),
    scheduledDate: optionalScheduledDate,
    // Condição de pagamento da OS que nasce (Fase H). Sem ela: à vista.
    paymentTerms: paymentTermsSchema.optional(),
  })
  // Sem corpo (POST vazio) vale como "sem técnico e sem data".
  .nullish()
  .transform((value) => value ?? {});
export type ApproveQuoteInput = z.infer<typeof approveQuoteSchema>;

/** Recusar: motivo opcional (fica no histórico). */
export const rejectQuoteSchema = z
  .object({ reason: optionalText(QUOTE_LIMITS.rejectionReason) })
  .nullish()
  .transform((value) => value ?? {});

export const listQuotesQuerySchema = paginationQuerySchema.extend({
  status: z.enum(QUOTE_STATUSES).optional(),
});
export type ListQuotesQuery = z.infer<typeof listQuotesQuerySchema>;
