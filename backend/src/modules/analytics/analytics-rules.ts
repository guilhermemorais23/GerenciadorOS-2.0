// Regras puras dos Relatórios (Fase G), sem banco: período em dias locais, agrupamento por
// dia ou por mês e as contas (médias, ranking). Testadas em tests/analytics.test.ts.
import { localDayKey } from "../../shared/day.js";
import { addDays, daysBetween } from "../contracts/contract-rules.js";

/** Período máximo de um relatório: 1 ano (e um pouco, para "este ano" bissexto). */
export const MAX_RANGE_DAYS = 366;
/** Até 62 dias o gráfico agrupa por dia; acima disso, por mês. */
export const DAILY_MAX_DAYS = 62;
/** Teto de linhas lidas por consulta (protege o servidor em empresas muito grandes). */
export const MAX_ROWS = 20_000;
/** Linhas nos rankings (serviços, técnicos, equipamentos). */
export const TOP_LIMIT = 10;

/**
 * Período "AAAA-MM-DD" a "AAAA-MM-DD" (inclusive) -> instantes UTC [início, fim) no fuso da
 * empresa. Ex.: Brasília (-180): 2026-12-01 começa 2026-12-01T03:00Z.
 */
export function rangeInstants(from: string, to: string, utcOffsetMinutes: number) {
  const start = new Date(`${from}T00:00:00.000Z`).getTime() - utcOffsetMinutes * 60_000;
  const end = new Date(`${addDays(to, 1)}T00:00:00.000Z`).getTime() - utcOffsetMinutes * 60_000;
  return { gte: new Date(start), lt: new Date(end) };
}

/** "day" até 62 dias; "month" acima disso. */
export function bucketSize(from: string, to: string): "day" | "month" {
  return daysBetween(from, to) + 1 <= DAILY_MAX_DAYS ? "day" : "month";
}

/** Todas as chaves do período, em ordem ("2026-12-01"... ou "2026-01", "2026-02"...). */
export function bucketKeys(from: string, to: string, size: "day" | "month"): string[] {
  const keys: string[] = [];
  if (size === "day") {
    for (let day = from; day <= to; day = addDays(day, 1)) keys.push(day);
    return keys;
  }
  let month = from.slice(0, 7);
  const last = to.slice(0, 7);
  while (month <= last) {
    keys.push(month);
    const [y, m] = month.split("-").map(Number) as [number, number];
    month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return keys;
}

/** Chave do balde de um instante (dia ou mês local). */
export function bucketOf(date: Date, size: "day" | "month", utcOffsetMinutes: number): string {
  const day = localDayKey(date, utcOffsetMinutes);
  return size === "day" ? day : day.slice(0, 7);
}

/** Série de abertas x concluídas por balde (baldes vazios entram com zero). */
export function volumeSeries(
  keys: string[],
  opened: string[],
  completed: string[],
): { key: string; opened: number; completed: number }[] {
  const map = new Map(keys.map((k) => [k, { key: k, opened: 0, completed: 0 }]));
  for (const k of opened) {
    const row = map.get(k);
    if (row) row.opened += 1;
  }
  for (const k of completed) {
    const row = map.get(k);
    if (row) row.completed += 1;
  }
  return [...map.values()];
}

/** Média inteira (arredonda); lista vazia -> null. */
export function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((s, v) => s + v, 0) / values.length);
}

/** Ordena do maior para o menor (empate: nome) e corta no TOP_LIMIT. */
export function top<T extends { name: string }>(rows: T[], by: (row: T) => number): T[] {
  return [...rows]
    .sort((a, b) => by(b) - by(a) || a.name.localeCompare(b.name, "pt-BR"))
    .slice(0, TOP_LIMIT);
}
