/**
 * Contratos de manutenção (Fase G): tipos da API, rótulos, chamadas e regras puras
 * (validação do formulário, datas da vigência, preventivas). As telas só montam a interface;
 * o que é regra mora aqui para ser testado em tests/contratos.test.ts.
 * Quem decide de verdade é sempre o servidor (situação, próxima preventiva, total) — aqui é
 * conforto (avisar antes de enviar) e formatação.
 *
 * Datas sem hora ("AAAA-MM-DD") são tratadas como texto: as contas de dias e meses usam só
 * os números do dia (Date.UTC), então nada muda com o fuso de quem olha.
 */
import { apiFetch } from "./api";
import type { FieldErrors, Paginated } from "./cadastros";
import type { EquipmentRef } from "./equipamentos";
import type { ReceivableSituation } from "./financeiro";
import { parseMoneyToCents } from "./format";
import { formatDayShort, isValidDayKey, type WorkOrderStatus } from "./ordens";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API (base /api/v1/contracts)
 * -------------------------------------------------------------------------------------- */

export type ContractSituation = "ACTIVE" | "EXPIRING" | "EXPIRED" | "CANCELED";
export type ContractFrequency = "MONTHLY" | "BIMONTHLY" | "QUARTERLY" | "SEMIANNUAL" | "ANNUAL";

export type ContractRow = {
  id: string;
  number: number;
  /** "CT-0001" */
  code: string;
  title: string;
  startDate: string;
  endDate: string;
  monthlyCents: number;
  frequency: ContractFrequency;
  /** Dia do vencimento da mensalidade (1 a 28). */
  billingDay: number;
  /** Lança a mensalidade sozinho no Financeiro. */
  generateMonthly: boolean;
  canceledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: string; name: string; archivedAt: string | null };
  service: { id: string; name: string; archivedAt: string | null };
  /** Calculada pelo servidor no dia de hoje. */
  situation: ContractSituation;
  /** Meses cheios da vigência. */
  months: number;
  /** months x monthlyCents. */
  totalCents: number;
  /** Período ("AAAA-MM-DD") da última preventiva gerada. */
  lastPreventive: string | null;
  /** Próxima preventiva a gerar; null = não há (fim da vigência ou cancelado). */
  nextPreventive: string | null;
  /** A próxima preventiva já pode ser gerada (atrasada ou nos próximos 7 dias). */
  preventiveDue: boolean;
  equipmentCount: number;
  workOrderCount: number;
};

export type ContractList = Paginated<ContractRow>;

/** GET /contracts/preventives — o topo da tela de contratos. */
export type PreventivesResponse = {
  /** Dia de hoje para o servidor ("AAAA-MM-DD"). */
  today: string;
  windowDays: number;
  /** Contratos com preventiva a gerar, mais antigos primeiro. */
  due: ContractRow[];
  summary: { active: number; expiring: number; monthlyCents: number };
};

export type ContractWorkOrder = {
  id: string;
  code: string;
  title: string;
  status: WorkOrderStatus;
  scheduledDate: string | null;
  completedAt: string | null;
  /** Dia da preventiva que a OS atende ("AAAA-MM-DD"). */
  period: string | null;
};

/** Mensalidade lançada no Financeiro (uma por mês, "competence" = "AAAA-MM"). */
export type ContractFee = {
  id: string;
  competence: string | null;
  dueDate: string | null;
  amountCents: number;
  status: "OPEN" | "PAID" | "CANCELED";
  paidAt: string | null;
  paymentMethod: string | null;
  /** Calculada pelo servidor (vencida = passou do dia em Brasília). */
  situation: ReceivableSituation;
};

export type ContractDetail = Omit<ContractRow, "customer"> & {
  /** Só para quem tem contracts:write. */
  notes?: string | null;
  customer: { id: string; name: string; address: string | null; archived: boolean };
  equipment: EquipmentRef[];
  /** Todas as preventivas da vigência. */
  schedule: string[];
  workOrders: ContractWorkOrder[];
  /** Mensalidades, da mais nova para a mais antiga. Null = sem acesso ao Financeiro. */
  fees: ContractFee[] | null;
  permissions: { canEdit: boolean; canCancel: boolean; canGenerate: boolean };
};

/** Resposta do "Gerar OS": 201 (criou) e 200 (já existia) têm o mesmo formato. */
export type GenerateResult = {
  created: boolean;
  workOrder: { id: string; code: string; period: string };
};

/** Corpo do POST/PATCH. */
export type ContractInput = {
  customerId: string;
  title: string;
  startDate: string;
  endDate: string;
  monthlyCents: number;
  frequency: ContractFrequency;
  serviceId: string;
  equipmentIds?: string[];
  notes: string;
  billingDay: number;
  generateMonthly: boolean;
};

/* ----------------------------------------------------------------------------------------
 * Rótulos
 * -------------------------------------------------------------------------------------- */

export const CONTRACT_SITUATION_LABELS: Record<ContractSituation, string> = {
  ACTIVE: "Ativo",
  EXPIRING: "Vencendo",
  EXPIRED: "Vencido",
  CANCELED: "Cancelado",
};

/** Ativo verde, Vencendo âmbar, Vencido vermelho, Cancelado cinza. */
export const CONTRACT_SITUATION_TONES: Record<
  ContractSituation,
  "green" | "amber" | "red" | "gray"
> = {
  ACTIVE: "green",
  EXPIRING: "amber",
  EXPIRED: "red",
  CANCELED: "gray",
};

export const CONTRACT_FREQUENCIES: ContractFrequency[] = [
  "MONTHLY",
  "BIMONTHLY",
  "QUARTERLY",
  "SEMIANNUAL",
  "ANNUAL",
];

export const FREQUENCY_LABELS: Record<ContractFrequency, string> = {
  MONTHLY: "Mensal",
  BIMONTHLY: "Bimestral",
  QUARTERLY: "Trimestral",
  SEMIANNUAL: "Semestral",
  ANNUAL: "Anual",
};

/** Abas da lista: Todos + as quatro situações. */
export const CONTRACT_TABS: { value: "" | ContractSituation; label: string }[] = [
  { value: "", label: "Todos" },
  { value: "ACTIVE", label: "Ativos" },
  { value: "EXPIRING", label: "Vencendo" },
  { value: "EXPIRED", label: "Vencidos" },
  { value: "CANCELED", label: "Cancelados" },
];

/** Sugestão do título (a pessoa pode digitar outro). */
export const CONTRACT_TITLE_SUGGESTIONS = [
  "Manutenção preventiva",
  "Manutenção preventiva e corretiva",
  "Limpeza e higienização de ar-condicionado",
  "PMOC — Plano de manutenção, operação e controle",
];

/** Limites (iguais aos do servidor). */
export const CONTRACT_LIMITS = {
  title: 120,
  notes: 1000,
  cancelReasonMin: 3,
  cancelReason: 500,
  maxYears: 10,
  maxMonthlyCents: 100_000_000,
  billingDayMax: 28,
} as const;

/* ----------------------------------------------------------------------------------------
 * Chamadas da API
 * -------------------------------------------------------------------------------------- */

const BASE = "/api/v1/contracts";

export const contractPath = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
export const PREVENTIVES_PATH = `${BASE}/preventives`;

/** "/api/v1/contracts?page=1&pageSize=20&situation=ACTIVE&search=..." só com o que foi usado. */
export function contractListPath(params: {
  page: number;
  pageSize?: number;
  search?: string;
  situation?: "" | ContractSituation;
  customerId?: string;
}): string {
  const query = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize ?? 20),
  });
  const search = params.search?.trim();
  if (search) query.set("search", search);
  if (params.situation) query.set("situation", params.situation);
  if (params.customerId) query.set("customerId", params.customerId);
  return `${BASE}?${query.toString()}`;
}

export const contractsApi = {
  create: (body: ContractInput) => apiFetch<ContractDetail>(BASE, { method: "POST", body }),
  update: (id: string, body: Partial<ContractInput>) =>
    apiFetch<ContractDetail>(contractPath(id), { method: "PATCH", body }),
  cancel: (id: string, reason: string) =>
    apiFetch<ContractDetail>(`${contractPath(id)}/cancel`, {
      method: "POST",
      body: { reason: reason.trim() },
    }),
  /** Gera a OS da preventiva do período mostrado. Repetir não cria outra (idempotente). */
  generate: (id: string, period: string) =>
    apiFetch<GenerateResult>(`${contractPath(id)}/generate`, {
      method: "POST",
      body: { period },
    }),
};

/* ----------------------------------------------------------------------------------------
 * Datas "AAAA-MM-DD" (texto, sem fuso)
 * -------------------------------------------------------------------------------------- */

function parts(day: string) {
  return { y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)) };
}

const key = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Soma meses mantendo o dia; se o mês não tem o dia (31/02), usa o último (igual ao servidor). */
export function addMonthsToDay(day: string, months: number): string {
  const { y, m, d } = parts(day);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return key(year, month, Math.min(d, last));
}

/** Dias de `from` até `to` (negativo se `to` vem antes). */
export function daysBetween(from: string, to: string): number {
  const a = parts(from);
  const b = parts(to);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

/**
 * Meses cheios da vigência (prévia do "total do contrato" no formulário; igual ao servidor):
 * 01/01 a 31/12 = 12 meses. Fim antes do início = 0; vigência curta conta 1 mês.
 */
export function contractMonths(startDate: string, endDate: string): number {
  if (endDate < startDate) return 0;
  const a = parts(startDate);
  const next = parts(addDaysToDay(endDate, 1)); // o dia seguinte ao fim fecha o último mês
  let months = (next.y - a.y) * 12 + (next.m - a.m);
  if (next.d < a.d) months -= 1;
  return Math.max(1, months);
}

/** Soma dias a "AAAA-MM-DD". */
export function addDaysToDay(day: string, days: number): string {
  const { y, m, d } = parts(day);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "01/01/2026 a 31/12/2026". */
export function formatPeriodRange(start: string, end: string): string {
  return `${formatDayShort(start)} a ${formatDayShort(end)}`;
}

/** "1 mês", "12 meses". */
export function formatMonths(months: number): string {
  return months === 1 ? "1 mês" : `${months} meses`;
}

/**
 * Quando é a preventiva em relação a hoje: "Atrasada há 3 dias", "Hoje", "Amanhã",
 * "Em 5 dias". `late` = já passou do dia.
 */
export function preventiveWhen(day: string, today: string): { label: string; late: boolean } {
  const diff = daysBetween(today, day);
  if (diff < 0) {
    const n = -diff;
    return { label: `Atrasada há ${n} ${n === 1 ? "dia" : "dias"}`, late: true };
  }
  if (diff === 0) return { label: "Hoje", late: false };
  if (diff === 1) return { label: "Amanhã", late: false };
  return { label: `Em ${diff} dias`, late: false };
}

export type ScheduleState = "generated" | "next" | "skipped" | "future";

/**
 * Calendário das preventivas para a tela: cada dia com a OS gerada (pelo período) e a
 * situação: "generated" (tem OS), "next" (a próxima a gerar), "skipped" (passou sem OS,
 * antes da próxima) e "future" (depois da próxima).
 */
export function scheduleRows(
  schedule: readonly string[],
  workOrders: readonly ContractWorkOrder[],
  nextPreventive: string | null,
): { day: string; state: ScheduleState; workOrder: ContractWorkOrder | null }[] {
  const byPeriod = new Map<string, ContractWorkOrder>();
  for (const wo of workOrders)
    if (wo.period && !byPeriod.has(wo.period)) byPeriod.set(wo.period, wo);
  return schedule.map((day) => {
    const workOrder = byPeriod.get(day) ?? null;
    let state: ScheduleState;
    if (workOrder) state = "generated";
    else if (day === nextPreventive) state = "next";
    else if (nextPreventive === null || day < nextPreventive) state = "skipped";
    else state = "future";
    return { day, state, workOrder };
  });
}

/** Aviso do "Gerar OS" (201 e 200 iguais para a pessoa: a OS existe e dá para abrir). */
export function generatedMessage(result: GenerateResult): string {
  return result.created
    ? `${result.workOrder.code} criada`
    : `${result.workOrder.code} criada (já existia)`;
}

/* ----------------------------------------------------------------------------------------
 * Formulário
 * -------------------------------------------------------------------------------------- */

export type ContractFormValues = {
  customerId: string;
  title: string;
  equipmentIds: string[];
  startDate: string;
  endDate: string;
  /** Valor mensal como a pessoa digitou ("1.250,00"). */
  monthly: string;
  frequency: ContractFrequency | "";
  serviceId: string;
  notes: string;
  /** Dia do vencimento como a pessoa digitou ("10"). */
  billingDay: string;
  generateMonthly: boolean;
};

/** Valores iniciais (edição: centavos -> "1.250,00"). */
export function contractFormValues(contract?: ContractDetail): ContractFormValues {
  return {
    customerId: contract?.customer.id ?? "",
    title: contract?.title ?? "",
    equipmentIds: contract?.equipment.map((e) => e.id) ?? [],
    startDate: contract?.startDate ?? "",
    endDate: contract?.endDate ?? "",
    monthly: contract ? centsToText(contract.monthlyCents) : "",
    frequency: contract?.frequency ?? "",
    serviceId: contract?.service.id ?? "",
    notes: contract?.notes ?? "",
    // Padrão: vence dia 10 e lança sozinho (igual ao servidor).
    billingDay: String(contract?.billingDay ?? 10),
    generateMonthly: contract?.generateMonthly ?? true,
  };
}

/** 125000 -> "1.250,00" (sem o "R$", para o campo). */
export function centsToText(cents: number): string {
  const reais = Math.floor(Math.abs(cents) / 100);
  const rest = String(Math.abs(cents) % 100).padStart(2, "0");
  return `${String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${rest}`;
}

/** Vigência: datas válidas, fim >= início e no máximo 10 anos. Vazio = tudo certo. */
export function periodErrors(start: string, end: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!start) errors.startDate = "Informe o início da vigência.";
  else if (!isValidDayKey(start)) errors.startDate = "Data inválida.";
  if (!end) errors.endDate = "Informe o fim da vigência.";
  else if (!isValidDayKey(end)) errors.endDate = "Data inválida.";
  if (errors.startDate || errors.endDate) return errors;
  if (end < start) errors.endDate = "O fim da vigência precisa ser depois do início.";
  else if (end > addMonthsToDay(start, CONTRACT_LIMITS.maxYears * 12)) {
    errors.endDate = `A vigência vai até ${CONTRACT_LIMITS.maxYears} anos.`;
  }
  return errors;
}

/**
 * Valida e converte para o corpo da API. Chaves dos erros = nomes da API (monthlyCents etc.),
 * para casar com os erros do servidor. O valor mensal é obrigatório (R$ 0,00 vale).
 */
export function validateContract(
  values: ContractFormValues,
): { ok: true; input: ContractInput } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (!values.customerId) errors.customerId = "Escolha o cliente.";
  const title = values.title.trim();
  if (!title) errors.title = "Informe o título do contrato.";
  else if (title.length < 2 || title.length > CONTRACT_LIMITS.title) {
    errors.title = `Use de 2 a ${CONTRACT_LIMITS.title} caracteres.`;
  }
  Object.assign(errors, periodErrors(values.startDate.trim(), values.endDate.trim()));

  let cents: number | null = null;
  if (!values.monthly.trim()) errors.monthlyCents = "Informe o valor mensal (pode ser 0,00).";
  else {
    cents = parseMoneyToCents(values.monthly);
    if (cents === null || cents < 0) errors.monthlyCents = "Valor inválido. Use o formato 350,00.";
    else if (cents > CONTRACT_LIMITS.maxMonthlyCents) {
      errors.monthlyCents = "O valor máximo é R$ 1.000.000,00 por mês.";
    }
  }
  if (!values.frequency) errors.frequency = "Escolha a periodicidade.";
  if (!values.serviceId) errors.serviceId = "Escolha o serviço da preventiva.";
  if (values.notes.trim().length > CONTRACT_LIMITS.notes) {
    errors.notes = `Use no máximo ${CONTRACT_LIMITS.notes} caracteres.`;
  }
  // O dia vai até 28 porque existe em todos os meses (fevereiro inclusive).
  const billingDay = /^\d{1,2}$/.test(values.billingDay.trim()) ? Number(values.billingDay) : 0;
  if (billingDay < 1 || billingDay > CONTRACT_LIMITS.billingDayMax) {
    errors.billingDay = "O dia do vencimento vai de 1 a 28.";
  }
  if (values.equipmentIds.length > 20) errors.equipmentIds = "Marque no máximo 20 equipamentos.";

  if (Object.keys(errors).length > 0 || cents === null || !values.frequency) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    input: {
      customerId: values.customerId,
      title,
      startDate: values.startDate.trim(),
      endDate: values.endDate.trim(),
      monthlyCents: cents,
      frequency: values.frequency,
      serviceId: values.serviceId,
      equipmentIds: [...values.equipmentIds],
      notes: values.notes.trim(),
      billingDay,
      generateMonthly: values.generateMonthly,
    },
  };
}

/** Motivo do cancelamento: obrigatório, 3 a 500 letras. Null = ok. */
export function validateCancelReason(reason: string): string | null {
  const text = reason.trim();
  if (text.length < CONTRACT_LIMITS.cancelReasonMin) {
    return "Explique o motivo em pelo menos 3 letras.";
  }
  if (text.length > CONTRACT_LIMITS.cancelReason) {
    return `Use no máximo ${CONTRACT_LIMITS.cancelReason} caracteres.`;
  }
  return null;
}
