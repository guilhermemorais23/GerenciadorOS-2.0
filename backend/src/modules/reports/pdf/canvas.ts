// Base de desenho dos PDFs (pdfkit). Os modelos foram desenhados numa página de 794 x 1123
// "pixels" (A4 na tela); aqui cada página é escalada por 0,75 para que as medidas do desenho
// valham direto em pontos de PDF (794 x 0,75 = 595 pt = largura do A4).
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";

export const PAGE_W = 794;
export const PAGE_H = 1123;
const SCALE = 0.75;
/**
 * O pdfkit pula de página sozinho quando o texto passa do fim da página em PONTOS (842),
 * mas aqui as medidas são do desenho (1123). Passar uma altura enorme desliga esse salto:
 * quem decide a quebra de página é o Canvas (ensure/newPage).
 */
const NO_PAGE_BREAK = 1_000_000;

/** Pesos da fonte Inter (licença OFL) — tem todos os acentos do português. */
export type FontName = "R" | "M" | "SB" | "B" | "XB";
const FONT_FILES: Record<FontName, string> = {
  R: "inter-latin-400-normal.woff",
  M: "inter-latin-500-normal.woff",
  SB: "inter-latin-600-normal.woff",
  B: "inter-latin-700-normal.woff",
  XB: "inter-latin-800-normal.woff",
};

let fontCache: Record<FontName, Buffer> | null = null;
/** Lê os arquivos de fonte uma vez só (ficam em node_modules/@fontsource/inter). */
function fonts(): Record<FontName, Buffer> {
  if (!fontCache) {
    const require = createRequire(import.meta.url);
    const dir = require.resolve("@fontsource/inter/package.json").replace(/package\.json$/, "");
    fontCache = Object.fromEntries(
      Object.entries(FONT_FILES).map(([name, file]) => [name, readFileSync(`${dir}files/${file}`)]),
    ) as Record<FontName, Buffer>;
  }
  return fontCache;
}

export const GRAY = {
  text: "#111827",
  body: "#1f2937",
  muted: "#374151",
  soft: "#4b5563",
  label: "#6b7280",
  line: "#e5e7eb",
  lineDark: "#d1d5db",
  photoBg: "#eef0f3",
  card: "#f3f4f6",
  zebra: "#f9fafb",
} as const;

/** Mistura a cor com branco (amount = quanto da cor fica: 0,08 = bem clarinho). */
export function tint(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(255 - (255 - c) * amount),
  );
  return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** Texto legível sobre a cor da empresa: branco nas cores escuras, quase preto nas claras. */
export function onColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return luminance > 0.45 ? GRAY.text : "#ffffff";
}

export type TextStyle = {
  size: number;
  font?: FontName;
  color?: string;
  /** Espaço extra entre linhas (px). */
  lineGap?: number;
  align?: "left" | "right" | "center";
  /** Espaçamento entre letras (px). */
  spacing?: number;
};

/**
 * Página "inteligente": guarda a posição vertical (y), sabe quando o conteúdo não cabe e
 * abre página nova desenhando o cabeçalho de continuação do modelo.
 */
export class Canvas {
  readonly doc: PDFKit.PDFDocument;
  y = 0;
  /** Limite inferior do conteúdo (acima do rodapé). */
  bottom = PAGE_H - 70;
  /** Desenha o topo de uma página de continuação e devolve o y onde o conteúdo começa. */
  continuation: (canvas: Canvas) => number = () => 40;

  constructor(title: string, subject: string) {
    this.doc = new PDFDocument({
      size: "A4",
      margin: 0,
      autoFirstPage: false,
      bufferPages: true,
      info: {
        Title: title,
        Subject: subject,
        Producer: "Gerenciador OS",
        Creator: "Gerenciador OS",
      },
    });
    for (const [name, data] of Object.entries(fonts())) this.doc.registerFont(name, data);
    this.addPage();
  }

  /** Página nova crua (sem cabeçalho de continuação). */
  addPage() {
    this.doc.addPage({ size: "A4", margin: 0 });
    this.doc.scale(SCALE);
    this.y = 0;
  }

  /** Página nova com o cabeçalho de continuação do modelo. */
  newPage() {
    this.addPage();
    this.y = this.continuation(this);
  }

  /** Garante espaço para um bloco de altura h; se não couber, vai para a próxima página. */
  ensure(h: number) {
    if (this.y + h > this.bottom) this.newPage();
  }

  get remaining() {
    return this.bottom - this.y;
  }

  private use(style: TextStyle) {
    this.doc.font(style.font ?? "R").fontSize(style.size);
  }

  /** Altura que um texto ocupa numa largura. */
  measure(text: string, width: number, style: TextStyle): number {
    this.use(style);
    return this.doc.heightOfString(text || " ", {
      width,
      height: NO_PAGE_BREAK,
      lineGap: style.lineGap ?? 0,
      characterSpacing: style.spacing ?? 0,
    });
  }

  width(text: string, style: TextStyle): number {
    this.use(style);
    return this.doc.widthOfString(text, { characterSpacing: style.spacing ?? 0 });
  }

  /** Corta o texto com "…" para caber numa linha. */
  fit(text: string, width: number, style: TextStyle): string {
    if (this.width(text, style) <= width) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.width(`${text.slice(0, mid).trimEnd()}…`, style) <= width) lo = mid;
      else hi = mid - 1;
    }
    return `${text.slice(0, lo).trimEnd()}…`;
  }

  /** Texto com quebra de linha na largura; devolve a altura usada. */
  text(text: string, x: number, y: number, width: number, style: TextStyle): number {
    this.use(style);
    this.doc.fillColor(style.color ?? GRAY.text);
    const options = {
      width,
      height: NO_PAGE_BREAK,
      lineGap: style.lineGap ?? 0,
      align: style.align ?? "left",
      characterSpacing: style.spacing ?? 0,
    };
    this.doc.text(text || " ", x, y, options);
    return this.doc.heightOfString(text || " ", options);
  }

  /** Uma linha só (corta com "…" se não couber). */
  line(text: string, x: number, y: number, width: number, style: TextStyle) {
    const fitted = this.fit(text, width, style);
    this.use(style);
    this.doc.fillColor(style.color ?? GRAY.text);
    this.doc.text(fitted, x, y, {
      width,
      height: NO_PAGE_BREAK,
      lineBreak: false,
      align: style.align ?? "left",
      characterSpacing: style.spacing ?? 0,
    });
  }

  /** Altura de uma linha de texto neste tamanho. */
  lineHeight(style: TextStyle): number {
    return this.measure("Ag", 10_000, style);
  }

  rect(x: number, y: number, w: number, h: number, opts: RectOptions) {
    const { doc } = this;
    doc.save();
    if (opts.radius) doc.roundedRect(x, y, w, h, opts.radius);
    else doc.rect(x, y, w, h);
    if (opts.dash) doc.dash(opts.dash, { space: opts.dash });
    if (opts.fill && opts.stroke) {
      doc.lineWidth(opts.lineWidth ?? 1).fillAndStroke(opts.fill, opts.stroke);
    } else if (opts.fill) doc.fill(opts.fill);
    else if (opts.stroke) doc.lineWidth(opts.lineWidth ?? 1).stroke(opts.stroke);
    doc.restore();
  }

  hline(x1: number, x2: number, y: number, color: string = GRAY.line, width = 1) {
    this.doc.save().moveTo(x1, y).lineTo(x2, y).lineWidth(width).stroke(color).restore();
  }

  vline(x: number, y1: number, y2: number, color: string = GRAY.line, width = 1) {
    this.doc.save().moveTo(x, y1).lineTo(x, y2).lineWidth(width).stroke(color).restore();
  }

  /** Imagem que cabe inteira na caixa (sem cortar), centralizada. */
  imageFit(data: Buffer, x: number, y: number, w: number, h: number) {
    this.doc.image(data, x, y, { fit: [w, h], align: "center", valign: "center" });
  }

  /** Imagem que preenche a caixa (corta as sobras), com cantos arredondados. */
  imageCover(data: Buffer, x: number, y: number, w: number, h: number, radius = 0) {
    const { doc } = this;
    doc.save();
    if (radius) doc.roundedRect(x, y, w, h, radius).clip();
    else doc.rect(x, y, w, h).clip();
    doc.image(data, x, y, { cover: [w, h], align: "center", valign: "center" });
    doc.restore();
  }

  /** QR code vetorial (nítido em qualquer impressão). */
  qr(url: string, x: number, y: number, size: number) {
    const qr = QRCode.create(url, { errorCorrectionLevel: "M" });
    const count = qr.modules.size;
    const cell = size / count;
    const { doc } = this;
    doc.save().fillColor(GRAY.text);
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (qr.modules.get(row, col)) {
          // Um pouquinho maior que a célula para não aparecer fresta entre os quadrados.
          doc.rect(x + col * cell, y + row * cell, cell + 0.1, cell + 0.1);
        }
      }
    }
    doc.fill();
    doc.restore();
  }

  /** Marca de "check" (✓) desenhada em linha. */
  check(x: number, y: number, size: number, color: string) {
    this.doc
      .save()
      .moveTo(x + size * 0.2, y + size * 0.52)
      .lineTo(x + size * 0.42, y + size * 0.72)
      .lineTo(x + size * 0.83, y + size * 0.3)
      .lineWidth(size * 0.13)
      .lineCap("round")
      .lineJoin("round")
      .stroke(color)
      .restore();
  }

  /** Escreve rodapé em todas as páginas (depois que o conteúdo acabou). */
  footers(draw: (canvas: Canvas, page: number, total: number) => void) {
    const range = this.doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      this.doc.switchToPage(range.start + i);
      draw(this, i + 1, range.count);
    }
  }

  get pageCount() {
    return this.doc.bufferedPageRange().count;
  }

  /** Fecha o documento e devolve os bytes. */
  finish(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      this.doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      this.doc.on("end", () => resolve(Buffer.concat(chunks)));
      this.doc.on("error", reject);
      this.doc.end();
    });
  }
}

export type RectOptions = {
  fill?: string;
  stroke?: string;
  radius?: number;
  lineWidth?: number;
  dash?: number;
};
