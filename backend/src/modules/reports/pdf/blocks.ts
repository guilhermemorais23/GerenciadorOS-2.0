// Peças comuns aos 5 modelos: logo, grade de campos, tabela de itens, grade de fotos,
// bloco de assinatura. Cada modelo combina estas peças com o seu próprio estilo.
import type { ReportData, ReportImage } from "../report-data.js";
import type { Canvas } from "./canvas.js";
import { GRAY, onColor, type TextStyle } from "./canvas.js";

export const DASH = "—";

/** Iniciais da empresa (quando ela ainda não enviou logo). */
export function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^\p{Lu}/u.test(w));
  const letters = words.slice(0, 2).map((w) => w[0]!.toUpperCase());
  return letters.join("") || name.slice(0, 2).toUpperCase();
}

/**
 * Logo da empresa dentro de uma caixa. Sem logo: quadrado na cor da empresa com as
 * iniciais (fica bonito mesmo antes de a empresa enviar a imagem).
 */
export function logo(
  c: Canvas,
  data: ReportData,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  options: { padding?: number; background?: string } = {},
) {
  const pad = options.padding ?? 0;
  if (data.logo) {
    if (options.background) c.rect(x, y, w, h, { fill: options.background, radius });
    c.imageFit(data.logo, x + pad, y + pad, w - pad * 2, h - pad * 2);
    return;
  }
  const fill = options.background ?? data.brandColor;
  c.rect(x, y, w, h, { fill, radius });
  const size = Math.min(w, h) * 0.36;
  const style: TextStyle = {
    size,
    font: "XB",
    color: options.background ? data.brandColor : onColor(data.brandColor),
    align: "center",
  };
  c.line(initials(data.company.name), x, y + (h - c.lineHeight(style)) / 2, w, style);
}

/** Linhas de contato da empresa (só as que existem). */
export function companyLines(data: ReportData): string[] {
  return [data.company.document, data.company.contact, data.company.address].filter(
    (v): v is string => !!v,
  );
}

/* ------------------------------------------------------------------ grade de campos */

export type Field = { label: string; value: string | null; span?: number };

export type GridStyle = {
  cols: number;
  gapX: number;
  gapY: number;
  label: TextStyle & { upper?: boolean };
  value: TextStyle;
  /** Espaço entre rótulo e valor. */
  between: number;
};

type PlacedField = Field & { col: number; span: number };

/**
 * Distribui os campos em linhas respeitando o "span" de cada um. A última célula de cada
 * linha estica até o fim: quando um campo é desligado (ex.: documento do cliente), o
 * vizinho ocupa o lugar e não fica buraco na grade.
 */
function rowsOf(fields: Field[], cols: number): PlacedField[][] {
  const rows: PlacedField[][] = [];
  let row: PlacedField[] = [];
  let col = 0;
  const close = () => {
    const last = row.at(-1);
    if (last) last.span = cols - last.col;
    rows.push(row);
  };
  for (const field of fields) {
    const span = Math.min(field.span ?? 1, cols);
    if (col + span > cols) {
      close();
      row = [];
      col = 0;
    }
    row.push({ ...field, col, span });
    col += span;
  }
  if (row.length) close();
  return rows;
}

/**
 * Grade de "RÓTULO / valor" sem bordas (Clássico, Compacto). dry = só mede.
 * Devolve a altura ocupada.
 */
export function fieldGrid(
  c: Canvas,
  fields: Field[],
  x: number,
  y: number,
  width: number,
  style: GridStyle,
  dry = false,
): number {
  const colW = (width - style.gapX * (style.cols - 1)) / style.cols;
  let top = y;
  const rows = rowsOf(fields, style.cols);
  rows.forEach((row, index) => {
    let rowH = 0;
    for (const field of row) {
      const w = colW * field.span + style.gapX * (field.span - 1);
      const fx = x + field.col * (colW + style.gapX);
      const label = style.label.upper ? field.label.toUpperCase() : field.label;
      const labelH = c.lineHeight(style.label);
      const value = field.value || DASH;
      const valueH = c.measure(value, w, style.value);
      if (!dry) {
        c.line(label, fx, top, w, style.label);
        c.text(value, fx, top + labelH + style.between, w, style.value);
      }
      rowH = Math.max(rowH, labelH + style.between + valueH);
    }
    top += rowH + (index < rows.length - 1 ? style.gapY : 0);
  });
  return top - y;
}

/**
 * Grade com bordas (modelo Formulário): cada linha tem a altura da célula mais alta e
 * quebra de página entre linhas.
 */
export function borderedGrid(
  c: Canvas,
  fields: Field[],
  x: number,
  width: number,
  style: GridStyle & { minHeight: number; padX: number; padY: number; border: string },
  fills: Record<string, string> = {},
) {
  const colW = width / style.cols;
  for (const row of rowsOf(fields, style.cols)) {
    const heights = row.map((field) => {
      const w = colW * field.span - style.padX * 2;
      return (
        style.padY * 2 +
        c.lineHeight(style.label) +
        style.between +
        c.measure(field.value || DASH, w, style.value)
      );
    });
    const rowH = Math.max(style.minHeight, ...heights);
    c.ensure(rowH);
    for (const field of row) {
      const fx = x + field.col * colW;
      const w = colW * field.span;
      const fill = fills[field.label];
      c.rect(fx, c.y, w, rowH, { stroke: style.border, ...(fill ? { fill } : {}) });
      const label = style.label.upper ? field.label.toUpperCase() : field.label;
      c.line(label, fx + style.padX, c.y + style.padY, w - style.padX * 2, style.label);
      c.text(
        field.value || DASH,
        fx + style.padX,
        c.y + style.padY + c.lineHeight(style.label) + style.between,
        w - style.padX * 2,
        style.value,
      );
    }
    c.y += rowH;
  }
}

/* ------------------------------------------------------------------ tabela de itens */

export type Column = {
  title: string;
  width: number; // 0 = ocupa o que sobrar
  align?: "left" | "right";
  value: (item: ReportData["items"][number], index: number) => string;
};

export type TableStyle = {
  head: TextStyle;
  cell: TextStyle;
  padX: number;
  padY: number;
  /** Desenha o fundo/borda do cabeçalho. */
  headBackground?: (c: Canvas, x: number, y: number, w: number, h: number) => void;
  /** Desenha fundo/borda de cada linha (zebra, linhas, grade). */
  rowBackground?: (c: Canvas, x: number, y: number, w: number, h: number, index: number) => void;
  /** Linhas verticais entre colunas (Formulário). */
  columnLines?: string;
  upperHead?: boolean;
};

/**
 * Tabela de serviços e materiais. Cada linha garante o próprio espaço; se a tabela passar
 * de página, o cabeçalho é repetido no topo da página nova.
 */
export function itemsTable(
  c: Canvas,
  data: ReportData,
  x: number,
  width: number,
  columns: Column[],
  style: TableStyle,
) {
  const fixed = columns.reduce((sum, col) => sum + col.width, 0);
  const widths = columns.map((col) => col.width || width - fixed);
  const headH = c.lineHeight(style.head) + style.padY * 2;

  const drawHead = () => {
    style.headBackground?.(c, x, c.y, width, headH);
    let cx = x;
    columns.forEach((col, i) => {
      const title = style.upperHead === false ? col.title : col.title.toUpperCase();
      c.line(title, cx + style.padX, c.y + style.padY, widths[i]! - style.padX * 2, {
        ...style.head,
        align: col.align ?? "left",
      });
      if (style.columnLines && i > 0) c.vline(cx, c.y, c.y + headH, style.columnLines);
      cx += widths[i]!;
    });
    c.y += headH;
  };

  const rows = data.items.length
    ? data.items
    : [{ description: "Nenhum item lançado nesta OS.", quantity: "", unitPrice: "", total: "" }];
  const cellH = c.lineHeight(style.cell);
  // Cabeçalho + primeira linha juntos (cabeçalho sozinho no fim da página fica feio).
  c.ensure(headH + cellH + style.padY * 2);
  drawHead();
  rows.forEach((item, index) => {
    const texts = columns.map((col) => col.value(item, index));
    const rowH =
      Math.max(...texts.map((t, i) => c.measure(t, widths[i]! - style.padX * 2, style.cell))) +
      style.padY * 2;
    if (c.y + rowH > c.bottom) {
      c.newPage();
      drawHead();
    }
    style.rowBackground?.(c, x, c.y, width, rowH, index);
    let cx = x;
    texts.forEach((t, i) => {
      c.text(t, cx + style.padX, c.y + style.padY, widths[i]! - style.padX * 2, {
        ...style.cell,
        align: columns[i]!.align ?? "left",
      });
      if (style.columnLines && i > 0) c.vline(cx, c.y, c.y + rowH, style.columnLines);
      cx += widths[i]!;
    });
    c.y += rowH;
  });
}

/* ------------------------------------------------------------------ fotos */

export type PhotoGridStyle = {
  cols: number;
  gap: number;
  height: number;
  radius: number;
  caption: TextStyle;
  captionGap: number;
  /** Texto antes da legenda (ex.: "Antes · "). */
  prefix?: (photo: ReportImage) => string;
  border?: string;
};

export function photoGridHeight(c: Canvas, count: number, style: PhotoGridStyle): number {
  if (count === 0) return 0;
  const rows = Math.ceil(count / style.cols);
  const rowH = style.height + style.captionGap + c.lineHeight(style.caption);
  return rows * rowH + (rows - 1) * style.gap;
}

/** Grade de fotos (corta as sobras para todas ficarem do mesmo tamanho). */
export function photoGrid(
  c: Canvas,
  photos: ReportImage[],
  x: number,
  y: number,
  width: number,
  style: PhotoGridStyle,
): number {
  const colW = (width - style.gap * (style.cols - 1)) / style.cols;
  const rowH = style.height + style.captionGap + c.lineHeight(style.caption);
  photos.forEach((photo, index) => {
    const col = index % style.cols;
    const row = Math.floor(index / style.cols);
    const px = x + col * (colW + style.gap);
    const py = y + row * (rowH + style.gap);
    c.rect(px, py, colW, style.height, { fill: GRAY.photoBg, radius: style.radius });
    c.imageCover(photo.data, px, py, colW, style.height, style.radius);
    if (style.border)
      c.rect(px, py, colW, style.height, { stroke: style.border, radius: style.radius });
    const caption = `${style.prefix?.(photo) ?? ""}${photo.caption}`;
    c.line(caption, px, py + style.height + style.captionGap, colW, style.caption);
  });
  return photoGridHeight(c, photos.length, style);
}

/* ------------------------------------------------------------------ assinatura */

export type SignatureStyle = {
  imageHeight: number;
  name: TextStyle;
  sub: TextStyle;
  lineColor: string;
};

export function signatureHeight(c: Canvas, style: SignatureStyle): number {
  return style.imageHeight + 6 + c.lineHeight(style.name) + 2 + c.lineHeight(style.sub);
}

/**
 * Assinatura: imagem desenhada na tela, linha, nome e "assinado na tela em ...".
 * Sem assinatura digital: fica a linha em branco para assinar no papel.
 */
export function signature(
  c: Canvas,
  sig: { image: Buffer; name: string; signedAt: string } | null,
  fallbackName: string,
  subtitle: (sig: { signedAt: string } | null) => string,
  x: number,
  y: number,
  width: number,
  style: SignatureStyle,
): number {
  if (sig) c.imageFit(sig.image, x, y, Math.min(width, 260), style.imageHeight);
  const lineY = y + style.imageHeight + 2;
  c.hline(x, x + width, lineY, style.lineColor, 1.5);
  const nameY = lineY + 4;
  c.line(sig?.name ?? fallbackName, x, nameY, width, style.name);
  c.line(subtitle(sig), x, nameY + c.lineHeight(style.name) + 2, width, style.sub);
  return signatureHeight(c, style);
}

export function customerSubtitle(sig: { signedAt: string } | null): string {
  return sig ? `Assinado na tela · ${sig.signedAt.replace(" às ", " ")}` : "Sem assinatura digital";
}

export function technicianSubtitle(sig: { signedAt: string } | null): string {
  return sig ? `Técnico · ${sig.signedAt}` : "Técnico responsável";
}

/** Frase de confirmação do cliente (igual em todos os modelos). */
export const CONFIRMATION_TEXT =
  "Declaro que o serviço descrito neste relatório foi realizado e que recebi o equipamento funcionando.";

/** Explicação do QR (igual em todos os modelos). */
export function verifyText(data: ReportData): string {
  return `Aponte a câmera para o QR code ou acesse o endereço abaixo para confirmar que este relatório foi emitido por ${data.company.name} e não foi alterado.`;
}
