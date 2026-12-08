/**
 * Relatório de conclusão e PDF da OS (Fase E, parte B): tipos da API, rótulos, caminhos,
 * chamadas e regras puras (validação, o que enviar no PATCH, tamanho de arquivo, hash...).
 * As telas só montam a interface; o que é regra mora aqui e é testado em
 * tests/relatorio.test.ts. Quem decide de verdade é sempre o servidor.
 */
import { apiFetch, apiFetchBlob } from "./api";
import {
  isValidCnpj,
  isValidCpf,
  isValidEmail,
  maskCnpj,
  maskCpf,
  maskPhone,
  onlyDigits,
} from "./format";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API
 * -------------------------------------------------------------------------------------- */

export type PaymentMethod =
  | "PIX"
  | "CASH"
  | "CREDIT_CARD"
  | "DEBIT_CARD"
  | "TRANSFER"
  | "BOLETO"
  | "OTHER";
export type PaymentStatus = "PAID" | "PENDING";

export type ReportStatus = "READY" | "FAILED";
export type ReportTemplate = "CLASSIC" | "BAND" | "MINIMAL" | "COMPACT" | "FORM";

/** Resumo da última versão do PDF, que vem junto do detalhe da OS. */
export type LatestReport = {
  id: string;
  version: number;
  status: ReportStatus;
  supersededAt: string | null;
  createdAt: string;
};

/** Uma versão do PDF (GET /work-orders/:id/reports, mais nova primeiro). */
export type WorkOrderReport = {
  id: string;
  version: number;
  status: ReportStatus;
  template: ReportTemplate;
  /** "7F3K-92QA-XM4P" */
  verifyCode: string;
  /** Endereço público de verificação (o mesmo do QR code do PDF). */
  verifyUrl: string;
  sha256: string | null;
  sizeBytes: number | null;
  pageCount: number | null;
  supersededAt: string | null;
  createdAt: string;
  /** Versão válida atual (pronta e não substituída). */
  current: boolean;
};

export type PhotoPhase = "BEFORE" | "AFTER";

export type WorkOrderPhoto = {
  id: string;
  phase: PhotoPhase;
  caption: string | null;
  width: number;
  height: number;
  uploadedByName: string;
  createdAt: string;
};

export type SignatureRole = "CUSTOMER" | "TECHNICIAN";

export type WorkOrderSignature = {
  id: string;
  role: SignatureRole;
  signerName: string;
  signedAt: string;
  collectedByName: string;
};

/**
 * Interruptores "o que sai no PDF" (sim/não), com os mesmos nomes da API (GET/PATCH
 * /settings/report e a consulta do "Ver exemplo"). Todos ligados por padrão.
 */
export type ReportOptionKey =
  | "showPrices"
  | "showPayment"
  | "showTechnicianSignature"
  | "showPhotos"
  | "showTechnicianNotes"
  | "showCustomerDocument"
  | "showTimes"
  | "showEquipment";
export type ReportOptionFlags = Record<ReportOptionKey, boolean>;

/** Configurações › Relatório PDF. */
export type ReportSettings = ReportOptionFlags & {
  name: string;
  document: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  brandColor: string;
  template: ReportTemplate;
  warrantyTerms: string | null;
  hasLogo: boolean;
  templates: ReportTemplate[];
};

/** Resposta da verificação pública (página /v/[code], sem login). */
export type PublicReport = {
  status: "VALID" | "SUPERSEDED";
  code: string;
  company: string;
  /** "OS-00001" */
  workOrder: string;
  version: number;
  issuedAt: string;
  supersededAt: string | null;
  sha256: string;
  pageCount: number | null;
};

/* ----------------------------------------------------------------------------------------
 * Rótulos
 * -------------------------------------------------------------------------------------- */

export const PAYMENT_METHODS: PaymentMethod[] = [
  "PIX",
  "CASH",
  "CREDIT_CARD",
  "DEBIT_CARD",
  "TRANSFER",
  "BOLETO",
  "OTHER",
];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  PIX: "Pix",
  CASH: "Dinheiro",
  CREDIT_CARD: "Cartão de crédito",
  DEBIT_CARD: "Cartão de débito",
  TRANSFER: "Transferência",
  BOLETO: "Boleto",
  OTHER: "Outro",
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  PAID: "Pago",
  PENDING: "A receber",
};

export const PHOTO_PHASE_LABELS: Record<PhotoPhase, string> = {
  BEFORE: "Antes",
  AFTER: "Depois",
};

export const SIGNATURE_ROLE_LABELS: Record<SignatureRole, string> = {
  CUSTOMER: "Cliente",
  TECHNICIAN: "Técnico",
};

/** Os 5 modelos do PDF, na ordem dos cards de Configurações. */
export const REPORT_TEMPLATES: {
  value: ReportTemplate;
  label: string;
  description: string;
}[] = [
  { value: "CLASSIC", label: "1. Clássico", description: "Equilibrado, com quadros. 2 páginas." },
  { value: "BAND", label: "2. Faixa", description: "Topo colorido, visual moderno. 2 páginas." },
  {
    value: "MINIMAL",
    label: "3. Minimalista",
    description: "Limpo, muito espaço em branco. 2 páginas.",
  },
  {
    value: "COMPACT",
    label: "4. Compacto",
    description: "Tudo numa página só. Ideal para serviço rápido.",
  },
  {
    value: "FORM",
    label: "5. Formulário",
    description: "Igual ao bloco de OS em papel. 2 páginas.",
  },
];

/**
 * Interruptores do PDF na ordem da tela, com o texto curto do que some quando desligado.
 */
export const REPORT_OPTIONS: { key: ReportOptionKey; label: string; hint: string }[] = [
  {
    key: "showPrices",
    label: "Preços e totais",
    hint: "Desligado: a tabela de itens sai só com descrição e quantidade, sem valores nem total.",
  },
  {
    key: "showPayment",
    label: "Pagamento",
    hint: "Desligado: some a forma e a situação do pagamento.",
  },
  {
    key: "showTechnicianSignature",
    label: "Assinatura do técnico",
    hint: "Desligado: sai só a assinatura do cliente.",
  },
  {
    key: "showPhotos",
    label: "Fotos de antes e depois",
    hint: "Desligado: o PDF sai sem as fotos (e sem a página delas).",
  },
  {
    key: "showTechnicianNotes",
    label: "Observações do técnico",
    hint: "Desligado: some o quadro de observações.",
  },
  {
    key: "showCustomerDocument",
    label: "CPF/CNPJ do cliente",
    hint: "Desligado: o documento do cliente não aparece no cabeçalho.",
  },
  {
    key: "showTimes",
    label: "Horários do atendimento",
    hint: "Desligado: somem o horário de início e de fim.",
  },
  {
    // Fase G: marca, modelo, série e local dos equipamentos ligados à OS.
    key: "showEquipment",
    label: "Equipamentos atendidos",
    hint: "Desligado: some o bloco com marca, modelo, número de série e local dos equipamentos da OS. Ligado, só aparece se a OS tiver equipamento.",
  },
];

/** Tudo ligado (padrão das empresas). */
export const ALL_REPORT_OPTIONS: ReportOptionFlags = {
  showPrices: true,
  showPayment: true,
  showTechnicianSignature: true,
  showPhotos: true,
  showTechnicianNotes: true,
  showCustomerDocument: true,
  showTimes: true,
  showEquipment: true,
};

/** Cores sugeridas para a marca da empresa (a pessoa também pode escolher outra). */
export const BRAND_COLOR_SUGGESTIONS: { value: string; label: string }[] = [
  { value: "#1264ed", label: "Azul" },
  { value: "#0f7a55", label: "Verde" },
  { value: "#c2410c", label: "Laranja" },
  { value: "#111827", label: "Preto" },
];

/* ----------------------------------------------------------------------------------------
 * Limites (iguais aos do servidor)
 * -------------------------------------------------------------------------------------- */

export const COMPLETION_TEXT_MAX = 2000;
export const WARRANTY_MAX_DAYS = 3650;
export const SEND_MESSAGE_MAX = 1000;
export const PHOTO_CAPTION_MAX = 120;
/** Tamanho máximo de imagem enviada (foto ou logo), antes de o servidor comprimir. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** Lado maior da foto comprimida no navegador antes do envio (economiza dados no celular). */
export const PHOTO_MAX_SIDE = 1600;
export const SIGNER_NAME_MIN = 2;
export const SIGNER_NAME_MAX = 120;
export const SETTINGS_ADDRESS_MAX = 200;
export const SETTINGS_WARRANTY_MAX = 300;
/** Tipos de imagem que a API aceita. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/* ----------------------------------------------------------------------------------------
 * Caminhos e chamadas da API
 * -------------------------------------------------------------------------------------- */

const ORDERS = "/api/v1/work-orders";
const SETTINGS = "/api/v1/settings/report";

const orderBase = (orderId: string) => `${ORDERS}/${encodeURIComponent(orderId)}`;

export const reportPaths = {
  photos: (orderId: string) => `${orderBase(orderId)}/photos`,
  photoFile: (orderId: string, photoId: string) =>
    `${orderBase(orderId)}/photos/${encodeURIComponent(photoId)}/file`,
  signatures: (orderId: string) => `${orderBase(orderId)}/signatures`,
  signatureFile: (orderId: string, role: SignatureRole) =>
    `${orderBase(orderId)}/signatures/${role}/file`,
  reports: (orderId: string) => `${orderBase(orderId)}/reports`,
  pdf: (orderId: string, reportId: string, download = false) =>
    `${orderBase(orderId)}/reports/${encodeURIComponent(reportId)}/pdf${download ? "?download=1" : ""}`,
  settings: SETTINGS,
  logo: `${SETTINGS}/logo`,
};

/** "POST /photos?phase=AFTER" — a legenda vai no cabeçalho (ver photoCaptionHeaders). */
export function photoUploadPath(orderId: string, phase: PhotoPhase): string {
  return `${reportPaths.photos(orderId)}?${new URLSearchParams({ phase }).toString()}`;
}

/**
 * Legenda da foto no cabeçalho x-photo-caption, codificada (cabeçalho HTTP não aceita
 * acento direto). Sem legenda, nenhum cabeçalho. A API ignora legenda na query.
 */
export function photoCaptionHeaders(caption: string): Record<string, string> {
  const text = caption.trim().slice(0, PHOTO_CAPTION_MAX);
  return text ? { "x-photo-caption": encodeURIComponent(text) } : {};
}

/**
 * PDF de exemplo no modelo, na cor e com os interruptores escolhidos (mesmo antes de
 * salvar). Cada interruptor vai como "true"/"false" com o nome da API (showPrices...).
 */
export function samplePath(
  template: ReportTemplate,
  color: string,
  options?: ReportOptionFlags,
): string {
  const query = new URLSearchParams({ template });
  const hex = normalizeHexColor(color);
  if (hex) query.set("color", hex);
  if (options) {
    for (const { key } of REPORT_OPTIONS) query.set(key, String(options[key]));
  }
  return `${SETTINGS}/sample?${query.toString()}`;
}

/* ----------------------------------------------------------------------------------------
 * Código de verificação do PDF (igual a backend/src/modules/reports/verify-code.ts)
 * -------------------------------------------------------------------------------------- */

/** Alfabeto base32 Crockford sem I, L, O e U (letras que se confundem com números). */
export const VERIFY_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const VERIFY_CODE_LENGTH = 12;

/**
 * "7f3k 92qa-xm4p" -> "7F3K92QAXM4P"; null se não tiver o formato certo.
 * Normaliza igual ao servidor: maiúsculas, sem espaços e sem hífens. O servidor NÃO troca
 * letras parecidas (O por 0, I/L por 1), então aqui também não: "O" deixa o código inválido.
 */
export function normalizeVerifyCode(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  // Texto muito longo nunca é um código: corta antes de processar.
  if (input.length > 64) return null;
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== VERIFY_CODE_LENGTH) return null;
  for (const ch of code) if (!VERIFY_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** "7F3K92QAXM4P" -> "7F3K-92QA-XM4P" (forma impressa no PDF). */
export function formatVerifyCode(code: string): string {
  return (code.match(/.{1,4}/g) ?? []).join("-");
}

/**
 * Parâmetro [code] da URL -> código normalizado, ou null quando o formato é inválido.
 * O parâmetro pode vir codificado ("7F3K%2092QA") ou repetido (catch-all); o que não der
 * para decodificar é inválido. Assim a página nunca mostra nem consulta texto arbitrário.
 */
export function parseVerifyCodeParam(raw: string | string[] | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let text: string;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return normalizeVerifyCode(text);
}

/** Consulta pública do código do QR (sem login). */
export function verifyPath(code: string): string {
  return `/api/v1/public/reports/${encodeURIComponent(code.trim())}`;
}

/** Corpo do PATCH do relatório de conclusão. null = apagar o campo. */
export type CompletionPayload = {
  workPerformed?: string | null;
  technicianNotes?: string | null;
  paymentMethod?: PaymentMethod | null;
  paymentStatus?: PaymentStatus | null;
  /** Garantia ligada exige os dias (1 a 3650); desligada vai sem dias. Só a gestão. */
  warrantyEnabled?: boolean;
  warrantyDays?: number | null;
};

export type ReportSettingsPayload = Partial<
  ReportOptionFlags & {
    template: ReportTemplate;
    brandColor: string;
    document: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    warrantyTerms: string | null;
  }
>;

export const reportsApi = {
  uploadPhoto: (orderId: string, phase: PhotoPhase, caption: string, image: Blob) =>
    apiFetch<WorkOrderPhoto>(photoUploadPath(orderId, phase), {
      method: "POST",
      raw: { data: image, type: uploadContentType(image.type) },
      headers: photoCaptionHeaders(caption),
      // Upload pelo celular pode demorar mais que o padrão.
      timeoutMs: 90_000,
    }),
  deletePhoto: (orderId: string, photoId: string) =>
    apiFetch<void>(`${reportPaths.photos(orderId)}/${encodeURIComponent(photoId)}`, {
      method: "DELETE",
    }),
  sign: (orderId: string, role: SignatureRole, signerName: string, image: string) =>
    apiFetch<WorkOrderSignature>(`${reportPaths.signatures(orderId)}/${role}`, {
      method: "PUT",
      body: { signerName: signerName.trim(), image },
      timeoutMs: 60_000,
    }),
  deleteSignature: (orderId: string, role: SignatureRole) =>
    apiFetch<void>(`${reportPaths.signatures(orderId)}/${role}`, { method: "DELETE" }),
  /** "Gerar de novo" (quando a geração automática falhou). Gerar PDF pode demorar. */
  regenerate: (orderId: string) =>
    apiFetch<WorkOrderReport>(reportPaths.reports(orderId), { method: "POST", timeoutMs: 90_000 }),
  // O envio ao cliente (fila) fica em lib/envios.ts.
  pdf: (orderId: string, reportId: string, download = false) =>
    apiFetchBlob(reportPaths.pdf(orderId, reportId, download)),
  saveSettings: (body: ReportSettingsPayload) =>
    apiFetch<ReportSettings>(SETTINGS, { method: "PATCH", body }),
  uploadLogo: (image: Blob) =>
    apiFetch<ReportSettings>(reportPaths.logo, {
      method: "PUT",
      raw: { data: image, type: uploadContentType(image.type) },
      timeoutMs: 90_000,
    }),
  removeLogo: () => apiFetch<ReportSettings>(reportPaths.logo, { method: "DELETE" }),
  sample: (template: ReportTemplate, color: string, options?: ReportOptionFlags) =>
    apiFetchBlob(samplePath(template, color, options), { timeoutMs: 60_000 }),
};

/* ----------------------------------------------------------------------------------------
 * Arquivo do PDF
 * -------------------------------------------------------------------------------------- */

/** Bytes -> "820 KB", "1,4 MB" (sempre com vírgula, sem depender do idioma do navegador). */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace(".", ",")} MB`;
}

/** 1 -> "1 página", 2 -> "2 páginas"; sem número -> "". */
export function formatPageCount(pages: number | null | undefined): string {
  if (!pages || pages < 1) return "";
  return pages === 1 ? "1 página" : `${pages} páginas`;
}

/** "2 páginas · 1,4 MB" (pula o que não veio). */
export function reportFileInfo(report: Pick<WorkOrderReport, "pageCount" | "sizeBytes">): string {
  return [formatPageCount(report.pageCount), formatFileSize(report.sizeBytes)]
    .filter(Boolean)
    .join(" · ");
}

/** Nome do arquivo igual ao do servidor: "Relatorio-OS-00042.pdf", "Relatorio-OS-00042-v2.pdf". */
export function reportFileName(orderCode: string, version: number): string {
  return `Relatorio-${orderCode}${version > 1 ? `-v${version}` : ""}.pdf`;
}

/**
 * Nome do arquivo do cabeçalho Content-Disposition (`attachment; filename="x.pdf"`).
 * Sem cabeçalho (o navegador pode esconder entre origens diferentes) ou nome estranho,
 * usa o `fallback`. Tira barras e caracteres de controle para não virar caminho.
 */
export function filenameFromDisposition(
  header: string | null | undefined,
  fallback: string,
): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  const plain = /filename\s*=\s*"([^"]*)"|filename\s*=\s*([^;]+)/i.exec(header);
  let name = "";
  if (star?.[1]) {
    try {
      name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      name = "";
    }
  }
  if (!name && plain) name = (plain[1] ?? plain[2] ?? "").trim();
  name = name.replace(/[\\/\u0000-\u001f]/g, "").trim();
  return name || fallback;
}

/** Versão válida atual (pronta e não substituída), se houver. */
export function currentReport<T extends Pick<WorkOrderReport, "current">>(reports: T[]): T | null {
  return reports.find((r) => r.current) ?? null;
}

/** Versões antigas prontas (substituídas), mais nova primeiro — as que falharam não entram. */
export function previousReports<T extends Pick<WorkOrderReport, "current" | "status">>(
  reports: T[],
): T[] {
  return reports.filter((r) => !r.current && r.status === "READY");
}

/* ----------------------------------------------------------------------------------------
 * Envio ao cliente
 * -------------------------------------------------------------------------------------- */

/** "Mariana Souza Lima" -> "Mariana". */
export function firstName(name: string | null | undefined): string {
  return (name ?? "").trim().split(/\s+/)[0] ?? "";
}

/** Mensagem sugerida no envio (a pessoa pode apagar ou mudar). */
export function suggestedSendMessage(customerName: string, companyName?: string | null): string {
  const name = firstName(customerName);
  const greeting = name ? `Olá, ${name}!` : "Olá!";
  const signature = companyName?.trim() ? ` — ${companyName.trim()}` : "";
  return `${greeting} Segue o relatório do atendimento. Qualquer dúvida, estamos à disposição.${signature}`;
}

export type SendFormErrors = { to?: string; message?: string };

/** Confere o e-mail de destino e o tamanho da mensagem antes de enviar. */
export function validateSendForm(values: { to: string; message: string }): SendFormErrors {
  const errors: SendFormErrors = {};
  const to = values.to.trim();
  if (!to) errors.to = "Informe o e-mail do cliente.";
  else if (!isValidEmail(to) || to.length > 160) errors.to = "E-mail inválido.";
  if (values.message.trim().length > SEND_MESSAGE_MAX) {
    errors.message = `Use no máximo ${SEND_MESSAGE_MAX} caracteres.`;
  }
  return errors;
}

/**
 * Mensagem amigável para cada erro do pedido de envio (o resto usa a mensagem do servidor).
 * O corpo do envio é montado em lib/envios.ts (sendRequestBody).
 */
export function sendErrorMessage(err: {
  status?: number;
  code?: string;
  message?: string;
}): string {
  if (err.code === "SEND_LIMIT" || err.status === 429) {
    return "Limite de envios atingido (até 10 por OS em 24 horas). Tente mais tarde ou baixe o PDF e mande por conta própria.";
  }
  if (err.code === "CHANNEL_UNAVAILABLE" || err.status === 422) {
    return "O envio por WhatsApp chega em breve. Por enquanto, envie por e-mail.";
  }
  if (err.code === "REPORT_NOT_READY") {
    return "O PDF desta OS ainda não está pronto. Gere o PDF de novo antes de enviar.";
  }
  if (err.code === "WORK_ORDER_NOT_COMPLETED") {
    return "Só OS concluída tem relatório para enviar. Recarregue a página.";
  }
  if (err.status === 403) {
    return "Só o dono, o administrador ou o gestor enviam o relatório ao cliente. Você pode baixar o PDF.";
  }
  return err.message || "Não foi possível enviar. Tente de novo.";
}

/* ----------------------------------------------------------------------------------------
 * Relatório de conclusão (serviço realizado, observações, pagamento e garantia)
 * -------------------------------------------------------------------------------------- */

/** Valores do formulário como digitados ("" = não informado). */
export type CompletionValues = {
  workPerformed: string;
  technicianNotes: string;
  paymentMethod: "" | PaymentMethod;
  paymentStatus: "" | PaymentStatus;
  /** "Este serviço tem garantia?" Sim/Não. */
  warrantyEnabled: boolean;
  /** Dias digitados (só valem com a garantia ligada). */
  warrantyDays: string;
};

export type CompletionSource = {
  workPerformed: string | null;
  technicianNotes: string | null;
  paymentMethod: PaymentMethod | null;
  paymentStatus: PaymentStatus | null;
  warrantyEnabled: boolean;
  warrantyDays: number | null;
};

/** Dados da OS -> valores iniciais do formulário. */
export function completionValuesFrom(order: CompletionSource): CompletionValues {
  return {
    workPerformed: order.workPerformed ?? "",
    technicianNotes: order.technicianNotes ?? "",
    paymentMethod: order.paymentMethod ?? "",
    paymentStatus: order.paymentStatus ?? "",
    warrantyEnabled: order.warrantyEnabled,
    // Garantia desligada não tem dias (o campo começa vazio ao ligar de novo).
    warrantyDays:
      order.warrantyEnabled && order.warrantyDays !== null ? String(order.warrantyDays) : "",
  };
}

/** Garantia digitada -> dias inteiros (vazio = não informada). */
export function parseWarrantyDays(
  value: string,
): { ok: true; days: number | null } | { ok: false; message: string } {
  const text = value.trim();
  if (!text) return { ok: true, days: null };
  if (!/^\d{1,4}$/.test(text)) return { ok: false, message: "Informe só números (dias)." };
  const days = Number(text);
  if (days > WARRANTY_MAX_DAYS) return { ok: false, message: "Garantia de no máximo 10 anos." };
  return { ok: true, days };
}

/** 0 -> "Sem garantia", 1 -> "1 dia", 90 -> "90 dias"; sem valor -> "Não informada". */
export function formatWarranty(days: number | null | undefined): string {
  if (days === null || days === undefined) return "Não informada";
  if (days === 0) return "Sem garantia";
  return days === 1 ? "1 dia" : `${days} dias`;
}

/** Garantia da OS para leitura: ligada com dias -> "90 dias"; desligada -> "Sem garantia". */
export function formatOrderWarranty(order: {
  warrantyEnabled: boolean;
  warrantyDays: number | null;
}): string {
  if (!order.warrantyEnabled || !order.warrantyDays) return "Sem garantia";
  return formatWarranty(order.warrantyDays);
}

/** Trecho do texto padrão da garantia (para mostrar perto da pergunta, sem ocupar a tela). */
export function warrantyTermsPreview(terms: string | null | undefined, max = 140): string {
  const text = (terms ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Erros por campo (chaves iguais às da API, para casar com os erros do servidor). */
export function validateCompletion(values: CompletionValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (values.workPerformed.trim().length > COMPLETION_TEXT_MAX) {
    errors.workPerformed = `Use no máximo ${COMPLETION_TEXT_MAX} caracteres.`;
  }
  if (values.technicianNotes.trim().length > COMPLETION_TEXT_MAX) {
    errors.technicianNotes = `Use no máximo ${COMPLETION_TEXT_MAX} caracteres.`;
  }
  // Garantia: com "Sim", os dias são obrigatórios (1 a 3650); com "Não", os dias não contam.
  if (values.warrantyEnabled) {
    const warranty = parseWarrantyDays(values.warrantyDays);
    if (!warranty.ok) errors.warrantyDays = warranty.message;
    else if (!warranty.days) errors.warrantyDays = "Informe os dias de garantia (1 a 3650).";
  }
  return errors;
}

/**
 * Só o que mudou vai no PATCH (só chamar depois de validar). Sem `canManage` (técnico),
 * pagamento e garantia NUNCA vão — o servidor recusaria com 403.
 */
export function completionPayload(
  values: CompletionValues,
  initial: CompletionValues,
  options: { canManage: boolean },
): CompletionPayload {
  const body: CompletionPayload = {};
  const text = (v: string) => v.trim() || null;
  if (text(values.workPerformed) !== text(initial.workPerformed)) {
    body.workPerformed = text(values.workPerformed);
  }
  if (text(values.technicianNotes) !== text(initial.technicianNotes)) {
    body.technicianNotes = text(values.technicianNotes);
  }
  if (!options.canManage) return body;
  if (values.paymentMethod !== initial.paymentMethod) {
    body.paymentMethod = values.paymentMethod || null;
  }
  if (values.paymentStatus !== initial.paymentStatus) {
    body.paymentStatus = values.paymentStatus || null;
  }
  // Garantia: "Sim" manda ligada + dias; "Não" manda só desligada (dias junto dariam 400).
  const days = (v: CompletionValues) => {
    if (!v.warrantyEnabled) return null;
    const parsed = parseWarrantyDays(v.warrantyDays);
    return parsed.ok ? parsed.days : null;
  };
  const nowDays = days(values);
  if (values.warrantyEnabled !== initial.warrantyEnabled || nowDays !== days(initial)) {
    body.warrantyEnabled = values.warrantyEnabled;
    if (values.warrantyEnabled) body.warrantyDays = nowDays;
  }
  return body;
}

/* ----------------------------------------------------------------------------------------
 * Fotos e assinatura
 * -------------------------------------------------------------------------------------- */

/** Tipo de imagem aceito pela API? (HEIC do iPhone é convertido no navegador antes.) */
export function isSupportedImageType(type: string): boolean {
  return IMAGE_TYPES.includes(type.toLowerCase());
}

/**
 * Content-Type do upload: o tipo da imagem quando é um dos aceitos; senão
 * "application/octet-stream" e o servidor confere pelos bytes (e recusa com 415 se não for
 * imagem válida), em vez de o navegador mandar um tipo que a API nem lê.
 */
export function uploadContentType(type: string): string {
  return isSupportedImageType(type) ? type.toLowerCase() : "application/octet-stream";
}

/**
 * Tamanho para caber em `maxSide` mantendo a proporção (nunca aumenta a imagem).
 * Usado para comprimir a foto no celular antes de enviar.
 */
export function fitWithin(
  width: number,
  height: number,
  maxSide: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Mensagem amigável para os erros de foto (o resto usa a do servidor). */
export function photoErrorMessage(err: {
  status?: number;
  code?: string;
  message?: string;
}): string {
  if (err.code === "UNSUPPORTED_IMAGE" || err.status === 415) {
    return "Formato de imagem não aceito. Use JPG, PNG ou WebP.";
  }
  if (err.code === "FILE_TOO_LARGE" || err.status === 413) {
    return "Imagem grande demais (máximo 8 MB).";
  }
  if (err.code === "WORK_ORDER_LOCKED") {
    return "A OS foi concluída ou cancelada: as fotos não podem mais mudar.";
  }
  return err.message || "Não foi possível enviar a foto. Tente de novo.";
}

/** Nome de quem assina: devolve o erro, ou null quando está ok. */
export function validateSignerName(name: string): string | null {
  const text = name.trim();
  if (text.length < SIGNER_NAME_MIN) return "Informe o nome de quem assinou.";
  if (text.length > SIGNER_NAME_MAX) return `Use no máximo ${SIGNER_NAME_MAX} caracteres.`;
  return null;
}

/* ----------------------------------------------------------------------------------------
 * Configurações › Relatório PDF
 * -------------------------------------------------------------------------------------- */

/** "#1264ED" ou "1264ed" -> "#1264ed"; formato inválido -> null. */
export function normalizeHexColor(value: string | null | undefined): string | null {
  const text = (value ?? "").trim().toLowerCase();
  const hex = text.startsWith("#") ? text : `#${text}`;
  return /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
}

/** Formulário de Configurações › Relatório PDF (valores como digitados). */
export type ReportSettingsDraft = {
  template: ReportTemplate;
  brandColor: string;
  document: string;
  phone: string;
  email: string;
  address: string;
  warrantyTerms: string;
  /** O que sai no PDF (sim/não). */
  options: ReportOptionFlags;
};

/**
 * Máscara de CPF ou CNPJ conforme a quantidade de números (a empresa pode ser MEI/pessoa):
 * até 11 números = CPF "123.456.789-09"; mais que isso = CNPJ "12.345.678/0001-90".
 */
export function maskCpfOrCnpj(value: string): string {
  const digits = onlyDigits(value).slice(0, 14);
  return digits.length > 11 ? maskCnpj(digits) : maskCpf(digits);
}

/** Dados salvos -> formulário (documento e telefone já com máscara). */
export function settingsDraftFrom(settings: ReportSettings): ReportSettingsDraft {
  return {
    template: settings.template,
    brandColor: normalizeHexColor(settings.brandColor) ?? "#1264ed",
    document: maskCpfOrCnpj(settings.document ?? ""),
    phone: maskPhone(settings.phone ?? ""),
    email: settings.email ?? "",
    address: settings.address ?? "",
    warrantyTerms: settings.warrantyTerms ?? "",
    // Interruptor que não vier da API (servidor antigo) conta como ligado.
    options: Object.fromEntries(
      REPORT_OPTIONS.map(({ key }) => [key, settings[key] ?? ALL_REPORT_OPTIONS[key]]),
    ) as ReportOptionFlags,
  };
}

/** Erros por campo (chaves iguais às da API). */
export function validateReportSettings(draft: ReportSettingsDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!normalizeHexColor(draft.brandColor)) errors.brandColor = "Use uma cor no formato #1264ed.";
  const document = onlyDigits(draft.document);
  if (document) {
    const valid =
      (document.length === 11 && isValidCpf(document)) ||
      (document.length === 14 && isValidCnpj(document));
    if (!valid) errors.document = "CNPJ ou CPF inválido.";
  }
  const phone = onlyDigits(draft.phone);
  if (phone && (phone.length < 10 || phone.length > 11)) {
    errors.phone = "Telefone com DDD (10 ou 11 números).";
  }
  const email = draft.email.trim();
  if (email && (!isValidEmail(email) || email.length > 160)) errors.email = "E-mail inválido.";
  if (draft.address.trim().length > SETTINGS_ADDRESS_MAX) {
    errors.address = `Use no máximo ${SETTINGS_ADDRESS_MAX} caracteres.`;
  }
  if (draft.warrantyTerms.trim().length > SETTINGS_WARRANTY_MAX) {
    errors.warrantyTerms = `Use no máximo ${SETTINGS_WARRANTY_MAX} caracteres.`;
  }
  return errors;
}

/**
 * Só o que mudou vai no PATCH (só chamar depois de validar). Documento e telefone vão só
 * com os números; campo apagado vai como null.
 */
export function reportSettingsPayload(
  draft: ReportSettingsDraft,
  saved: ReportSettingsDraft,
): ReportSettingsPayload {
  const body: ReportSettingsPayload = {};
  if (draft.template !== saved.template) body.template = draft.template;
  const color = normalizeHexColor(draft.brandColor);
  if (color && color !== normalizeHexColor(saved.brandColor)) body.brandColor = color;
  const digits = (v: string) => onlyDigits(v) || null;
  const text = (v: string) => v.trim() || null;
  if (digits(draft.document) !== digits(saved.document)) body.document = digits(draft.document);
  if (digits(draft.phone) !== digits(saved.phone)) body.phone = digits(draft.phone);
  const email = (v: string) => text(v)?.toLowerCase() ?? null;
  if (email(draft.email) !== email(saved.email)) body.email = email(draft.email);
  if (text(draft.address) !== text(saved.address)) body.address = text(draft.address);
  if (text(draft.warrantyTerms) !== text(saved.warrantyTerms)) {
    body.warrantyTerms = text(draft.warrantyTerms);
  }
  for (const { key } of REPORT_OPTIONS) {
    if (draft.options[key] !== saved.options[key]) body[key] = draft.options[key];
  }
  return body;
}

/* ----------------------------------------------------------------------------------------
 * Verificação pública (conferir o arquivo recebido)
 * -------------------------------------------------------------------------------------- */

/** Bytes (resultado do crypto.subtle.digest) -> texto hexadecimal minúsculo. */
export function bufferToHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** Os dois hashes SHA-256 são iguais? (ignora maiúsculas e espaços; vazio nunca bate). */
export function sameSha256(a: string | null | undefined, b: string | null | undefined): boolean {
  const clean = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, "").toLowerCase();
  const x = clean(a);
  return /^[0-9a-f]{64}$/.test(x) && x === clean(b);
}

/** Hash longo quebrado em blocos de 8 para ler e comparar a olho ("a1b2c3d4 e5f6..."). */
export function groupHash(hash: string): string {
  return (hash.match(/.{1,8}/g) ?? []).join(" ");
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "06/12/2026 às 14:30" (horário local; não depende do idioma do navegador). */
export function formatDateTimeLong(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} às ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
