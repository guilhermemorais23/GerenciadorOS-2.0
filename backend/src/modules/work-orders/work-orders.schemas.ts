import { z } from "zod";
import { WORK_ORDER_PRIORITIES, WORK_ORDER_STATUSES } from "../../shared/constants.js";
import { paginationQuerySchema } from "../../shared/pagination.js";
import { optionalText } from "../../shared/registry.js";
import { PAYMENT_METHODS, PAYMENT_STATUSES } from "../reports/report-data.js";
import { toQuantityMilli } from "./work-order-rules.js";

/** Limites da OS (repetidos no frontend em lib/ordens.ts para avisar antes de enviar). */
export const WORK_ORDER_LIMITS = {
  title: 120,
  description: 2000,
  address: 300,
  itemDescription: 200,
  maxItems: 50,
  minQuantity: 0.001,
  maxQuantity: 10_000,
  reopenReason: 500,
  itemsChangeReason: 500,
  maxWarrantyDays: 3650,
  maxUnitPriceCents: 100_000_000, // R$ 1.000.000,00 por unidade
  maxScheduleMinutes: 7 * 24 * 60, // um agendamento dura no máximo 7 dias
  maxAgendaDays: 42, // a agenda busca no máximo 6 semanas (visão de mês)
} as const;

export const ITEM_KINDS = ["SERVICE", "MATERIAL"] as const;

/** Id de cadastro (cuid) enviado pelo navegador. */
const refId = z.string().min(1).max(64);
/** Id opcional que aceita null para "remover" (ex.: tirar o técnico da OS). */
const optionalRef = z.union([refId, z.null()]).optional();

/** Data e hora ISO com fuso ("2026-12-06T13:00:00.000Z" ou "...-03:00") -> Date. */
const isoDate = z.iso
  .datetime({ offset: true, error: "Data e hora inválidas." })
  .transform((value) => new Date(value));
const optionalIsoDate = z.union([isoDate, z.null()]).optional();

const title = z
  .string({ error: "Informe o resumo do problema." })
  .trim()
  .min(3, "O resumo precisa ter pelo menos 3 letras.")
  .max(WORK_ORDER_LIMITS.title, `Use no máximo ${WORK_ORDER_LIMITS.title} caracteres.`);

/**
 * Item da OS. Com serviceId, descrição e valor podem ser omitidos: o servidor copia do
 * cadastro do serviço (a "sugestão"). Se vierem, valem os valores enviados (editáveis).
 * `id` só existe na edição: identifica um item que já estava na OS.
 */
export const workOrderItemSchema = z.object({
  id: refId.optional(),
  kind: z.enum(ITEM_KINDS, { error: "Tipo de item inválido." }),
  serviceId: optionalRef,
  description: optionalText(WORK_ORDER_LIMITS.itemDescription),
  // Quantidade pode ser fracionada (1.5 m de cabo), com até 3 casas decimais. O servidor
  // guarda em milésimos inteiros (ver toQuantityMilli).
  quantity: z
    .number({ error: "Informe a quantidade." })
    .min(WORK_ORDER_LIMITS.minQuantity, "A quantidade precisa ser maior que zero.")
    .max(WORK_ORDER_LIMITS.maxQuantity, "Quantidade muito alta.")
    .refine((q) => toQuantityMilli(q) !== null, "Use no máximo 3 casas decimais."),
  unitPriceCents: z
    .number({ error: "Informe o valor." })
    .int("Valor inválido.")
    .min(0, "O valor não pode ser negativo.")
    .max(WORK_ORDER_LIMITS.maxUnitPriceCents, "Valor muito alto.")
    .optional(),
});
export type WorkOrderItemInput = z.infer<typeof workOrderItemSchema>;

const items = z
  .array(workOrderItemSchema)
  .max(WORK_ORDER_LIMITS.maxItems, `No máximo ${WORK_ORDER_LIMITS.maxItems} itens por OS.`);

const workOrderFields = {
  customerId: refId,
  title,
  description: optionalText(WORK_ORDER_LIMITS.description),
  priority: z.enum(WORK_ORDER_PRIORITIES, { error: "Prioridade inválida." }),
  address: optionalText(WORK_ORDER_LIMITS.address),
  serviceId: optionalRef,
  technicianId: optionalRef,
  scheduledStart: optionalIsoDate,
  scheduledEnd: optionalIsoDate,
  items,
};

/** Fim do agendamento sem início não faz sentido; fim precisa ser depois do início. */
function checkSchedule(
  value: { scheduledStart?: Date | null; scheduledEnd?: Date | null },
  ctx: z.RefinementCtx,
) {
  const { scheduledStart: start, scheduledEnd: end } = value;
  if (end && !start) {
    ctx.addIssue({
      code: "custom",
      path: ["scheduledStart"],
      message: "Informe o início do agendamento.",
    });
  }
  if (start && end) {
    const minutes = (end.getTime() - start.getTime()) / 60_000;
    if (minutes <= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["scheduledEnd"],
        message: "O fim precisa ser depois do início.",
      });
    } else if (minutes > WORK_ORDER_LIMITS.maxScheduleMinutes) {
      ctx.addIssue({
        code: "custom",
        path: ["scheduledEnd"],
        message: "Um agendamento pode durar no máximo 7 dias.",
      });
    }
  }
}

/** Motivo de mudar os itens de um orçamento já aprovado (fica no histórico). */
const itemsChangeReason = z
  .string({ error: "Explique o motivo da mudança nos itens." })
  .trim()
  .min(3, "Explique o motivo em pelo menos 3 letras.")
  .max(
    WORK_ORDER_LIMITS.itemsChangeReason,
    `Use no máximo ${WORK_ORDER_LIMITS.itemsChangeReason} caracteres.`,
  );

export const createWorkOrderSchema = z
  .object({
    ...workOrderFields,
    priority: workOrderFields.priority.default("MEDIUM"),
    items: items.default([]),
    // A gestão pode criar já com o orçamento aprovado (serviço de preço conhecido). Sem
    // isso, a OS nasce com o orçamento em rascunho e não pode ser agendada.
    approveQuote: z.boolean({ error: "Use verdadeiro ou falso." }).default(false),
  })
  .superRefine(checkSchedule);
export type CreateWorkOrderInput = z.infer<typeof createWorkOrderSchema>;

export const updateWorkOrderSchema = z
  .object({
    customerId: refId.optional(),
    title: title.optional(),
    description: workOrderFields.description,
    priority: workOrderFields.priority.optional(),
    address: workOrderFields.address,
    serviceId: optionalRef,
    technicianId: optionalRef,
    scheduledStart: optionalIsoDate,
    scheduledEnd: optionalIsoDate,
    // Lista COMPLETA de itens: o que não vier é removido. Só a gestão.
    items: items.optional(),
    // Obrigatório quando os itens de um orçamento APROVADO mudam (aditivo).
    itemsChangeReason: itemsChangeReason.optional(),
    // Relatório de conclusão (PDF): todos opcionais; null apaga.
    workPerformed: optionalText(WORK_ORDER_LIMITS.description),
    technicianNotes: optionalText(WORK_ORDER_LIMITS.description),
    paymentMethod: z
      .union([z.enum(PAYMENT_METHODS, { error: "Forma de pagamento inválida." }), z.null()])
      .optional(),
    paymentStatus: z
      .union([z.enum(PAYMENT_STATUSES, { error: "Situação do pagamento inválida." }), z.null()])
      .optional(),
    // Garantia (só a gestão): ligada exige os dias (1 a 3650); desligada apaga os dias.
    // Sem warrantyEnabled, mandar dias liga a garantia e mandar null desliga (compatível
    // com a tela antiga). A regra completa fica no service (warrantyChange).
    warrantyEnabled: z.boolean({ error: "Use verdadeiro ou falso." }).optional(),
    warrantyDays: z
      .union([
        z
          .number()
          .int("Informe dias inteiros.")
          .min(1, "A garantia precisa de pelo menos 1 dia.")
          .max(WORK_ORDER_LIMITS.maxWarrantyDays, "Garantia de no máximo 10 anos."),
        z.null(),
      ])
      .optional(),
  })
  .superRefine(checkSchedule)
  .refine((value) => Object.keys(value).length > 0, "Nada para alterar.");
export type UpdateWorkOrderInput = z.infer<typeof updateWorkOrderSchema>;

export const changeStatusSchema = z.object({
  status: z.enum(WORK_ORDER_STATUSES, { error: "Status inválido." }),
});

/** Reabrir OS concluída: o motivo é obrigatório e fica no histórico. */
export const reopenSchema = z.object({
  reason: z
    .string({ error: "Informe o motivo da reabertura." })
    .trim()
    .min(3, "Explique o motivo em pelo menos 3 letras.")
    .max(
      WORK_ORDER_LIMITS.reopenReason,
      `Use no máximo ${WORK_ORDER_LIMITS.reopenReason} caracteres.`,
    ),
});

/** Lista: busca + filtros. O período vale para a data marcada (ou a de abertura, sem agenda). */
export const listWorkOrdersQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(WORK_ORDER_STATUSES).optional(),
    // "Atrasadas" não é um status gravado: é calculado (ver isOverdue).
    overdue: z.enum(["true"]).optional(),
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
    customerId: refId.optional(),
    technicianId: refId.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .refine((q) => !q.from || !q.to || q.from < q.to, {
    path: ["to"],
    message: "O fim do período precisa ser depois do início.",
  });
export type ListWorkOrdersQuery = z.infer<typeof listWorkOrdersQuerySchema>;

/** Painel: período das "concluídas" e do gráfico + fuso do navegador para separar os dias. */
export const summaryQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    // Diferença do horário local para UTC em minutos (Brasília = -180).
    utcOffsetMinutes: z.coerce.number().int().min(-840).max(840).default(-180),
  })
  .refine((q) => q.from < q.to, { path: ["to"], message: "Período inválido." })
  .refine((q) => q.to.getTime() - q.from.getTime() <= 366 * 86_400_000, {
    path: ["to"],
    message: "Período máximo de 1 ano.",
  });
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;

export const agendaQuerySchema = z
  .object({ from: isoDate, to: isoDate, technicianId: refId.optional() })
  .refine((q) => q.from < q.to, { path: ["to"], message: "Período inválido." })
  .refine(
    (q) => q.to.getTime() - q.from.getTime() <= WORK_ORDER_LIMITS.maxAgendaDays * 86_400_000,
    { path: ["to"], message: "Período máximo de 6 semanas." },
  );
export type AgendaQuery = z.infer<typeof agendaQuerySchema>;

export const conflictsQuerySchema = z
  .object({
    technicianId: refId,
    start: isoDate,
    end: isoDate,
    excludeId: refId.optional(),
  })
  .refine((q) => q.start < q.end, {
    path: ["end"],
    message: "O fim precisa ser depois do início.",
  });
export type ConflictsQuery = z.infer<typeof conflictsQuerySchema>;
