import { z } from "zod";
import { dayKeySchema } from "../../shared/day.js";
import { paginationQuerySchema } from "../../shared/pagination.js";
import { optionalText } from "../../shared/registry.js";
import { equipmentIdsSchema } from "../equipment/equipment-links.js";
import {
  addMonths,
  CONTRACT_FREQUENCIES,
  CONTRACT_LIMITS,
  CONTRACT_SITUATIONS,
} from "./contract-rules.js";

const refId = z.string().min(1).max(64);

export const listContractsQuerySchema = paginationQuerySchema.extend({
  situation: z.enum(CONTRACT_SITUATIONS).optional(),
  customerId: refId.optional(),
});
export type ListContractsQuery = z.infer<typeof listContractsQuerySchema>;

const title = z
  .string({ error: "Informe o título do contrato." })
  .trim()
  .min(2, "Use pelo menos 2 letras.")
  .max(CONTRACT_LIMITS.title, `Use no máximo ${CONTRACT_LIMITS.title} caracteres.`);

const monthlyCents = z
  .number({ error: "Informe o valor mensal." })
  .int("Valor inválido.")
  .min(0, "O valor não pode ser negativo.")
  .max(CONTRACT_LIMITS.maxMonthlyCents, "Valor muito alto.");

/** Dia do vencimento da mensalidade (1 a 28: existe em todo mês). */
const billingDay = z
  .number({ error: "Informe o dia do vencimento." })
  .int("Use um dia inteiro.")
  .min(1, "O dia do vencimento vai de 1 a 28.")
  .max(28, "O dia do vencimento vai de 1 a 28.");

const generateMonthly = z.boolean({ error: "Use verdadeiro ou falso." });

const fields = {
  customerId: refId,
  title,
  startDate: dayKeySchema,
  endDate: dayKeySchema,
  monthlyCents,
  frequency: z.enum(CONTRACT_FREQUENCIES, { error: "Escolha a periodicidade." }),
  serviceId: z.string({ error: "Escolha o serviço da preventiva." }).min(1).max(64),
  equipmentIds: equipmentIdsSchema.optional(),
  notes: optionalText(CONTRACT_LIMITS.notes),
  // Mensalidade (Fase H): dia do vencimento (padrão 10) e gerar sozinho (padrão sim).
  billingDay: billingDay.default(10),
  generateMonthly: generateMonthly.default(true),
};

/**
 * Vigência: o fim não pode ser antes do início e o contrato vai até 10 anos. Usada no
 * cadastro e, na edição, pelo service com as datas finais (pode mudar só uma delas).
 */
export function periodIssue(startDate: string, endDate: string): string | null {
  if (endDate < startDate) return "O fim da vigência precisa ser depois do início.";
  if (endDate > addMonths(startDate, CONTRACT_LIMITS.maxYears * 12)) {
    return `A vigência vai até ${CONTRACT_LIMITS.maxYears} anos.`;
  }
  return null;
}

export const createContractSchema = z.object(fields).superRefine((value, ctx) => {
  const issue = periodIssue(value.startDate, value.endDate);
  if (issue) ctx.addIssue({ code: "custom", path: ["endDate"], message: issue });
});
export type CreateContractInput = z.infer<typeof createContractSchema>;

export const updateContractSchema = z
  .object({
    customerId: refId.optional(),
    title: title.optional(),
    startDate: dayKeySchema.optional(),
    endDate: dayKeySchema.optional(),
    monthlyCents: monthlyCents.optional(),
    frequency: fields.frequency.optional(),
    serviceId: fields.serviceId.optional(),
    equipmentIds: fields.equipmentIds,
    notes: fields.notes,
    billingDay: billingDay.optional(),
    generateMonthly: generateMonthly.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateContractInput = z.infer<typeof updateContractSchema>;

/** Cancelar: o motivo é obrigatório (fica no contrato). */
export const cancelContractSchema = z.object({
  reason: z
    .string({ error: "Informe o motivo do cancelamento." })
    .trim()
    .min(3, "Explique o motivo em pelo menos 3 letras.")
    .max(CONTRACT_LIMITS.cancelReason, `Use no máximo ${CONTRACT_LIMITS.cancelReason} caracteres.`),
});

/** Gerar a OS da preventiva do período (dia "AAAA-MM-DD" que a tela mostrou). */
export const generatePreventiveSchema = z.object({ period: dayKeySchema });
