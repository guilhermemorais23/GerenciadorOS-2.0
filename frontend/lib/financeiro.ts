/**
 * Financeiro (Fase H): cobranças com parcelas, mensalidades de contrato e avulsas, vindas da
 * API. Aqui ficam os tipos, os rótulos, as regras puras usadas na tela (prévia das parcelas,
 * formulário da condição de pagamento, textos de vencimento) e as chamadas da API.
 * As regras de dinheiro espelham backend/src/modules/finance/receivable-rules.ts: centavos
 * inteiros, datas "AAAA-MM-DD" e o centavo que sobra da divisão na 1ª parcela.
 * Só a gestão e o papel Financeiro veem (finance:read); o técnico não.
 */
import { apiFetch } from "./api";
import { formatMoney, parseMoneyToCents } from "./format";
import type { PaymentMethod } from "./relatorio";

/* ------------------------------------------------------------------ tipos */

export type PaymentCondition = "CASH" | "DOWN_PAYMENT" | "CARD" | "INSTALLMENTS" | "INVOICED";

/** Condição enviada à API (mesmo formato do paymentTermsSchema do servidor). */
export type PaymentTerms =
  | { type: "CASH" }
  | {
      type: "DOWN_PAYMENT";
      downPercent?: number | null;
      downCents?: number | null;
      restDueDate?: string | null;
    }
  | { type: "CARD"; cardInstallments: number }
  | { type: "INSTALLMENTS"; count: number; firstDueDate: string }
  | { type: "INVOICED"; days: number };

export type ReceivableSource = "WORK_ORDER" | "CONTRACT" | "MANUAL";
export type ReceivableStatus = "OPEN" | "PAID" | "CANCELED";
export type ReceivableSituation = "OPEN" | "OVERDUE" | "PAID" | "CANCELED";
export type ReceivableKind = "INSTALLMENT" | "ADJUSTMENT" | "CREDIT";

export type Receivable = {
  id: string;
  source: ReceivableSource;
  kind: ReceivableKind;
  description: string;
  amountCents: number;
  /** "AAAA-MM-DD"; null = vence na conclusão da OS. */
  dueDate: string | null;
  dueAfterCompletionDays: number | null;
  installment: number;
  installmentCount: number;
  cardInstallments: number | null;
  competence: string | null;
  status: ReceivableStatus;
  situation: ReceivableSituation;
  paidAt: string | null;
  paymentMethod: PaymentMethod | null;
  paidByName: string | null;
  notes: string | null;
  createdAt: string;
  customer: { id: string; name: string };
  origin:
    | { type: "WORK_ORDER"; id: string; code: string }
    | { type: "CONTRACT"; id: string; code: string }
    | { type: "MANUAL"; id: null; code: null };
};

export type FinanceTab = "upcoming" | "overdue" | "paid";

export type FinanceCard = { count: number; totalCents: number };

export type FinanceList = {
  data: Receivable[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
  today: string;
  cards: {
    receivableMonth: FinanceCard;
    overdue: FinanceCard;
    receivedMonth: FinanceCard;
    forecast: FinanceCard;
  };
  permissions: { canWrite: boolean };
};

/** Bloco "Pagamento" da OS. */
export type WorkOrderBilling = {
  terms: (PaymentTerms & { baseDate: string }) | null;
  termsLabel: string;
  receivables: Receivable[];
  permissions: { canWrite: boolean; canEditTerms: boolean };
};

/* ------------------------------------------------------------------ rótulos */

export const CONDITION_OPTIONS: { value: PaymentCondition; label: string; hint: string }[] = [
  { value: "CASH", label: "À vista", hint: "1 cobrança, na conclusão" },
  { value: "DOWN_PAYMENT", label: "Entrada + restante", hint: "entrada hoje" },
  { value: "CARD", label: "Cartão", hint: "maquininha, 1 cobrança" },
  { value: "INSTALLMENTS", label: "Parcelado", hint: "boleto, Pix ou crediário" },
  { value: "INVOICED", label: "Faturado", hint: "X dias após a conclusão" },
];

export const FINANCE_TABS: { value: FinanceTab; label: string }[] = [
  { value: "upcoming", label: "A vencer" },
  { value: "overdue", label: "Vencidas" },
  { value: "paid", label: "Pagas" },
];

export const SOURCE_LABELS: Record<ReceivableSource, string> = {
  WORK_ORDER: "OS",
  CONTRACT: "Contrato",
  MANUAL: "Avulsa",
};

export const SITUATION_BADGES: Record<
  ReceivableSituation,
  { label: string; tone: "blue" | "red" | "green" | "gray" }
> = {
  OPEN: { label: "A vencer", tone: "blue" },
  OVERDUE: { label: "Vencida", tone: "red" },
  PAID: { label: "Paga", tone: "green" },
  CANCELED: { label: "Cancelada", tone: "gray" },
};

export const LIMITS = {
  maxInstallments: 48,
  maxCardInstallments: 24,
  maxInvoicedDays: 365,
  defaultInvoicedDays: 30,
  description: 200,
  notes: 500,
} as const;

/* ------------------------------------------------------------------ datas "AAAA-MM-DD" */

/** Hoje no fuso de Brasília (UTC-3), como o servidor. */
export function todayKey(now = new Date()): string {
  return new Date(now.getTime() - 180 * 60_000).toISOString().slice(0, 10);
}

export function addDaysKey(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** Soma meses mantendo o dia (31/01 + 1 = 28/02). */
export function addMonthsKey(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const index = y! * 12 + (m! - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(
    Math.min(d!, last),
  ).padStart(2, "0")}`;
}

/** "2026-12-08" -> "08/12/2026". */
export function formatDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

/** "2026-12" -> "12/2026". */
export function formatCompetence(competence: string): string {
  return `${competence.slice(5, 7)}/${competence.slice(0, 4)}`;
}

/* ------------------------------------------------------------------ parcelas */

/** Divide `total` em `count` partes; o centavo que sobra vai na 1ª. */
export function splitAmount(totalCents: number, count: number): number[] {
  if (count < 1) return [];
  const base = Math.floor(totalCents / count);
  const rest = totalCents - base * count;
  return Array.from({ length: count }, (_, i) => (i === 0 ? base + rest : base));
}

export type PreviewRow = { label: string; amountCents: number; due: string };

/** Prévia das parcelas da condição para o total (o servidor cria as de verdade). */
export function previewInstallments(
  terms: PaymentTerms,
  totalCents: number,
  today = todayKey(),
): PreviewRow[] {
  if (totalCents <= 0) return [];
  switch (terms.type) {
    case "CASH":
      return [{ label: "À vista", amountCents: totalCents, due: "Na conclusão" }];
    case "CARD":
      return [
        {
          label: `Cartão em ${terms.cardInstallments}x`,
          amountCents: totalCents,
          due: "Na conclusão",
        },
      ];
    case "INVOICED":
      return [
        {
          label: "Faturado",
          amountCents: totalCents,
          due: `${terms.days} dias após a conclusão`,
        },
      ];
    case "INSTALLMENTS":
      return splitAmount(totalCents, terms.count).map((amountCents, i) => ({
        label: `Parcela ${i + 1}/${terms.count}`,
        amountCents,
        due: formatDay(addMonthsKey(terms.firstDueDate, i)),
      }));
    case "DOWN_PAYMENT": {
      const down =
        terms.downCents != null
          ? Math.min(terms.downCents, totalCents)
          : Math.round((totalCents * (terms.downPercent ?? 0)) / 100);
      const rows: PreviewRow[] = [];
      if (down > 0) rows.push({ label: "Entrada", amountCents: down, due: formatDay(today) });
      if (totalCents - down > 0) {
        rows.push({
          label: "Restante",
          amountCents: totalCents - down,
          due: terms.restDueDate ? formatDay(terms.restDueDate) : "Na conclusão",
        });
      }
      return rows;
    }
  }
}

/** Texto curto da condição ("Entrada 30% + restante na conclusão"). */
export function describeTerms(terms: PaymentTerms | null): string {
  if (!terms) return "À vista";
  switch (terms.type) {
    case "CASH":
      return "À vista";
    case "CARD":
      return `Cartão em ${terms.cardInstallments}x`;
    case "INVOICED":
      return `Faturado (${terms.days} dias após a conclusão)`;
    case "INSTALLMENTS":
      return `Parcelado em ${terms.count}x a partir de ${formatDay(terms.firstDueDate)}`;
    case "DOWN_PAYMENT": {
      const down =
        terms.downPercent != null ? `${terms.downPercent}%` : formatMoney(terms.downCents ?? 0);
      const rest = terms.restDueDate ? `em ${formatDay(terms.restDueDate)}` : "na conclusão";
      return `Entrada ${down} + restante ${rest}`;
    }
  }
}

/* ------------------------------------------------------------------ formulário da condição */

/** O que a pessoa digitou na escolha da condição (textos como vieram dos campos). */
export type TermsDraft = {
  type: PaymentCondition;
  downMode: "percent" | "value";
  downValue: string;
  restOnCompletion: boolean;
  restDate: string;
  cardInstallments: string;
  count: string;
  firstDueDate: string;
  days: string;
};

/** Padrão: à vista; os outros campos já vêm com o valor mais comum (poucos cliques). */
export function defaultTermsDraft(today = todayKey()): TermsDraft {
  return {
    type: "CASH",
    downMode: "percent",
    downValue: "50",
    restOnCompletion: true,
    restDate: addDaysKey(today, 30),
    cardInstallments: "1",
    count: "3",
    firstDueDate: addDaysKey(today, 30),
    days: String(LIMITS.defaultInvoicedDays),
  };
}

/** Condição gravada -> rascunho (para trocar a condição na OS). */
export function draftFromTerms(terms: PaymentTerms | null, today = todayKey()): TermsDraft {
  const draft = defaultTermsDraft(today);
  if (!terms) return draft;
  switch (terms.type) {
    case "CASH":
      return { ...draft, type: "CASH" };
    case "CARD":
      return { ...draft, type: "CARD", cardInstallments: String(terms.cardInstallments) };
    case "INVOICED":
      return { ...draft, type: "INVOICED", days: String(terms.days) };
    case "INSTALLMENTS":
      return {
        ...draft,
        type: "INSTALLMENTS",
        count: String(terms.count),
        firstDueDate: terms.firstDueDate,
      };
    case "DOWN_PAYMENT":
      return {
        ...draft,
        type: "DOWN_PAYMENT",
        downMode: terms.downCents != null ? "value" : "percent",
        downValue:
          terms.downCents != null
            ? (terms.downCents / 100).toFixed(2).replace(".", ",")
            : String(terms.downPercent ?? 50),
        restOnCompletion: !terms.restDueDate,
        restDate: terms.restDueDate ?? draft.restDate,
      };
  }
}

function intIn(text: string, min: number, max: number): number | null {
  if (!/^\d{1,4}$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return n >= min && n <= max ? n : null;
}

/**
 * Rascunho -> condição da API, conferindo contra o total. Erro = mensagem para mostrar
 * perto da escolha (o servidor confere de novo).
 */
export function termsFromDraft(
  draft: TermsDraft,
  totalCents: number,
): { ok: true; terms: PaymentTerms } | { ok: false; message: string } {
  switch (draft.type) {
    case "CASH":
      return { ok: true, terms: { type: "CASH" } };
    case "CARD": {
      const n = intIn(draft.cardInstallments, 1, LIMITS.maxCardInstallments);
      if (n === null) return { ok: false, message: "No cartão: de 1 a 24 vezes." };
      return { ok: true, terms: { type: "CARD", cardInstallments: n } };
    }
    case "INVOICED": {
      const days = intIn(draft.days, 1, LIMITS.maxInvoicedDays);
      if (days === null) return { ok: false, message: "Faturado: de 1 a 365 dias." };
      return { ok: true, terms: { type: "INVOICED", days } };
    }
    case "INSTALLMENTS": {
      const count = intIn(draft.count, 2, LIMITS.maxInstallments);
      if (count === null) return { ok: false, message: "Parcelado: de 2 a 48 parcelas." };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.firstDueDate)) {
        return { ok: false, message: "Escolha o vencimento da 1ª parcela." };
      }
      if (totalCents > 0 && count > totalCents) {
        return { ok: false, message: "Parcelas demais para este valor." };
      }
      return { ok: true, terms: { type: "INSTALLMENTS", count, firstDueDate: draft.firstDueDate } };
    }
    case "DOWN_PAYMENT": {
      const restDueDate = draft.restOnCompletion ? null : draft.restDate;
      if (restDueDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(restDueDate)) {
        return { ok: false, message: "Escolha a data do restante." };
      }
      if (draft.downMode === "percent") {
        const pct = intIn(draft.downValue.replace("%", ""), 1, 99);
        if (pct === null) return { ok: false, message: "Entrada: de 1% a 99%." };
        const down = Math.round((totalCents * pct) / 100);
        if (totalCents > 0 && (down <= 0 || down >= totalCents)) {
          return { ok: false, message: "A entrada precisa ficar entre zero e o total." };
        }
        return { ok: true, terms: { type: "DOWN_PAYMENT", downPercent: pct, restDueDate } };
      }
      const cents = parseMoneyToCents(draft.downValue);
      // Campo preenchido que não vira número: o problema é o formato, não a falta do valor.
      if (cents === null && draft.downValue.trim()) {
        return { ok: false, message: "Valor da entrada inválido. Use o formato 150,00." };
      }
      if (cents === null || cents <= 0)
        return { ok: false, message: "Informe o valor da entrada." };
      if (totalCents > 0 && cents >= totalCents) {
        return { ok: false, message: "A entrada precisa ser menor que o total." };
      }
      return { ok: true, terms: { type: "DOWN_PAYMENT", downCents: cents, restDueDate } };
    }
  }
}

/* ------------------------------------------------------------------ linha da lista */

/** "2/3", "Ajuste", "Crédito", "Cartão 10x" ou "" (cobrança única). */
export function installmentText(row: Receivable): string {
  if (row.kind === "ADJUSTMENT") return "Ajuste";
  if (row.kind === "CREDIT") return "Crédito";
  if (row.cardInstallments) return `Cartão ${row.cardInstallments}x`;
  if (row.installmentCount > 1) return `${row.installment}/${row.installmentCount}`;
  return "";
}

/**
 * Descrição sem repetir o que a linha já mostra ao lado (o código da origem e a parcela):
 * "OS-00012 · Parcela 2/3" -> ""; "Mensalidade 12/2026 · CT-0001 Preventiva" ->
 * "Mensalidade 12/2026 · Preventiva". A avulsa fica como a pessoa escreveu.
 */
export function rowDescription(row: Receivable): string {
  const code = row.origin.code;
  if (!code) return row.description;
  const part = `Parcela ${row.installment}/${row.installmentCount}`;
  return row.description
    .split(" · ")
    .map((text) => (text.startsWith(`${code} `) ? text.slice(code.length + 1) : text))
    .filter((text) => text !== code && text !== part)
    .join(" · ");
}

/** Texto do vencimento ou do pagamento da linha. */
export function dueText(row: Receivable, today = todayKey()): string {
  if (row.status === "PAID" && row.paidAt) return `Paga em ${formatDay(row.paidAt)}`;
  if (row.status === "CANCELED") return "Cancelada";
  if (row.amountCents < 0) return "Crédito ao cliente";
  if (!row.dueDate) {
    const days = row.dueAfterCompletionDays ?? 0;
    return days > 0 ? `${days} dias após a conclusão` : "Vence na conclusão";
  }
  if (row.dueDate === today) return "Vence hoje";
  return row.dueDate < today
    ? `Venceu em ${formatDay(row.dueDate)}`
    : `Vence em ${formatDay(row.dueDate)}`;
}

/** Link da origem (OS ou contrato). Contrato só para quem vê contratos. */
export function originHref(row: Receivable, canSeeContracts: boolean): string | null {
  if (row.origin.type === "WORK_ORDER") return `/os/${encodeURIComponent(row.origin.id)}`;
  if (row.origin.type === "CONTRACT" && canSeeContracts) {
    return `/contratos/${encodeURIComponent(row.origin.id)}`;
  }
  return null;
}

/** "/api/v1/finance?tab=overdue&page=1&..." */
export function financePath(params: {
  tab: FinanceTab;
  page: number;
  pageSize?: number;
  search?: string;
  from?: string;
  to?: string;
  customerId?: string;
  source?: ReceivableSource | "";
}): string {
  const query = new URLSearchParams({
    tab: params.tab,
    page: String(params.page),
    pageSize: String(params.pageSize ?? 20),
  });
  const search = params.search?.trim();
  if (search) query.set("search", search);
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.customerId) query.set("customerId", params.customerId);
  if (params.source) query.set("source", params.source);
  return `/api/v1/finance?${query.toString()}`;
}

/** Aba pedida na URL (?aba=vencidas, do aviso do sino) -> aba da tela. */
export function tabFromQuery(value: string | null): FinanceTab {
  if (value === "vencidas" || value === "overdue") return "overdue";
  if (value === "pagas" || value === "paid") return "paid";
  return "upcoming";
}

/* ------------------------------------------------------------------ API */

const id = (value: string) => encodeURIComponent(value);

export const financeApi = {
  settle: (
    receivableId: string,
    body: { paymentMethod: PaymentMethod; paidAt?: string; notes?: string | null },
  ) =>
    apiFetch<Receivable>(`/api/v1/finance/receivables/${id(receivableId)}/settle`, {
      method: "POST",
      body,
    }),
  unsettle: (receivableId: string) =>
    apiFetch<Receivable>(`/api/v1/finance/receivables/${id(receivableId)}/unsettle`, {
      method: "POST",
      body: {},
    }),
  create: (body: {
    customerId: string;
    description: string;
    amountCents: number;
    dueDate: string;
    notes?: string | null;
  }) => apiFetch<Receivable>("/api/v1/finance/receivables", { method: "POST", body }),
  cancel: (receivableId: string) =>
    apiFetch<Receivable>(`/api/v1/finance/receivables/${id(receivableId)}/cancel`, {
      method: "POST",
      body: {},
    }),
  workOrderPath: (workOrderId: string) => `/api/v1/finance/work-orders/${id(workOrderId)}`,
  setTerms: (workOrderId: string, paymentTerms: PaymentTerms) =>
    apiFetch<WorkOrderBilling>(`/api/v1/finance/work-orders/${id(workOrderId)}/terms`, {
      method: "PUT",
      body: { paymentTerms },
    }),
};
