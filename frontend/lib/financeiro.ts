/**
 * Financeiro (Fase F): valores a receber (OS aprovadas e não pagas) e recebidos (pagas), vindos
 * da API. Tipos, rótulos, caminho da lista e a chamada de "marcar como pago".
 * Só a gestão e o papel Financeiro veem (finance:read); o técnico não.
 */
import { apiFetch } from "./api";
import type { PaymentMethod, PaymentStatus } from "./relatorio";
import type { WorkOrderStatus } from "./ordens";

export type FinanceView = "receivable" | "received";

export type FinanceRow = {
  id: string;
  number: number;
  /** "OS-00012" */
  code: string;
  title: string;
  status: WorkOrderStatus;
  totalCents: number;
  paymentStatus: PaymentStatus | null;
  paymentMethod: PaymentMethod | null;
  paidAt: string | null;
  completedAt: string | null;
  createdAt: string;
  customer: { id: string; name: string };
  /** Orçamento de origem (null = OS aberta direto). */
  quote: { id: string; code: string } | null;
};

export type FinanceTotals = Record<FinanceView, { count: number; totalCents: number }>;

export type FinanceList = {
  data: FinanceRow[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
  totals: FinanceTotals;
  permissions: { canMarkPaid: boolean };
};

export const FINANCE_TABS: { value: FinanceView; label: string }[] = [
  { value: "receivable", label: "A receber" },
  { value: "received", label: "Recebidos" },
];

/** "/api/v1/finance?view=received&page=1&pageSize=20&search=..." */
export function financePath(params: {
  view: FinanceView;
  page: number;
  pageSize?: number;
  search?: string;
}): string {
  const query = new URLSearchParams({
    view: params.view,
    page: String(params.page),
    pageSize: String(params.pageSize ?? 20),
  });
  const search = params.search?.trim();
  if (search) query.set("search", search);
  return `/api/v1/finance?${query.toString()}`;
}

/**
 * Situação mostrada na linha: "Pago" ou "A receber". OS cancelada não aparece no financeiro.
 * Concluída e ainda não paga ganha o destaque "Concluída, a receber".
 */
export function financeSituation(row: Pick<FinanceRow, "paymentStatus" | "status">): {
  label: string;
  tone: "green" | "amber" | "blue";
} {
  if (row.paymentStatus === "PAID") return { label: "Pago", tone: "green" };
  if (row.status === "COMPLETED") return { label: "Concluída, a receber", tone: "amber" };
  return { label: "A receber", tone: "blue" };
}

/** Porcentagem já recebida do total (recebido / (recebido + a receber)), 0 a 100. */
export function receivedShare(totals: FinanceTotals): number {
  const all = totals.received.totalCents + totals.receivable.totalCents;
  return all > 0 ? Math.round((totals.received.totalCents / all) * 100) : 0;
}

export const financeApi = {
  /** Marca a OS como paga (com a forma, opcional) ou desfaz. */
  setPayment: (id: string, body: { paid: boolean; paymentMethod?: PaymentMethod | null }) =>
    apiFetch<FinanceRow>(`/api/v1/finance/work-orders/${encodeURIComponent(id)}/payment`, {
      method: "POST",
      body,
    }),
};
