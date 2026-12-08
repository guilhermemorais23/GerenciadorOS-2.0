// Regras puras dos contratos de manutenção (Fase G), sem banco: código CT-0001, situação
// calculada pelas datas e o calendário das preventivas. Testadas em tests/contracts.test.ts.
//
// Decisões do coordenador (fáceis de mudar aqui, num lugar só):
// - "Vencendo" = faltam CONTRACT_EXPIRING_DAYS dias ou menos para o fim da vigência.
// - "Preventivas a gerar" = próxima preventiva vencida ou nos próximos PREVENTIVE_WINDOW_DAYS.
// - A preventiva N cai em início + N x periodicidade (contado sempre a partir do início, para
//   não "escorregar" o dia: 31/01 + 1 mês = 28/02, + 2 meses = 31/03).

export const CONTRACT_FREQUENCIES = [
  "MONTHLY",
  "BIMONTHLY",
  "QUARTERLY",
  "SEMIANNUAL",
  "ANNUAL",
] as const;
export type ContractFrequency = (typeof CONTRACT_FREQUENCIES)[number];

/** Meses entre uma preventiva e a seguinte. */
export const FREQUENCY_MONTHS: Record<ContractFrequency, number> = {
  MONTHLY: 1,
  BIMONTHLY: 2,
  QUARTERLY: 3,
  SEMIANNUAL: 6,
  ANNUAL: 12,
};

export const FREQUENCY_LABELS: Record<ContractFrequency, string> = {
  MONTHLY: "Mensal",
  BIMONTHLY: "Bimestral",
  QUARTERLY: "Trimestral",
  SEMIANNUAL: "Semestral",
  ANNUAL: "Anual",
};

/** Situação calculada (não é gravada). */
export const CONTRACT_SITUATIONS = ["ACTIVE", "EXPIRING", "EXPIRED", "CANCELED"] as const;
export type ContractSituation = (typeof CONTRACT_SITUATIONS)[number];

export const CONTRACT_SITUATION_LABELS: Record<ContractSituation, string> = {
  ACTIVE: "Ativo",
  EXPIRING: "Vencendo",
  EXPIRED: "Vencido",
  CANCELED: "Cancelado",
};

/** Vencendo: faltam 30 dias ou menos. */
export const CONTRACT_EXPIRING_DAYS = 30;
/** Preventivas a gerar: vencidas ou nos próximos 7 dias. */
export const PREVENTIVE_WINDOW_DAYS = 7;
/** Teto de preventivas por contrato (10 anos mensais): protege os laços de cálculo. */
export const MAX_PREVENTIVES = 600;

export const CONTRACT_LIMITS = {
  title: 120,
  notes: 1000,
  cancelReason: 500,
  /** Vigência máxima: 10 anos. */
  maxYears: 10,
  maxMonthlyCents: 100_000_000, // R$ 1.000.000,00 por mês
} as const;

/** 7 -> "CT-0007". */
export function formatContractNumber(number: number): string {
  return `CT-${String(number).padStart(4, "0")}`;
}

/** "CT-0007", "ct 7" ou "CT7" -> 7. Outro texto -> null. */
export function parseContractNumber(text: string): number | null {
  const match = /^ct[\s-]*0*(\d{1,9})$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}

/* ------------------------------------------------------------------ datas "AAAA-MM-DD" */

function parts(day: string) {
  return { y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)) };
}

function toKey(y: number, m: number, d: number) {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Soma meses mantendo o dia; se o mês não tem o dia (31/02), usa o último dia do mês. */
export function addMonths(day: string, months: number): string {
  const { y, m, d } = parts(day);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return toKey(year, month, Math.min(d, last));
}

/** Soma dias. */
export function addDays(day: string, days: number): string {
  const { y, m, d } = parts(day);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Dias de `from` até `to` (negativo se `to` já passou). */
export function daysBetween(from: string, to: string): number {
  const a = parts(from);
  const b = parts(to);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

/* ------------------------------------------------------------------ situação */

/**
 * Situação do contrato no dia `today` (dia local da empresa):
 * - cancelado vale sempre;
 * - depois do fim -> Vencido;
 * - faltando 30 dias ou menos (inclusive o último dia) -> Vencendo;
 * - senão -> Ativo (também antes do início: o contrato já está assinado).
 */
export function contractSituation(
  contract: { endDate: string; canceledAt: Date | string | null },
  today: string,
): ContractSituation {
  if (contract.canceledAt) return "CANCELED";
  if (contract.endDate < today) return "EXPIRED";
  if (daysBetween(today, contract.endDate) <= CONTRACT_EXPIRING_DAYS) return "EXPIRING";
  return "ACTIVE";
}

/* ------------------------------------------------------------------ preventivas */

/** Dia da preventiva número `index` (0 = a do início do contrato). */
export function preventiveDate(startDate: string, frequency: ContractFrequency, index: number) {
  return addMonths(startDate, index * FREQUENCY_MONTHS[frequency]);
}

/** Todos os dias de preventiva dentro da vigência (com teto). */
export function preventiveSchedule(c: {
  startDate: string;
  endDate: string;
  frequency: ContractFrequency;
}): string[] {
  const days: string[] = [];
  for (let i = 0; i < MAX_PREVENTIVES; i++) {
    const day = preventiveDate(c.startDate, c.frequency, i);
    if (day > c.endDate) break;
    days.push(day);
  }
  return days;
}

/**
 * Próxima preventiva: a primeira do calendário DEPOIS da última gerada (o "período" da
 * última OS de preventiva). Sem nenhuma gerada: a do início. Fora da vigência ou contrato
 * cancelado: null (não há próxima).
 */
export function nextPreventive(
  c: {
    startDate: string;
    endDate: string;
    frequency: ContractFrequency;
    canceledAt: Date | string | null;
  },
  lastGeneratedPeriod: string | null,
): string | null {
  if (c.canceledAt) return null;
  for (const day of preventiveSchedule(c)) {
    if (!lastGeneratedPeriod || day > lastGeneratedPeriod) return day;
  }
  return null;
}

/**
 * A preventiva entra em "Preventivas a gerar"? Vencida ou nos próximos 7 dias, e o contrato
 * não pode estar cancelado nem vencido.
 */
export function isPreventiveDue(
  next: string | null,
  situation: ContractSituation,
  today: string,
): boolean {
  if (!next || situation === "CANCELED" || situation === "EXPIRED") return false;
  return next <= addDays(today, PREVENTIVE_WINDOW_DAYS);
}

/** Meses cheios da vigência (para o "total do contrato"): 01/01 a 31/12 = 12 meses. */
export function contractMonths(startDate: string, endDate: string): number {
  if (endDate < startDate) return 0;
  const a = parts(startDate);
  const b = parts(addDays(endDate, 1)); // o dia seguinte ao fim fecha o último mês
  let months = (b.y - a.y) * 12 + (b.m - a.m);
  if (b.d < a.d) months -= 1;
  return Math.max(1, months);
}
