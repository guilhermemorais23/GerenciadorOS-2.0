// Datas "só o dia" (sem hora), usadas na data do atendimento da OS (Fase F).
// Guardadas em texto "AAAA-MM-DD": o dia não muda com o fuso de quem olha (uma data com hora
// à meia-noite viraria o dia anterior no fuso de Brasília).
import { z } from "zod";

/** Fuso padrão das empresas (Brasília, UTC-3), em minutos em relação ao UTC. */
export const DEFAULT_UTC_OFFSET_MINUTES = -180;

/** "2026-12-10" -> true se for um dia que existe no calendário (2000 a 2100). */
export function isValidDayKey(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 2000 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Campo "dia" da API: "AAAA-MM-DD" válido. */
export const dayKeySchema = z
  .string({ error: "Informe a data no formato AAAA-MM-DD." })
  .trim()
  .refine(isValidDayKey, "Data inválida.");

/** Dia local ("AAAA-MM-DD") de um instante, dado o fuso em minutos (Brasília = -180). */
export function localDayKey(date: Date, utcOffsetMinutes = DEFAULT_UTC_OFFSET_MINUTES): string {
  return new Date(date.getTime() + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}
