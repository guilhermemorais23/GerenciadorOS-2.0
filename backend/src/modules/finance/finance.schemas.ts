import { z } from "zod";
import { dayKeySchema } from "../../shared/day.js";
import { paginationQuerySchema } from "../../shared/pagination.js";
import { optionalText } from "../../shared/registry.js";
import { PAYMENT_METHODS } from "../reports/report-data.js";
import { paymentTermsSchema, RECEIVABLE_LIMITS, RECEIVABLE_SOURCES } from "./receivable-rules.js";

/** Abas do Financeiro (Fase H): a vencer, vencidas e pagas. */
export const FINANCE_TABS = ["upcoming", "overdue", "paid"] as const;
export type FinanceTab = (typeof FINANCE_TABS)[number];

const refId = z.string().min(1).max(64);

/**
 * Lista: aba, período (no vencimento; na aba Pagas, no dia do pagamento), cliente, origem
 * e busca (cliente, descrição, OS-12, CT-3).
 */
export const financeListQuerySchema = paginationQuerySchema
  .extend({
    tab: z.enum(FINANCE_TABS).default("upcoming"),
    from: dayKeySchema.optional(),
    to: dayKeySchema.optional(),
    customerId: refId.optional(),
    source: z.enum(RECEIVABLE_SOURCES).optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ["to"],
    message: "O fim precisa ser depois do início.",
  });
export type FinanceListQuery = z.infer<typeof financeListQuerySchema>;

const paymentMethod = z.enum(PAYMENT_METHODS, { error: "Escolha a forma de pagamento." });

/** Dar baixa: o dia do pagamento (padrão hoje), a forma e uma observação opcional. */
export const settleSchema = z
  .object({
    paidAt: dayKeySchema.optional(),
    paymentMethod,
    notes: optionalText(RECEIVABLE_LIMITS.notes),
  })
  .strict();
export type SettleInput = z.infer<typeof settleSchema>;

const description = z
  .string({ error: "Descreva a cobrança." })
  .trim()
  .min(2, "Use pelo menos 2 letras.")
  .max(RECEIVABLE_LIMITS.description, `Use no máximo ${RECEIVABLE_LIMITS.description} caracteres.`);

const amountCents = z
  .number({ error: "Informe o valor." })
  .int("Valor inválido.")
  .min(1, "O valor precisa ser maior que zero.")
  .max(RECEIVABLE_LIMITS.maxAmountCents, "Valor muito alto.");

/** Cobrança avulsa (lançamento manual, que não veio de OS nem de contrato). */
export const createReceivableSchema = z
  .object({
    customerId: refId,
    description,
    amountCents,
    dueDate: dayKeySchema,
    notes: optionalText(RECEIVABLE_LIMITS.notes),
  })
  .strict();
export type CreateReceivableInput = z.infer<typeof createReceivableSchema>;

/**
 * Editar cobrança em aberto: vencimento e observação em qualquer uma; descrição e valor só
 * na avulsa (nas da OS o valor vem da condição e do total da OS).
 */
export const updateReceivableSchema = z
  .object({
    description: description.optional(),
    amountCents: amountCents.optional(),
    dueDate: dayKeySchema.optional(),
    notes: optionalText(RECEIVABLE_LIMITS.notes),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateReceivableInput = z.infer<typeof updateReceivableSchema>;

/** Trocar a condição de pagamento da OS (enquanto nenhuma parcela foi paga). */
export const workOrderTermsSchema = z.object({ paymentTerms: paymentTermsSchema }).strict();
