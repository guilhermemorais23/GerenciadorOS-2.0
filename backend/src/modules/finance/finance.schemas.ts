import { z } from "zod";
import { paginationQuerySchema } from "../../shared/pagination.js";
import { PAYMENT_METHODS } from "../reports/report-data.js";

/** Abas do Financeiro: valores a receber e valores recebidos. */
export const FINANCE_VIEWS = ["receivable", "received"] as const;
export type FinanceView = (typeof FINANCE_VIEWS)[number];

export const financeListQuerySchema = paginationQuerySchema.extend({
  view: z.enum(FINANCE_VIEWS).default("receivable"),
});
export type FinanceListQuery = z.infer<typeof financeListQuerySchema>;

/**
 * Marcar como pago (ou desfazer). A forma de pagamento é opcional; mandada, substitui a da OS
 * (null apaga). Sem ela, fica a que a OS já tinha.
 */
export const paymentSchema = z.object({
  paid: z.boolean({ error: "Informe se foi pago (verdadeiro ou falso)." }),
  paymentMethod: z
    .union([z.enum(PAYMENT_METHODS, { error: "Forma de pagamento inválida." }), z.null()])
    .optional(),
});
export type PaymentInput = z.infer<typeof paymentSchema>;
