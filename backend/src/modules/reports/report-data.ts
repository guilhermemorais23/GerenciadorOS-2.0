// Dados do relatório (PDF) da OS, já prontos para desenhar: textos formatados em português,
// datas no fuso de Brasília, CPF mascarado. Os 5 modelos recebem EXATAMENTE este objeto —
// só muda o desenho.
import { formatWorkOrderNumber } from "../work-orders/work-order-number.js";
import { fromQuantityMilli } from "../work-orders/work-order-rules.js";

export const REPORT_TEMPLATES = ["CLASSIC", "BAND", "MINIMAL", "COMPACT", "FORM"] as const;
export type ReportTemplate = (typeof REPORT_TEMPLATES)[number];

export const PAYMENT_METHODS = [
  "PIX",
  "CASH",
  "CREDIT_CARD",
  "DEBIT_CARD",
  "TRANSFER",
  "BOLETO",
  "OTHER",
] as const;
// Situação que a tela da OS ainda pode marcar (Fase F). Desde a Fase H a situação gravada é
// derivada das parcelas e também pode ser PARTIAL.
export const PAYMENT_STATUSES = ["PAID", "PENDING"] as const;

const PAYMENT_LABELS: Record<string, string> = {
  PIX: "Pix",
  CASH: "Dinheiro",
  CREDIT_CARD: "Cartão de crédito",
  DEBIT_CARD: "Cartão de débito",
  TRANSFER: "Transferência",
  BOLETO: "Boleto",
  OTHER: "Outro",
};

/** Fuso usado nas datas do PDF (empresas no Brasil; configurável no futuro). */
export const REPORT_TIME_ZONE = "America/Sao_Paulo";

export type ReportImage = { data: Buffer; caption: string };

/**
 * Interruptores sim/não do PDF (Configurações › Relatório PDF), por empresa. Desligado, o
 * bloco some do PDF — nem rótulo, nem "não informado" — e os outros se reorganizam.
 * A garantia não está aqui: é por OS (warrantyEnabled).
 * "equipment" (Fase G): equipamentos atendidos (marca, modelo, série, local). Sem
 * equipamento na OS, o bloco some mesmo ligado.
 */
export const REPORT_OPTIONS = [
  "prices", // valores e totais (sem ele, a tabela de itens fica só com descrição e quantidade)
  "payment", // forma e situação do pagamento
  "technicianSignature", // assinatura do técnico
  "photos", // fotos de antes e depois
  "technicianNotes", // observações do técnico
  "customerDocument", // CPF/CNPJ do cliente
  "times", // horário de início e fim do atendimento
  "equipment", // equipamentos atendidos
] as const;
export type ReportOption = (typeof REPORT_OPTIONS)[number];
export type ReportOptions = Record<ReportOption, boolean>;

/** Tudo ligado (padrão das empresas). */
export const ALL_REPORT_OPTIONS: ReportOptions = {
  prices: true,
  payment: true,
  technicianSignature: true,
  photos: true,
  technicianNotes: true,
  customerDocument: true,
  times: true,
  equipment: true,
};

/** Colunas da empresa (Organization.reportShow*) -> opções do PDF. */
export const REPORT_OPTION_COLUMNS = {
  prices: "reportShowPrices",
  payment: "reportShowPayment",
  technicianSignature: "reportShowTechnicianSignature",
  photos: "reportShowPhotos",
  technicianNotes: "reportShowTechnicianNotes",
  customerDocument: "reportShowCustomerDocument",
  times: "reportShowTimes",
  equipment: "reportShowEquipment",
} as const satisfies Record<ReportOption, string>;

type OptionColumns = { [K in ReportOption as (typeof REPORT_OPTION_COLUMNS)[K]]: boolean };

/** Lê as opções a partir das colunas da empresa. */
export function optionsFromColumns(row: OptionColumns): ReportOptions {
  return Object.fromEntries(
    REPORT_OPTIONS.map((option) => [option, row[REPORT_OPTION_COLUMNS[option]]]),
  ) as ReportOptions;
}

/** select do Prisma com as colunas dos interruptores. */
export const reportOptionSelect = Object.fromEntries(
  Object.values(REPORT_OPTION_COLUMNS).map((column) => [column, true]),
) as { [K in (typeof REPORT_OPTION_COLUMNS)[ReportOption]]: true };

/**
 * Aplica os interruptores nos DADOS: o que está desligado nem chega ao desenho (defesa
 * extra além dos modelos, que também conferem "show" para não desenhar o bloco).
 */
export function applyReportOptions(data: ReportData): ReportData {
  const show = data.show;
  return {
    ...data,
    customer: { ...data.customer, document: show.customerDocument ? data.customer.document : null },
    timeRange: show.times ? data.timeRange : null,
    timeStart: show.times ? data.timeStart : null,
    timeEnd: show.times ? data.timeEnd : null,
    items: show.prices
      ? data.items
      : data.items.map((item) => ({ ...item, unitPrice: "", total: "" })),
    total: show.prices ? data.total : "",
    payment: show.payment ? data.payment : null,
    notes: show.technicianNotes ? data.notes : null,
    photosBefore: show.photos ? data.photosBefore : [],
    photosAfter: show.photos ? data.photosAfter : [],
    technicianSignature: show.technicianSignature ? data.technicianSignature : null,
    equipment: show.equipment ? data.equipment : [],
  };
}

/**
 * Equipamentos em texto, um por linha: "Split 12.000 BTUs — LG Dual Inverter · Série X ·
 * Local: Sala 2". Lista vazia -> "" (o modelo não desenha o bloco).
 */
export function equipmentText(data: Pick<ReportData, "equipment" | "show">): string {
  // Interruptor desligado: nada (defesa extra além de applyReportOptions).
  if (!data.show.equipment) return "";
  return data.equipment.map((e) => (e.details ? `${e.name} — ${e.details}` : e.name)).join("\n");
}

export type ReportData = {
  template: ReportTemplate;
  brandColor: string;
  /** O que sai no PDF (interruptores da empresa). */
  show: ReportOptions;
  logo: Buffer | null;
  company: {
    name: string;
    document: string | null;
    contact: string | null;
    address: string | null;
  };
  code: string; // OS-00042
  number: string; // 00042
  completedDate: string; // 05/12/2026
  completedLongDate: string; // 05 de dezembro de 2026
  customer: { name: string; document: string | null; phone: string | null; address: string | null };
  technicianName: string | null;
  date: string; // data do atendimento
  timeRange: string | null; // 13:10 às 15:40 (2h30)
  timeStart: string | null;
  timeEnd: string | null;
  serviceType: string | null;
  /** "04/12/2026" quando a OS teve orçamento aprovado; null nas OS antigas. */
  quoteApprovedDate: string | null;
  problem: string; // título + descrição
  workPerformed: string | null;
  items: { description: string; quantity: string; unitPrice: string; total: string }[];
  /** Equipamentos atendidos (Fase G). Vazio = bloco não aparece. */
  equipment: { name: string; details: string }[];
  total: string;
  payment: string | null; // "Pix — pago"
  warranty: string | null; // "90 dias, até 05/03/2027"; null = OS sem garantia (bloco some)
  warrantyTerms: string | null;
  notes: string | null;
  photosBefore: ReportImage[];
  photosAfter: ReportImage[];
  customerSignature: { image: Buffer; name: string; signedAt: string } | null;
  technicianSignature: { image: Buffer; name: string; signedAt: string } | null;
  verifyUrl: string; // https://.../v/7F3K-92QA-XXXX
  verifyLabel: string; // dominio/v/CODIGO (texto curto impresso)
  generatedAt: string; // 05/12/2026 às 15:43
};

/* ------------------------------------------------------------------ formatação */

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export function formatMoney(cents: number): string {
  return money.format(cents / 100);
}

/** Quantidade em milésimos -> "1,5" / "2" (até 3 casas, sem zeros sobrando). */
export function formatQuantity(quantityMilli: number): string {
  return fromQuantityMilli(quantityMilli).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

function parts(date: Date) {
  const values = new Intl.DateTimeFormat("pt-BR", {
    timeZone: REPORT_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => values.find((p) => p.type === type)?.value ?? "";
  return {
    day: get("day"),
    month: get("month"),
    year: get("year"),
    time: `${get("hour")}:${get("minute")}`,
  };
}

export function formatDate(date: Date): string {
  const p = parts(date);
  return `${p.day}/${p.month}/${p.year}`;
}

export function formatTime(date: Date): string {
  return parts(date).time;
}

export function formatDateTime(date: Date): string {
  return `${formatDate(date)} às ${formatTime(date)}`;
}

export function formatLongDate(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: REPORT_TIME_ZONE,
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(date);
}

/** Duração "2h30", "45 min". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

/** "13:10 às 15:40 (2h30)"; se passar de um dia, mostra as datas. */
export function formatTimeRange(start: Date, end: Date): string {
  const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
  const sameDay = formatDate(start) === formatDate(end);
  const range = sameDay
    ? `${formatTime(start)} às ${formatTime(end)}`
    : `${formatDate(start).slice(0, 5)} ${formatTime(start)} às ${formatDate(end).slice(0, 5)} ${formatTime(end)}`;
  return `${range} (${formatDuration(minutes)})`;
}

/**
 * Documento no PDF: CNPJ completo (é público); CPF mascarado — só os dígitos do meio
 * (***.456.789-**), o mínimo para o cliente reconhecer sem expor o número inteiro.
 */
export function formatDocument(document: string | null, maskCpf: boolean): string | null {
  if (!document) return null;
  const d = document.replace(/\D/g, "");
  if (d.length === 14) {
    return `CNPJ ${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  }
  if (d.length === 11) {
    return maskCpf
      ? `CPF ***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`
      : `CPF ${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  }
  return null;
}

/** Telefone brasileiro: (11) 91234-5678 / (11) 3333-4444; outro formato sai como veio. */
export function formatPhone(phone: string | null): string | null {
  if (!phone) return null;
  const d = phone.replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return phone;
}

export function formatPayment(method: string | null, status: string | null): string | null {
  if (!method && !status) return null;
  const label = method ? (PAYMENT_LABELS[method] ?? method) : "Forma não informada";
  if (status === "PAID") return `${label} — pago`;
  if (status === "PARTIAL") return `${label} — pago em parte`;
  if (status === "PENDING") return `${label} — a receber`;
  return label;
}

export function formatWarranty(days: number | null, completedAt: Date): string | null {
  if (!days || days <= 0) return null;
  const until = new Date(completedAt.getTime() + days * 86_400_000);
  return `${days} ${days === 1 ? "dia" : "dias"} para o serviço, até ${formatDate(until)}`;
}

/** "https://app.exemplo.com/v/AAAA-BBBB-CCCC" -> "app.exemplo.com/v/AAAA-BBBB-CCCC". */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

export { formatWorkOrderNumber };
