// Regras puras das cobranças (Fase H), sem banco: condição de pagamento, divisão em parcelas
// com centavos, recálculo no aditivo, situação de pagamento da OS e calendário da mensalidade
// do contrato. Testadas em tests/receivable-rules.test.ts. A tela tem a cópia do que precisa
// para a prévia (frontend/lib/cobrancas.ts).
//
// Decisões (fáceis de mudar aqui, num lugar só):
// - Dinheiro em centavos inteiros; datas sem hora "AAAA-MM-DD"; "vencida" é calculada.
// - Divisão em N parcelas: o centavo que sobra vai na 1ª parcela (R$ 100,00 / 3 = 33,34 +
//   33,33 + 33,33). A soma das parcelas é SEMPRE o total da OS.
// - Aditivo (o total da OS mudou):
//   * nada pago -> as parcelas em aberto são recalculadas pela mesma condição (mesmas datas);
//   * algo pago e o total SUBIU -> a diferença abate primeiro um crédito em aberto e o resto
//     vira 1 parcela de AJUSTE (vence na conclusão; OS já concluída: hoje);
//   * algo pago e o total CAIU -> a diferença sai das parcelas em aberto, da última para a
//     primeira (parcela zerada é cancelada); o que sobrar vira 1 CRÉDITO ao cliente (valor
//     negativo, em aberto até a gestão devolver ou abater).
import { z } from "zod";
import { dayKeySchema } from "../../shared/day.js";

export const RECEIVABLE_SOURCES = ["WORK_ORDER", "CONTRACT", "MANUAL"] as const;
export type ReceivableSource = (typeof RECEIVABLE_SOURCES)[number];

export const RECEIVABLE_STATUSES = ["OPEN", "PAID", "CANCELED"] as const;
export type ReceivableStatus = (typeof RECEIVABLE_STATUSES)[number];

export const RECEIVABLE_KINDS = ["INSTALLMENT", "ADJUSTMENT", "CREDIT"] as const;
export type ReceivableKind = (typeof RECEIVABLE_KINDS)[number];

/** Condições de pagamento da OS. */
export const PAYMENT_CONDITIONS = [
  "CASH", // à vista (na hora): 1 cobrança, vence na conclusão
  "DOWN_PAYMENT", // entrada (hoje) + restante (na conclusão ou numa data)
  "CARD", // parcelado no cartão (maquininha): 1 cobrança, "em N vezes" só informativo
  "INSTALLMENTS", // parcelado direto (boleto, Pix, crediário): N parcelas mensais
  "INVOICED", // faturado: 1 cobrança, X dias após a conclusão
] as const;
export type PaymentCondition = (typeof PAYMENT_CONDITIONS)[number];

export const RECEIVABLE_LIMITS = {
  description: 200,
  notes: 500,
  maxInstallments: 48,
  maxCardInstallments: 24,
  maxInvoicedDays: 365,
  defaultInvoicedDays: 30,
  maxAmountCents: 100_000_000, // R$ 1.000.000,00 por cobrança avulsa
  /** "Previsto para os próximos N dias" no topo do Financeiro. */
  forecastDays: 30,
  /** Teto de competências geradas de uma vez para um contrato (10 anos). */
  maxCompetences: 120,
} as const;

/* ------------------------------------------------------------------ datas "AAAA-MM-DD" */

function parts(day: string) {
  return { y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)) };
}

function pad(n: number, size = 2) {
  return String(n).padStart(size, "0");
}

/** Soma meses mantendo o dia; se o mês não tem o dia (31/02), usa o último dia do mês. */
export function addMonthsToDay(day: string, months: number): string {
  const { y, m, d } = parts(day);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(d, last))}`;
}

/** Soma dias. */
export function addDaysToDay(day: string, days: number): string {
  const { y, m, d } = parts(day);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "2026-12-08" -> "2026-12". */
export function competenceOf(day: string): string {
  return day.slice(0, 7);
}

/** "2026-12" + 1 -> "2027-01". */
export function addMonthsToCompetence(competence: string, months: number): string {
  return addMonthsToDay(`${competence}-01`, months).slice(0, 7);
}

/** Primeiro e último dia do mês de `day`. */
export function monthRange(day: string): { from: string; to: string } {
  const from = `${competenceOf(day)}-01`;
  return { from, to: addDaysToDay(addMonthsToDay(from, 1), -1) };
}

/* ------------------------------------------------------------------ condição de pagamento */

const percent = z
  .number({ error: "Informe a porcentagem da entrada." })
  .int("Use uma porcentagem inteira.")
  .min(1, "A entrada vai de 1% a 99%.")
  .max(99, "A entrada vai de 1% a 99%.");

const cents = z
  .number({ error: "Informe o valor." })
  .int("Valor inválido.")
  .min(1, "O valor precisa ser maior que zero.")
  .max(RECEIVABLE_LIMITS.maxAmountCents, "Valor muito alto.");

/**
 * Condição de pagamento enviada pela tela. Entrada: em % OU em valor (um dos dois). O
 * restante vence na conclusão (restDueDate nulo) ou na data escolhida.
 */
export const paymentTermsSchema = z.discriminatedUnion(
  "type",
  [
    z.object({ type: z.literal("CASH") }),
    z
      .object({
        type: z.literal("DOWN_PAYMENT"),
        downPercent: z.union([percent, z.null()]).optional(),
        downCents: z.union([cents, z.null()]).optional(),
        restDueDate: z.union([dayKeySchema, z.null()]).optional(),
      })
      .refine((t) => (t.downPercent == null) !== (t.downCents == null), {
        path: ["downPercent"],
        message: "Informe a entrada em % ou em valor (um dos dois).",
      }),
    z.object({
      type: z.literal("CARD"),
      cardInstallments: z
        .number({ error: "Informe em quantas vezes no cartão." })
        .int("Use um número inteiro de vezes.")
        .min(1, "De 1 a 24 vezes.")
        .max(RECEIVABLE_LIMITS.maxCardInstallments, "De 1 a 24 vezes."),
    }),
    z.object({
      type: z.literal("INSTALLMENTS"),
      count: z
        .number({ error: "Informe o número de parcelas." })
        .int("Use um número inteiro de parcelas.")
        .min(2, "Parcelado direto tem de 2 a 48 parcelas.")
        .max(RECEIVABLE_LIMITS.maxInstallments, "Parcelado direto tem de 2 a 48 parcelas."),
      firstDueDate: dayKeySchema,
    }),
    z.object({
      type: z.literal("INVOICED"),
      days: z
        .number({ error: "Informe em quantos dias após a conclusão." })
        .int("Use dias inteiros.")
        .min(1, "De 1 a 365 dias.")
        .max(RECEIVABLE_LIMITS.maxInvoicedDays, "De 1 a 365 dias.")
        .default(RECEIVABLE_LIMITS.defaultInvoicedDays),
    }),
  ],
  { error: "Escolha a condição de pagamento." },
);
export type PaymentTermsInput = z.infer<typeof paymentTermsSchema>;

/** Condição gravada na OS: a escolhida + o dia em que foi escolhida (vencimento da entrada). */
export type StoredPaymentTerms = PaymentTermsInput & { baseDate: string };

export const DEFAULT_TERMS: PaymentTermsInput = { type: "CASH" };

/** Lê a condição gravada (JSON). Inválida ou ausente: null (a OS usa "à vista"). */
export function parseStoredTerms(json: string | null): StoredPaymentTerms | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    const parsed = paymentTermsSchema.safeParse(raw);
    if (!parsed.success || typeof raw.baseDate !== "string") return null;
    return { ...parsed.data, baseDate: raw.baseDate };
  } catch {
    return null;
  }
}

/** Texto curto da condição ("Entrada 30% + restante na conclusão"). */
export function describeTerms(terms: PaymentTermsInput | null): string {
  if (!terms) return "À vista";
  switch (terms.type) {
    case "CASH":
      return "À vista";
    case "CARD":
      return `Cartão em ${terms.cardInstallments}x`;
    case "INVOICED":
      return `Faturado (${terms.days} dias após a conclusão)`;
    case "INSTALLMENTS":
      return `Parcelado em ${terms.count}x a partir de ${formatDayBr(terms.firstDueDate)}`;
    case "DOWN_PAYMENT": {
      const down =
        terms.downPercent != null ? `${terms.downPercent}%` : formatCentsBr(terms.downCents ?? 0);
      const rest = terms.restDueDate ? `em ${formatDayBr(terms.restDueDate)}` : "na conclusão";
      return `Entrada ${down} + restante ${rest}`;
    }
  }
}

/** Divide `total` em `count` partes; o centavo que sobra vai na 1ª. */
export function splitAmount(totalCents: number, count: number): number[] {
  if (count < 1) return [];
  const base = Math.floor(totalCents / count);
  const rest = totalCents - base * count;
  return Array.from({ length: count }, (_, i) => (i === 0 ? base + rest : base));
}

/** Valor da entrada (em % arredonda para o centavo mais próximo). */
export function downPaymentCents(
  terms: Extract<PaymentTermsInput, { type: "DOWN_PAYMENT" }>,
  totalCents: number,
): number {
  if (terms.downCents != null) return Math.min(terms.downCents, totalCents);
  return Math.round((totalCents * (terms.downPercent ?? 0)) / 100);
}

/**
 * Confere se a condição serve para o total (mensagem para o campo, ou null). Total zero não
 * gera cobrança (qualquer condição vale).
 */
export function termsIssue(terms: PaymentTermsInput, totalCents: number): string | null {
  if (totalCents <= 0) return null;
  if (terms.type === "DOWN_PAYMENT") {
    if (terms.downCents != null && terms.downCents >= totalCents) {
      return "A entrada precisa ser menor que o total.";
    }
    const down = downPaymentCents(terms, totalCents);
    if (down <= 0 || down >= totalCents) return "A entrada precisa ficar entre zero e o total.";
  }
  if (terms.type === "INSTALLMENTS" && terms.count > totalCents) {
    return "Parcelas demais para este valor.";
  }
  return null;
}

/** Uma parcela planejada (ainda sem banco). */
export type PlannedInstallment = {
  label: string;
  amountCents: number;
  dueDate: string | null;
  dueAfterCompletionDays: number | null;
  installment: number;
  installmentCount: number;
  cardInstallments: number | null;
};

/**
 * Parcelas da condição para o total. `completedDay`: dia da conclusão (OS já concluída), que
 * resolve na hora o "vence na conclusão". Parcela de valor zero não entra.
 */
export function planInstallments(
  terms: StoredPaymentTerms,
  totalCents: number,
  completedDay: string | null,
): PlannedInstallment[] {
  if (totalCents <= 0) return [];
  // "Na conclusão + N dias": com a OS concluída já vira data; senão fica em aberto (null).
  const onCompletion = (days: number) => ({
    dueDate: completedDay ? addDaysToDay(completedDay, days) : null,
    dueAfterCompletionDays: days,
  });
  const single = (label: string, extra: Partial<PlannedInstallment>, days = 0) => [
    {
      label,
      amountCents: totalCents,
      ...onCompletion(days),
      installment: 1,
      installmentCount: 1,
      cardInstallments: null,
      ...extra,
    },
  ];
  switch (terms.type) {
    case "CASH":
      return single("À vista", {});
    case "CARD":
      return single(`Cartão em ${terms.cardInstallments}x`, {
        cardInstallments: terms.cardInstallments,
      });
    case "INVOICED":
      return single(`Faturado ${terms.days} dias`, {}, terms.days);
    case "INSTALLMENTS": {
      const amounts = splitAmount(totalCents, terms.count);
      return amounts.map((amountCents, i) => ({
        label: `Parcela ${i + 1}/${terms.count}`,
        amountCents,
        dueDate: addMonthsToDay(terms.firstDueDate, i),
        dueAfterCompletionDays: null,
        installment: i + 1,
        installmentCount: terms.count,
        cardInstallments: null,
      }));
    }
    case "DOWN_PAYMENT": {
      const down = downPaymentCents(terms, totalCents);
      const rest = totalCents - down;
      const parts: Omit<PlannedInstallment, "installment" | "installmentCount">[] = [];
      if (down > 0) {
        parts.push({
          label: "Entrada",
          amountCents: down,
          dueDate: terms.baseDate,
          dueAfterCompletionDays: null,
          cardInstallments: null,
        });
      }
      if (rest > 0) {
        parts.push({
          label: "Restante",
          amountCents: rest,
          ...(terms.restDueDate
            ? { dueDate: terms.restDueDate, dueAfterCompletionDays: null }
            : onCompletion(0)),
          cardInstallments: null,
        });
      }
      return parts.map((p, i) => ({ ...p, installment: i + 1, installmentCount: parts.length }));
    }
  }
}

/* ------------------------------------------------------------------ aditivo */

export type ActiveRow = {
  id: string;
  kind: string;
  status: string; // OPEN | PAID (as canceladas ficam de fora)
  amountCents: number;
  installment: number;
};

export type RebalancePlan = {
  updates: { id: string; amountCents: number }[];
  cancels: string[];
  create: { kind: "ADJUSTMENT" | "CREDIT"; amountCents: number } | null;
};

/**
 * Aditivo com alguma parcela PAGA (sem nada pago a OS recalcula tudo pela condição). Leva a
 * soma das cobranças ativas ao novo total. Regra no topo do arquivo.
 */
export function rebalance(rows: ActiveRow[], newTotalCents: number): RebalancePlan {
  const plan: RebalancePlan = { updates: [], cancels: [], create: null };
  const current = rows.reduce((sum, r) => sum + r.amountCents, 0);
  let diff = newTotalCents - current;
  if (diff === 0) return plan;
  const open = rows.filter((r) => r.status === "OPEN");
  if (diff > 0) {
    // Subiu: primeiro abate créditos em aberto (valor negativo).
    for (const credit of open.filter((r) => r.amountCents < 0)) {
      if (diff === 0) break;
      const absorb = Math.min(-credit.amountCents, diff);
      const next = credit.amountCents + absorb;
      if (next === 0) plan.cancels.push(credit.id);
      else plan.updates.push({ id: credit.id, amountCents: next });
      diff -= absorb;
    }
    if (diff > 0) plan.create = { kind: "ADJUSTMENT", amountCents: diff };
    return plan;
  }
  // Caiu: tira das parcelas em aberto, da última para a primeira.
  let remaining = -diff;
  const positives = open
    .filter((r) => r.amountCents > 0)
    .sort((a, b) => b.installment - a.installment || (a.kind === "ADJUSTMENT" ? -1 : 1));
  for (const row of positives) {
    if (remaining === 0) break;
    const take = Math.min(row.amountCents, remaining);
    if (take === row.amountCents) plan.cancels.push(row.id);
    else plan.updates.push({ id: row.id, amountCents: row.amountCents - take });
    remaining -= take;
  }
  if (remaining > 0) plan.create = { kind: "CREDIT", amountCents: -remaining };
  return plan;
}

/* ------------------------------------------------------------------ situação */

/** Situação de pagamento da OS, derivada das cobranças (as canceladas não contam). */
export function derivePaymentStatus(
  rows: { status: string; amountCents: number }[],
): "PAID" | "PARTIAL" | "PENDING" | null {
  const active = rows.filter((r) => r.status !== "CANCELED");
  const paid = active.some((r) => r.status === "PAID" && r.amountCents > 0);
  const open = active.some((r) => r.status === "OPEN" && r.amountCents > 0);
  if (!paid) return open ? "PENDING" : null;
  return open ? "PARTIAL" : "PAID";
}

/** Situação de uma cobrança na tela: a vencida é calculada (aberta e vencimento < hoje). */
export function receivableSituation(
  row: { status: string; amountCents: number; dueDate: string | null },
  today: string,
): "OPEN" | "OVERDUE" | "PAID" | "CANCELED" {
  if (row.status === "PAID" || row.status === "CANCELED") return row.status;
  if (row.amountCents > 0 && row.dueDate !== null && row.dueDate < today) return "OVERDUE";
  return "OPEN";
}

/* ------------------------------------------------------------------ mensalidade */

/**
 * Competências ("AAAA-MM") que o contrato deve ter cobradas até hoje:
 * - do mês do início (ou de billingFrom, se for depois) até o mês atual;
 * - nunca depois do mês do fim da vigência;
 * - cancelado: até o mês do cancelamento (o mês já tinha começado quando cancelou).
 */
export function dueCompetences(
  c: { startDate: string; endDate: string; billingFrom: string | null; canceledDay: string | null },
  today: string,
): string[] {
  const start = competenceOf(c.startDate);
  const from = c.billingFrom && c.billingFrom > start ? c.billingFrom : start;
  let to = competenceOf(today);
  if (competenceOf(c.endDate) < to) to = competenceOf(c.endDate);
  if (c.canceledDay && competenceOf(c.canceledDay) < to) to = competenceOf(c.canceledDay);
  const list: string[] = [];
  for (
    let k = from;
    k <= to && list.length < RECEIVABLE_LIMITS.maxCompetences;
    k = addMonthsToCompetence(k, 1)
  ) {
    list.push(k);
  }
  return list;
}

/** Vencimento da mensalidade: o dia escolhido no mês (nunca antes do início do contrato). */
export function competenceDueDate(competence: string, billingDay: number, startDate: string) {
  const day = `${competence}-${pad(Math.min(Math.max(billingDay, 1), 28))}`;
  return day < startDate ? startDate : day;
}

/* ------------------------------------------------------------------ textos */

/** 1234 -> "R$ 12,34" (espaço comum, para texto de aviso e histórico). */
export function formatCentsBr(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const reais = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}R$ ${reais},${pad(abs % 100)}`;
}

/** "2026-12-08" -> "08/12/2026". */
export function formatDayBr(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

/** "2026-12" -> "12/2026". */
export function formatCompetenceBr(competence: string): string {
  return `${competence.slice(5, 7)}/${competence.slice(0, 4)}`;
}
