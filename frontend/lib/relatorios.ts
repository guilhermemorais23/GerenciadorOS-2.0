/**
 * Relatórios (Fase G): tipos de GET /api/v1/analytics/overview e as regras PURAS da tela —
 * períodos prontos ("últimos 30 dias", "mês passado"...), validação do período personalizado,
 * formatação (duração "2h30", rótulos do gráfico, escala do eixo) e a montagem do CSV de cada
 * bloco no formato que o Excel em português abre direto (UTF-8 com BOM, separador ";",
 * vírgula decimal). Nada aqui usa React nem rede: é testado em tests/relatorios.test.ts.
 */
import { STATUS_LABELS, dateToLocalDay, isValidDayKey, localDateToDate } from "./ordens";
import type { WorkOrderStatus } from "./ordens";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API
 * -------------------------------------------------------------------------------------- */

export type AnalyticsOverview = {
  period: { from: string; to: string; bucket: "day" | "month" };
  /** Algum bloco bateu no teto de linhas do servidor: os números podem estar incompletos. */
  truncated: boolean;
  /** Uma linha por dia ("2026-12-01") ou por mês ("2026-12"), já em ordem. */
  volume: { key: string; opened: number; completed: number }[];
  totals: { opened: number; completed: number };
  /** OS abertas no período, pelo status de hoje (maior quantidade primeiro). */
  statuses: { status: WorkOrderStatus; count: number }[];
  /** Top 10 serviços das OS concluídas no período. */
  services: { name: string; quantity: number; totalCents: number }[];
  /** Top 10 técnicos (vazio no plano Básico). */
  technicians: { name: string; completed: number; averageMinutes: number | null }[];
  revenue: {
    receivedCents: number;
    receivedCount: number;
    receivableCents: number;
    receivableCount: number;
    /** Inadimplência: em aberto, com vencimento no período e já vencido. */
    overdueCents: number;
    overdueCount: number;
  };
  ticket: { averageCents: number; count: number; totalCents: number };
  equipment: { id: string; code: string; name: string; customerName: string; workOrders: number }[];
  /** Situação de HOJE (não depende do período). */
  contracts: { active: number; expiring: number; monthlyCents: number };
};

/* ----------------------------------------------------------------------------------------
 * Período
 * -------------------------------------------------------------------------------------- */

export type PeriodPreset = "7d" | "30d" | "90d" | "this-month" | "last-month" | "custom";

/** Opções do seletor, na ordem em que aparecem. O padrão é "últimos 30 dias". */
export const PERIOD_OPTIONS: { value: PeriodPreset; label: string }[] = [
  { value: "7d", label: "Últimos 7 dias" },
  { value: "30d", label: "Últimos 30 dias" },
  { value: "90d", label: "Últimos 90 dias" },
  { value: "this-month", label: "Este mês" },
  { value: "last-month", label: "Mês passado" },
  { value: "custom", label: "Personalizado" },
];

export const DEFAULT_PERIOD: PeriodPreset = "30d";

/** Período máximo aceito pelo servidor: 366 dias contando o primeiro e o último. */
export const MAX_RANGE_DAYS = 366;

export type DayRange = { from: string; to: string };

/**
 * Período pronto -> dias locais "AAAA-MM-DD" (inclusive), a partir de `today` (data local).
 * "Últimos 7 dias" = hoje e os 6 dias antes. "Personalizado" devolve os últimos 30 dias
 * (ponto de partida dos dois campos de data).
 */
export function presetRange(preset: PeriodPreset, today: Date): DayRange {
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  const to = dateToLocalDay(new Date(y, m, d));
  switch (preset) {
    case "7d":
      return { from: dateToLocalDay(new Date(y, m, d - 6)), to };
    case "90d":
      return { from: dateToLocalDay(new Date(y, m, d - 89)), to };
    case "this-month":
      return { from: dateToLocalDay(new Date(y, m, 1)), to };
    case "last-month":
      // Dia 0 do mês atual = último dia do mês anterior.
      return {
        from: dateToLocalDay(new Date(y, m - 1, 1)),
        to: dateToLocalDay(new Date(y, m, 0)),
      };
    case "30d":
    case "custom":
    default:
      return { from: dateToLocalDay(new Date(y, m, d - 29)), to };
  }
}

/** Quantos dias o período tem, contando o primeiro e o último ("2026-12-01".."2026-12-01" = 1). */
export function rangeDays(range: DayRange): number {
  const from = localDateToDate(range.from);
  const to = localDateToDate(range.to);
  if (!from || !to) return 0;
  // Date.UTC evita a hora a mais/a menos do horário de verão.
  const utc = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  return Math.round((utc(to) - utc(from)) / 86_400_000) + 1;
}

/** Período personalizado: duas datas válidas, início <= fim e no máximo 1 ano. */
export function validateRange(range: DayRange): string | null {
  if (!range.from || !range.to) return "Escolha a data de início e a de fim.";
  if (!isValidDayKey(range.from) || !isValidDayKey(range.to)) return "Data inválida.";
  if (range.from > range.to) return "A data de fim precisa ser depois da de início.";
  if (rangeDays(range) > MAX_RANGE_DAYS) return "O período pode ter no máximo 1 ano.";
  return null;
}

/**
 * Diferença do fuso do navegador para o UTC, no formato da API (Brasília = -180).
 * getTimezoneOffset() devolve o contrário (+180), por isso o sinal trocado.
 */
export function utcOffsetMinutes(date: Date): number {
  return -date.getTimezoneOffset() || 0;
}

/** "/api/v1/analytics/overview?from=...&to=...&utcOffsetMinutes=-180". */
export function analyticsPath(range: DayRange, offsetMinutes: number): string {
  const query = new URLSearchParams({
    from: range.from,
    to: range.to,
    utcOffsetMinutes: String(offsetMinutes),
  });
  return `/api/v1/analytics/overview?${query.toString()}`;
}

/** "2026-12-01" -> "01/12/2026" (texto do período na tela e no CSV). */
export function formatDayBR(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : day;
}

/** "01/12/2026 a 30/12/2026" (ou só um dia). */
export function formatRangeBR(range: DayRange): string {
  return range.from === range.to
    ? formatDayBR(range.from)
    : `${formatDayBR(range.from)} a ${formatDayBR(range.to)}`;
}

/* ----------------------------------------------------------------------------------------
 * Formatação
 * -------------------------------------------------------------------------------------- */

/** Tempo médio curto: 150 -> "2h30", 120 -> "2h", 45 -> "45min", 0 -> "0min", null -> "—". */
export function formatHoursMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return "—";
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest}min`;
  return rest ? `${hours}h${String(rest).padStart(2, "0")}` : `${hours}h`;
}

/**
 * Número no formato brasileiro, para a tela: 1234 -> "1.234", 1.5 -> "1,5", 2.125 -> "2,125".
 * Até 3 casas (quantidade de material), sem zeros sobrando no fim.
 */
export function formatNumberBR(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  const negative = rounded < 0;
  const [int, dec] = Math.abs(rounded).toString().split(".");
  const grouped = (int ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negative ? "-" : ""}${grouped}${dec ? `,${dec}` : ""}`;
}

const MONTHS_SHORT = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
];

/** Rótulo de uma barra/ponto do gráfico: dia "2026-12-06" -> "06/12"; mês "2026-12" -> "dez/26". */
export function formatBucketLabel(key: string, bucket: "day" | "month"): string {
  if (bucket === "month") {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    return m ? `${MONTHS_SHORT[Number(m[2]) - 1] ?? m[2]}/${m[1]!.slice(2)}` : key;
  }
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(key);
  return m ? `${m[2]}/${m[1]}` : key;
}

/** Rótulo longo (dica do gráfico e CSV): "06/12/2026" ou "dezembro de 2026". */
export function formatBucketLong(key: string, bucket: "day" | "month"): string {
  if (bucket === "month") {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    const names = [
      "janeiro",
      "fevereiro",
      "março",
      "abril",
      "maio",
      "junho",
      "julho",
      "agosto",
      "setembro",
      "outubro",
      "novembro",
      "dezembro",
    ];
    return m ? `${names[Number(m[2]) - 1] ?? m[2]} de ${m[1]}` : key;
  }
  return formatDayBR(key);
}

/**
 * Escala "redonda" do eixo do gráfico: até `count` marcas de 0 até um teto que cobre `max`.
 * Ex.: max 7 -> [0, 2, 4, 6, 8]; max 0 -> [0, 1] (gráfico vazio ainda tem eixo).
 */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((f) => f * power).find((s) => s >= rough) ?? 10 * power;
  // Passo inteiro (o gráfico conta OS): nunca 0,5 OS.
  const intStep = Math.max(1, Math.ceil(step));
  const top = Math.ceil(max / intStep) * intStep;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += intStep) ticks.push(v);
  return ticks;
}

/** Índices dos rótulos do eixo X: até `max` espalhados, sempre com o primeiro e o último. */
export function axisLabelIndexes(length: number, max = 6): number[] {
  if (length <= 0) return [];
  if (length <= max) return Array.from({ length }, (_, i) => i);
  const step = (length - 1) / (max - 1);
  return [...new Set(Array.from({ length: max }, (_, i) => Math.round(i * step)))];
}

/** Parte de `part` em `total` em % inteira (0 quando total é 0). */
export function percent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** O período não tem nada para mostrar (nenhuma OS aberta/concluída nem dinheiro)? */
export function isEmptyOverview(data: AnalyticsOverview): boolean {
  return (
    data.totals.opened === 0 &&
    data.totals.completed === 0 &&
    data.revenue.receivedCount === 0 &&
    data.revenue.receivableCount === 0
  );
}

/* ----------------------------------------------------------------------------------------
 * CSV (Excel em português)
 * -------------------------------------------------------------------------------------- */

/** Valor em dinheiro numa célula do CSV (vai como número "1234,56", sem "R$"). */
export type CsvMoney = { cents: number };
export type CsvCell = string | number | CsvMoney | null | undefined;

/** Marca a célula como dinheiro: money(123456) -> "1234,56" no CSV. */
export const money = (cents: number): CsvMoney => ({ cents });

/**
 * Número para o Excel em português: vírgula decimal e SEM separador de milhar (o Excel lê
 * "1234,56" como número; "1.234,56" às vezes vira texto). Até 3 casas.
 */
export function csvNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded).replace(".", ",");
}

/** Centavos -> "1234,56" (sempre 2 casas). */
export function csvMoney(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  return `${negative ? "-" : ""}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Uma célula do CSV, entre aspas e com as aspas internas dobradas ("" ). Texto que começa
 * com = + - @ ganha um apóstrofo na frente: sem isso o Excel executaria como fórmula
 * (ex.: um cliente chamado "=HIPERLINK(...)") — proteção contra "CSV injection".
 */
function csvCell(cell: CsvCell): string {
  let text: string;
  if (cell === null || cell === undefined) text = "";
  else if (typeof cell === "number") text = csvNumber(cell);
  else if (typeof cell === "object") text = csvMoney(cell.cents);
  else text = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Marca de ordem de bytes do UTF-8: faz o Excel abrir os acentos certos. */
export const CSV_BOM = "﻿";

/** Linhas -> texto CSV completo (BOM + linhas separadas por CRLF, células por ";"). */
export function buildCsv(rows: CsvCell[][]): string {
  return CSV_BOM + rows.map((row) => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

/** Os blocos da tela que podem ser exportados. */
export type ReportBlock =
  | "volume"
  | "status"
  | "servicos"
  | "tecnicos"
  | "faturamento"
  | "equipamentos"
  | "contratos";

/** Nome do arquivo: "relatorio-volume-2026-11-08_a_2026-12-07.csv". */
export function csvFileName(block: ReportBlock, range: DayRange): string {
  return `relatorio-${block}-${range.from}_a_${range.to}.csv`;
}

/** Linhas do CSV de cada bloco (cabeçalho + dados). */
export function reportCsvRows(block: ReportBlock, data: AnalyticsOverview): CsvCell[][] {
  const bucket = data.period.bucket;
  switch (block) {
    case "volume":
      return [
        [bucket === "day" ? "Dia" : "Mês", "OS abertas", "OS concluídas"],
        ...data.volume.map((v) => [formatBucketLong(v.key, bucket), v.opened, v.completed]),
        ["Total", data.totals.opened, data.totals.completed],
      ];
    case "status": {
      const total = data.statuses.reduce((sum, s) => sum + s.count, 0);
      return [
        ["Status", "OS", "% do total"],
        ...data.statuses.map((s) => [
          STATUS_LABELS[s.status] ?? s.status,
          s.count,
          percent(s.count, total),
        ]),
      ];
    }
    case "servicos":
      return [
        ["Serviço", "Quantidade", "Valor (R$)"],
        ...data.services.map((s) => [s.name, s.quantity, money(s.totalCents)]),
      ];
    case "tecnicos":
      return [
        ["Técnico", "OS concluídas", "Tempo médio (minutos)", "Tempo médio"],
        ...data.technicians.map((t) => [
          t.name,
          t.completed,
          t.averageMinutes,
          formatHoursMinutes(t.averageMinutes),
        ]),
      ];
    case "faturamento":
      return [
        ["Indicador", "Quantidade", "Valor (R$)"],
        ["Recebido", data.revenue.receivedCount, money(data.revenue.receivedCents)],
        ["A receber", data.revenue.receivableCount, money(data.revenue.receivableCents)],
        [
          "Inadimplência (vencido em aberto)",
          data.revenue.overdueCount,
          money(data.revenue.overdueCents),
        ],
        ["Ticket médio (vendas pagas)", data.ticket.count, money(data.ticket.averageCents)],
      ];
    case "equipamentos":
      return [
        ["Código", "Equipamento", "Cliente", "OS no período"],
        ...data.equipment.map((e) => [e.code, e.name, e.customerName, e.workOrders]),
      ];
    case "contratos":
      return [
        ["Indicador", "Valor"],
        ["Contratos ativos", data.contracts.active],
        ["Vencendo em até 30 dias", data.contracts.expiring],
        ["Mensalidades somadas (R$)", money(data.contracts.monthlyCents)],
      ];
  }
}
