// Os 5 modelos do PDF da OS (desenho aprovado no quadro "Modelo do PDF da OS"):
// 1 Clássico, 2 Faixa, 3 Minimalista, 4 Compacto (página única), 5 Formulário.
// Todos recebem o MESMO ReportData; só muda o desenho. Medidas em "px" do desenho (794 de
// largura), convertidas para pontos pelo Canvas.
import type { ReportData, ReportTemplate } from "../report-data.js";
import { equipmentText, shortUrl } from "../report-data.js";
import {
  CONFIRMATION_TEXT,
  companyLines,
  customerSubtitle,
  DASH,
  fieldGrid,
  borderedGrid,
  itemsTable,
  logo,
  photoGrid,
  photoGridHeight,
  signature,
  signatureHeight,
  technicianSubtitle,
  verifyText,
  type Column,
  type Field,
  type GridStyle,
  type PhotoGridStyle,
  type SignatureStyle,
} from "./blocks.js";
import { Canvas, GRAY, onColor, PAGE_H, PAGE_W, tint, type TextStyle } from "./canvas.js";

/** Cores derivadas da cor da empresa (iguais ao desenho: cor + 8% e + 33%). */
function palette(data: ReportData) {
  return {
    brand: data.brandColor,
    soft: tint(data.brandColor, 0.08),
    border: tint(data.brandColor, 0.33),
    on: onColor(data.brandColor),
  };
}

const p = (size: number, extra: Partial<TextStyle> = {}): TextStyle => ({ size, ...extra });

function problemFields(data: ReportData) {
  return {
    problem: data.problem,
    work: data.workPerformed ?? "Não informado.",
    notes: data.notes ?? "Sem observações.",
  };
}

/**
 * Colunas padrão da tabela de itens. Sem preços (interruptor desligado), a tabela fica só
 * com descrição e quantidade.
 */
function columns(
  data: ReportData,
  qty: number,
  money: number,
  unitTitle = "Valor unit.",
): Column[] {
  const base: Column[] = [
    { title: "Descrição", width: 0, value: (i) => i.description },
    { title: "Qtd", width: qty, align: "right", value: (i) => i.quantity },
  ];
  if (!data.show.prices) return base;
  return [
    ...base,
    { title: unitTitle, width: money, align: "right", value: (i) => i.unitPrice },
    { title: "Total", width: money, align: "right", value: (i) => i.total },
  ];
}

/** Campo "Orçamento aprovado em" (só nas OS com orçamento aprovado). */
function approvedField(data: ReportData, label: string, span: number): Field[] {
  return data.quoteApprovedDate ? [{ label, value: data.quoteApprovedDate, span }] : [];
}

/** Campos do cliente com o documento só se o interruptor estiver ligado. */
function documentField(data: ReportData): Field[] {
  return data.show.customerDocument ? [{ label: "Documento", value: data.customer.document }] : [];
}

/**
 * Caixas lado a lado com a mesma altura (Pagamento | Garantia). Só as que existem: uma
 * sozinha ocupa a largura toda; nenhuma = nada desenhado. Devolve a altura usada.
 */
function sideBoxes(
  c: Canvas,
  boxes: { draw: (x: number, y: number, w: number) => void; height: (w: number) => number }[],
  X: number,
  W: number,
  gap: number,
  frame: (x: number, y: number, w: number, h: number) => void,
) {
  if (!boxes.length) return 0;
  const w = (W - gap * (boxes.length - 1)) / boxes.length;
  const h = Math.max(...boxes.map((b) => b.height(w)));
  c.ensure(h);
  boxes.forEach((box, i) => {
    const x = X + i * (w + gap);
    frame(x, c.y, w, h);
    box.draw(x, c.y, w);
  });
  return h;
}

/** Rodapé padrão: texto à esquerda e "Página X de Y" à direita. */
function footer(
  c: Canvas,
  page: number,
  total: number,
  left: string,
  options: { x: number; line: boolean; right?: string; style?: TextStyle },
) {
  const style = options.style ?? p(10.5, { color: GRAY.soft });
  const y = PAGE_H - 44;
  if (options.line) c.hline(options.x, PAGE_W - options.x, y - 12);
  const right = options.right ?? `Página ${page} de ${total}`;
  const rightW = c.width(right, style) + 4;
  c.line(left, options.x, y, PAGE_W - options.x * 2 - rightW - 16, style);
  c.line(right, PAGE_W - options.x - rightW, y, rightW, { ...style, align: "right" });
}

function generatedLine(data: ReportData) {
  return `${data.code} · Gerado por Gerenciador OS em ${data.generatedAt}`;
}

/* ================================================================== 1. CLÁSSICO */

function classic(c: Canvas, data: ReportData) {
  const col = palette(data);
  const X = 48;
  const W = PAGE_W - X * 2;
  const half = (W - 14) / 2;
  const title = (text: string, x: number, y: number, w = W) =>
    c.line(text, x, y, w, p(12, { font: "XB", color: col.brand, spacing: 0.5 }));
  const titleH = c.lineHeight(p(12, { font: "XB" }));

  // Topo das páginas seguintes (fotos, assinatura, QR e continuação).
  c.continuation = (cv) => {
    cv.rect(0, 0, PAGE_W, 8, { fill: col.brand });
    logo(cv, data, X, 24, 36, 36, 8);
    cv.line(data.company.name, X + 46, 34, 360, p(13, { font: "B" }));
    cv.line(`${data.code} · Relatório de atendimento`, PAGE_W - X - 260, 35, 260, {
      ...p(12, { color: GRAY.muted }),
      align: "right",
    });
    cv.hline(X, PAGE_W - X, 74);
    return 94;
  };

  // ---------- página 1: cabeçalho
  c.rect(0, 0, PAGE_W, 8, { fill: col.brand });
  logo(c, data, X, 40, 72, 72, 12);
  const tx = X + 88;
  const rightW = 230;
  const leftW = PAGE_W - X - rightW - tx - 16;
  let ty = 42;
  ty += c.text(data.company.name, tx, ty, leftW, p(18, { font: "B" })) + 3;
  for (const line of companyLines(data)) {
    c.line(line, tx, ty, leftW, p(11.5, { color: GRAY.soft }));
    ty += c.lineHeight(p(11.5)) + 3;
  }
  const rx = PAGE_W - X - rightW;
  c.line("RELATÓRIO DE ATENDIMENTO", rx, 42, rightW, {
    ...p(10, { font: "SB", color: col.brand, spacing: 0.8 }),
    align: "right",
  });
  c.line(data.code, rx, 58, rightW, { ...p(26, { font: "B" }), align: "right" });
  const pill = `Concluída em ${data.completedDate}`;
  const pillStyle = p(11.5, { font: "B" });
  const pillW = c.width(pill, pillStyle) + 40;
  c.rect(PAGE_W - X - pillW, 96, pillW, 24, { fill: col.soft, stroke: col.border, radius: 12 });
  c.check(PAGE_W - X - pillW + 9, 102, 12, GRAY.text);
  c.line(pill, PAGE_W - X - pillW + 26, 101, pillW - 30, pillStyle);
  c.y = Math.max(ty, 120) + 20;

  // ---------- cliente e atendimento
  const grid: GridStyle = {
    cols: 2,
    gapX: 14,
    gapY: 10,
    between: 2,
    label: { ...p(10, { font: "SB", color: GRAY.label, spacing: 0.8 }), upper: true },
    value: p(13),
  };
  const customer: Field[] = [
    { label: "Nome", value: data.customer.name, span: 2 },
    ...documentField(data),
    { label: "Telefone", value: data.customer.phone },
    { label: "Endereço do atendimento", value: data.customer.address, span: 2 },
  ];
  const service: Field[] = [
    { label: "Técnico responsável", value: data.technicianName, span: 2 },
    { label: "Data", value: data.date },
    ...(data.show.times ? [{ label: "Horário", value: data.timeRange }] : []),
    { label: "Tipo de serviço", value: data.serviceType, span: 2 },
    ...approvedField(data, "Orçamento aprovado em", 2),
  ];
  const inner = half - 32;
  const boxH =
    Math.max(
      fieldGrid(c, customer, 0, 0, inner, grid, true),
      fieldGrid(c, service, 0, 0, inner, grid, true),
    ) +
    titleH +
    10 +
    28;
  c.ensure(boxH);
  [
    { name: "CLIENTE", fields: customer, x: X },
    { name: "ATENDIMENTO", fields: service, x: X + half + 14 },
  ].forEach((box) => {
    c.rect(box.x, c.y, half, boxH, { stroke: GRAY.line, radius: 10 });
    title(box.name, box.x + 16, c.y + 14, inner);
    fieldGrid(c, box.fields, box.x + 16, c.y + 14 + titleH + 10, inner, grid);
  });
  c.y += boxH + 20;

  // ---------- problema e serviço
  const texts = problemFields(data);
  const para = p(12.5, { color: GRAY.body, lineGap: 4 });
  const textH = Math.max(c.measure(texts.problem, half, para), c.measure(texts.work, half, para));
  c.ensure(titleH + 6 + textH);
  title("PROBLEMA RELATADO", X, c.y, half);
  title("SERVIÇO REALIZADO", X + half + 14, c.y, half);
  c.text(texts.problem, X, c.y + titleH + 6, half, para);
  c.text(texts.work, X + half + 14, c.y + titleH + 6, half, para);
  c.y += titleH + 6 + textH + 20;

  // ---------- equipamentos atendidos (só se houver)
  const equipment = equipmentText(data);
  if (equipment) {
    const eqH = c.measure(equipment, W, para);
    c.ensure(titleH + 6 + eqH);
    title("EQUIPAMENTOS ATENDIDOS", X, c.y);
    c.text(equipment, X, c.y + titleH + 6, W, para);
    c.y += titleH + 6 + eqH + 20;
  }

  // ---------- itens e total
  c.ensure(titleH + 6 + 80);
  title("SERVIÇOS E MATERIAIS", X, c.y);
  c.y += titleH + 6;
  itemsTable(c, data, X, W, columns(data, 60, 110), {
    head: p(10, { font: "B", color: GRAY.soft, spacing: 0.8 }),
    cell: p(12.5),
    padX: 10,
    padY: 8,
    headBackground: (cv, x, y, w, h) => {
      cv.rect(x, y, w, h, { fill: col.soft });
      cv.hline(x, x + w, y + h);
    },
    rowBackground: (cv, x, y, w, h) => cv.hline(x, x + w, y + h),
  });
  if (data.show.prices) {
    c.ensure(50);
    c.y += 10;
    c.rect(PAGE_W - X - 280, c.y, 280, 40, { fill: col.brand, radius: 8 });
    c.line("TOTAL", PAGE_W - X - 268, c.y + 12, 100, p(13, { font: "B", color: col.on }));
    c.line(data.total, PAGE_W - X - 200, c.y + 10, 188, {
      ...p(17, { font: "B", color: col.on }),
      align: "right",
    });
    c.y += 40;
  }
  c.y += 20;

  // ---------- pagamento e garantia (só as caixas que existem; uma sozinha ocupa a linha)
  const value = p(13);
  const small = p(11.5, { color: GRAY.soft, lineGap: 3 });
  const terms = data.warranty && data.warrantyTerms ? data.warrantyTerms : "";
  const boxBody = 28 + titleH + 8;
  const pwBoxes: Parameters<typeof sideBoxes>[1] = [];
  if (data.show.payment) {
    const payment = data.payment ?? "Não informado";
    pwBoxes.push({
      height: (w) => boxBody + c.measure(payment, w - 32, value),
      draw: (x, y, w) => {
        title("PAGAMENTO", x + 16, y + 14, w - 32);
        c.text(payment, x + 16, y + 14 + titleH + 8, w - 32, value);
      },
    });
  }
  if (data.warranty) {
    const warranty = data.warranty;
    pwBoxes.push({
      height: (w) =>
        boxBody +
        c.measure(warranty, w - 32, value) +
        (terms ? 4 + c.measure(terms, w - 32, small) : 0),
      draw: (x, y, w) => {
        title("GARANTIA", x + 16, y + 14, w - 32);
        const wh = c.text(warranty, x + 16, y + 14 + titleH + 8, w - 32, value);
        if (terms) c.text(terms, x + 16, y + 14 + titleH + 8 + wh + 4, w - 32, small);
      },
    });
  }
  const pwH = sideBoxes(c, pwBoxes, X, W, 14, (x, y, w, h) =>
    c.rect(x, y, w, h, { stroke: GRAY.line, radius: 10 }),
  );
  if (pwH) c.y += pwH + 20;

  // ---------- página 2: fotos, observações, assinatura e QR. Sem fotos, não abre página
  // nova: o resto continua logo abaixo (sem buraco).
  if (data.show.photos) {
    c.newPage();
    title("FOTOS DO SERVIÇO", X, c.y);
    c.y += titleH + 10;
    const photoStyle: PhotoGridStyle = {
      cols: 2,
      gap: 10,
      height: 150,
      radius: 8,
      caption: p(11, { color: GRAY.muted }),
      captionGap: 5,
      border: GRAY.lineDark,
    };
    twoPhaseColumns(c, data, X, W, photoStyle, (label, x, y, dark) => {
      const style = p(10, { font: "XB", color: "#ffffff", spacing: 0.8 });
      const w = c.width(label, style) + 16;
      c.rect(x, y, w, 20, { fill: dark ? GRAY.muted : col.brand, radius: 4 });
      c.line(label, x + 8, y + 4, w, style);
      return 28;
    });
    c.y += 20;
  }

  if (data.show.technicianNotes) {
    const notesH = c.measure(texts.notes, W, para);
    c.ensure(titleH + 6 + notesH);
    title("OBSERVAÇÕES DO TÉCNICO", X, c.y);
    c.text(texts.notes, X, c.y + titleH + 6, W, para);
    c.y += titleH + 6 + notesH + 20;
  }

  const sigStyle: SignatureStyle = {
    imageHeight: 62,
    name: p(12.5, { font: "B" }),
    sub: p(11, { color: GRAY.soft }),
    lineColor: GRAY.text,
  };
  const declaration = p(12, { color: GRAY.muted, lineGap: 3 });
  const confH =
    32 +
    titleH +
    14 +
    c.measure(CONFIRMATION_TEXT, W - 36, declaration) +
    14 +
    signatureHeight(c, sigStyle);
  c.ensure(confH);
  c.rect(X, c.y, W, confH, { stroke: GRAY.line, radius: 10 });
  let cy = c.y + 16;
  title("CONFIRMAÇÃO DO CLIENTE", X + 18, cy, W - 36);
  cy += titleH + 14;
  cy += c.text(CONFIRMATION_TEXT, X + 18, cy, W - 36, declaration) + 14;
  // Sem a assinatura do técnico, a do cliente ocupa a largura toda.
  const withTech = data.show.technicianSignature;
  const sigW = withTech ? (W - 36 - 28) / 2 : W - 36;
  signature(
    c,
    data.customerSignature,
    data.customer.name,
    customerSubtitle,
    X + 18,
    cy,
    sigW,
    sigStyle,
  );
  if (withTech) {
    signature(
      c,
      data.technicianSignature,
      data.technicianName ?? DASH,
      technicianSubtitle,
      X + 18 + sigW + 28,
      cy,
      sigW,
      sigStyle,
    );
  }
  c.y += confH + 20;

  verifyBox(c, data, X, W, { fill: col.soft, stroke: col.border, radius: 10, qr: 104 });

  c.footers((cv, page, total) =>
    footer(cv, page, total, generatedLine(data), { x: X, line: true }),
  );
}

/**
 * Fotos em duas colunas (ANTES | DEPOIS), cada uma com sua grade. Sem nenhuma foto: aviso.
 * badge desenha o rótulo da coluna e devolve a altura usada.
 */
function twoPhaseColumns(
  c: Canvas,
  data: ReportData,
  X: number,
  W: number,
  style: PhotoGridStyle,
  badge: (label: string, x: number, y: number, dark: boolean) => number,
  gap = 16,
) {
  if (!data.photosBefore.length && !data.photosAfter.length) {
    c.ensure(20);
    c.line("Nenhuma foto registrada nesta OS.", X, c.y, W, p(12.5, { color: GRAY.soft }));
    c.y += 20;
    return;
  }
  const colW = (W - gap) / 2;
  const rowH = style.height + style.captionGap + c.lineHeight(style.caption);
  // Uma "faixa" de fotos por vez (2 por coluna), assim a grade pode continuar na outra página.
  const perRow = style.cols;
  const rows = Math.max(
    Math.ceil(data.photosBefore.length / perRow),
    Math.ceil(data.photosAfter.length / perRow),
    1,
  );
  c.ensure(28 + rowH);
  const b1 = badge("ANTES", X, c.y, true);
  badge("DEPOIS", X + colW + gap, c.y, false);
  c.y += b1;
  for (let r = 0; r < rows; r++) {
    c.ensure(rowH);
    const slice = (list: typeof data.photosBefore) => list.slice(r * perRow, (r + 1) * perRow);
    const before = slice(data.photosBefore);
    const after = slice(data.photosAfter);
    if (r === 0 && !before.length) {
      c.line("Sem fotos de antes.", X, c.y + 4, colW, p(11.5, { color: GRAY.soft }));
    }
    if (r === 0 && !after.length) {
      c.line("Sem fotos de depois.", X + colW + gap, c.y + 4, colW, p(11.5, { color: GRAY.soft }));
    }
    photoGrid(c, before, X, c.y, colW, style);
    photoGrid(c, after, X + colW + gap, c.y, colW, style);
    c.y += rowH + (r < rows - 1 ? style.gap : 0);
  }
}

/** Caixa "Documento verificável" com QR, explicação e endereço. */
function verifyBox(
  c: Canvas,
  data: ReportData,
  X: number,
  W: number,
  look: { fill?: string; stroke?: string; radius: number; qr: number; pad?: number },
) {
  const pad = look.pad ?? 18;
  const textW = W - pad * 2 - look.qr - 18 - 12;
  const body = p(12, { color: GRAY.body, lineGap: 3 });
  const urlStyle = p(12, { font: "B" });
  const textH =
    c.lineHeight(p(13.5, { font: "B" })) +
    5 +
    c.measure(verifyText(data), textW, body) +
    5 +
    c.measure(shortUrl(data.verifyUrl), textW, urlStyle);
  const h = Math.max(look.qr + 12, textH) + pad * 2 - 4;
  c.ensure(h);
  c.rect(X, c.y, W, h, {
    ...(look.fill ? { fill: look.fill } : {}),
    ...(look.stroke ? { stroke: look.stroke } : {}),
    radius: look.radius,
  });
  const qx = X + pad;
  const qy = c.y + (h - look.qr - 12) / 2;
  c.rect(qx, qy, look.qr + 12, look.qr + 12, { fill: "#ffffff", radius: 6 });
  c.qr(data.verifyUrl, qx + 6, qy + 6, look.qr);
  const tx = qx + look.qr + 12 + 18;
  let ty = c.y + (h - textH) / 2;
  ty += c.text("Documento verificável", tx, ty, textW, p(13.5, { font: "B" })) + 5;
  ty += c.text(verifyText(data), tx, ty, textW, body) + 5;
  c.text(shortUrl(data.verifyUrl), tx, ty, textW, urlStyle);
  c.y += h;
}

/* ================================================================== 2. FAIXA */

function band(c: Canvas, data: ReportData) {
  const col = palette(data);
  const X = 48;
  const W = PAGE_W - X * 2;
  const heading = p(15, { font: "XB" });
  const para = p(13, { color: GRAY.body, lineGap: 4 });

  c.continuation = (cv) => {
    cv.rect(0, 0, PAGE_W, 64, { fill: col.brand });
    cv.line(data.company.name, X, 24, 420, p(14, { font: "B", color: col.on }));
    cv.line(`${data.code} · Relatório de atendimento`, PAGE_W - X - 260, 25, 260, {
      ...p(12, { color: col.on }),
      align: "right",
    });
    return 64 + 28;
  };

  // ---------- faixa colorida do topo
  const bandH = 214;
  c.rect(0, 0, PAGE_W, bandH, { fill: col.brand });
  logo(c, data, X, 36, 60, 60, 12, { padding: 6, background: "#ffffff" });
  c.line(data.company.name, X + 74, 44, 440, p(17, { font: "B", color: col.on }));
  const sub = [data.company.document, data.company.contact].filter(Boolean).join(" · ");
  c.line(sub, X + 74, 68, 440, p(11.5, { color: col.on }));
  // Endereço da empresa numa linha própria (cabe ao lado da logo, acima do título).
  if (data.company.address) {
    c.line(data.company.address, X + 74, 86, 440, p(11.5, { color: col.on }));
  }
  const status = "Concluída";
  const st = p(12, { font: "B" });
  const sw = c.width(status, st) + 24;
  c.rect(PAGE_W - X - sw, 53, sw, 26, { fill: "#ffffff", radius: 13 });
  c.line(status, PAGE_W - X - sw + 12, 59, sw, st);
  c.line(
    "RELATÓRIO DE ATENDIMENTO",
    X,
    120,
    400,
    p(11, { font: "B", color: col.on, spacing: 1.5 }),
  );
  c.line(data.code, X, 136, 420, p(44, { font: "XB", color: col.on }));
  const when = [data.date, data.show.times ? data.timeRange : null].filter(Boolean).join(" · ");
  c.line(when, PAGE_W - X - 300, 150, 300, { ...p(12.5, { color: col.on }), align: "right" });
  c.line(`Técnico: ${data.technicianName ?? DASH}`, PAGE_W - X - 300, 170, 300, {
    ...p(12.5, { color: col.on }),
    align: "right",
  });
  c.y = bandH + 28;

  // ---------- 3 cartões
  const cardW = (W - 24) / 3;
  const label = p(10, { font: "SB", color: GRAY.label, spacing: 0.8 });
  const cards = [
    {
      label: "CLIENTE",
      value: data.customer.name,
      sub:
        [data.customer.phone, data.show.customerDocument ? data.customer.document : null]
          .filter(Boolean)
          .join(" · ") || DASH,
      bold: true,
    },
    { label: "LOCAL", value: data.customer.address ?? DASH, sub: "", bold: false },
    // O pagamento fica só embaixo da tabela, ao lado do total (sem repetir aqui).
    {
      label: "SERVIÇO",
      value: data.serviceType ?? DASH,
      sub: data.quoteApprovedDate ? `Orçamento aprovado em ${data.quoteApprovedDate}` : "",
      bold: false,
    },
  ];
  const cardInner = cardW - 32;
  const cardH =
    28 +
    Math.max(
      ...cards.map(
        (card) =>
          c.lineHeight(label) +
          2 +
          c.measure(card.value, cardInner, p(13, { font: card.bold ? "B" : "R" })) +
          (card.sub ? 2 + c.measure(card.sub, cardInner, p(12)) : 0),
      ),
    );
  c.ensure(cardH);
  cards.forEach((card, i) => {
    const x = X + i * (cardW + 12);
    c.rect(x, c.y, cardW, cardH, { fill: GRAY.card, radius: 12 });
    let y = c.y + 14;
    c.line(card.label, x + 16, y, cardInner, label);
    y += c.lineHeight(label) + 2;
    y += c.text(card.value, x + 16, y, cardInner, p(13, { font: card.bold ? "B" : "R" })) + 2;
    if (card.sub) c.text(card.sub, x + 16, y, cardInner, p(12, { color: GRAY.soft }));
  });
  c.y += cardH + 22;

  // ---------- relato e serviço
  const texts = problemFields(data);
  const bandEquipment = equipmentText(data);
  for (const [name, text] of [
    ["O que o cliente relatou", texts.problem],
    ["O que foi feito", texts.work],
    // Equipamentos atendidos: só se houver (sem linha vazia).
    ...(bandEquipment ? ([["Equipamentos atendidos", bandEquipment]] as const) : []),
  ] as const) {
    const h = c.lineHeight(heading) + 4 + c.measure(text, W, para);
    c.ensure(h);
    c.line(name, X, c.y, W, heading);
    c.text(text, X, c.y + c.lineHeight(heading) + 4, W, para);
    c.y += h + 12;
  }
  c.y += 10;

  // ---------- tabela com cabeçalho colorido e linhas zebradas
  itemsTable(
    c,
    data,
    X,
    W,
    [
      { ...columns(data, 60, 110)[0]!, title: "Serviços e materiais" },
      ...columns(data, 60, 110).slice(1),
    ],
    {
      head: p(10, { font: "B", color: col.on, spacing: 0.8 }),
      cell: p(12.5),
      padX: 12,
      padY: 9,
      headBackground: (cv, x, y, w, h) => cv.rect(x, y, w, h, { fill: col.brand, radius: 6 }),
      rowBackground: (cv, x, y, w, h, i) => {
        if (i % 2 === 1) cv.rect(x, y, w, h, { fill: GRAY.zebra });
        cv.hline(x, x + w, y + h);
      },
    },
  );
  // Pagamento à esquerda e total à direita; sem um deles, o outro fica sozinho na linha.
  const payText = data.show.payment ? `Pagamento: ${data.payment ?? "não informado"}` : null;
  const payStyle = p(12, { color: GRAY.muted, lineGap: 3 });
  if (data.show.prices) {
    c.ensure(70);
    c.y += 14;
    if (payText) c.text(payText, X, c.y + 14, W - 300, payStyle);
    c.line("TOTAL", PAGE_W - X - 300, c.y, 300, { ...label, align: "right" });
    c.line(data.total, PAGE_W - X - 300, c.y + 12, 300, {
      ...p(32, { font: "XB", color: col.brand }),
      align: "right",
    });
    c.y += 56 + 22;
  } else if (payText) {
    const ph = c.measure(payText, W, payStyle);
    c.ensure(ph + 14);
    c.y += 14;
    c.text(payText, X, c.y, W, payStyle);
    c.y += ph + 22;
  } else {
    c.y += 22;
  }

  // ---------- garantia (só se a OS tem garantia)
  if (data.warranty) {
    const warranty = `Garantia de ${data.warranty}.${data.warrantyTerms ? ` ${data.warrantyTerms}` : ""}`;
    const wStyle = p(12.5, { lineGap: 3 });
    const wh = c.measure(warranty, W - 36, wStyle) + 28;
    c.ensure(wh);
    c.rect(X, c.y, W, wh, { fill: col.soft, stroke: col.border, radius: 12 });
    c.text(warranty, X + 18, c.y + 14, W - 36, wStyle);
    c.y += wh + 22;
  }

  // ---------- página 2 (só abre página nova se houver fotos)
  if (data.show.photos) {
    c.newPage();
    c.line("Fotos do serviço", X, c.y, W, heading);
    c.y += c.lineHeight(heading) + 10;
    twoPhaseColumns(
      c,
      data,
      X,
      W,
      {
        cols: 2,
        gap: 10,
        height: 150,
        radius: 12,
        caption: p(11, { color: GRAY.muted }),
        captionGap: 5,
      },
      (text, x, y, dark) => {
        c.line(text === "ANTES" ? "Antes" : "Depois", x, y, 200, {
          ...p(13, { font: "B", color: dark ? GRAY.muted : col.brand }),
        });
        return 24;
      },
    );
    c.y += 22;
  }
  if (data.show.technicianNotes) {
    const notesH = c.lineHeight(heading) + 4 + c.measure(texts.notes, W, para);
    c.ensure(notesH);
    c.line("Observações", X, c.y, W, heading);
    c.text(texts.notes, X, c.y + c.lineHeight(heading) + 4, W, para);
    c.y += notesH + 22;
  }

  const sigStyle: SignatureStyle = {
    imageHeight: 62,
    name: p(12.5, { font: "B" }),
    sub: p(11, { color: GRAY.soft }),
    lineColor: GRAY.text,
  };
  const cardSigH = 28 + c.lineHeight(label) + 8 + signatureHeight(c, sigStyle);
  c.ensure(c.lineHeight(heading) + 8 + c.measure(CONFIRMATION_TEXT, W, p(12)) + 10 + cardSigH);
  c.line("Confirmação", X, c.y, W, heading);
  c.y += c.lineHeight(heading) + 4;
  c.y += c.text(CONFIRMATION_TEXT, X, c.y, W, p(12, { color: GRAY.muted, lineGap: 3 })) + 10;
  // Sem a assinatura do técnico, o cartão do cliente ocupa a largura toda.
  const withTech = data.show.technicianSignature;
  const sw2 = withTech ? (W - 12) / 2 : W;
  [
    {
      x: X,
      title: "CLIENTE",
      sig: data.customerSignature,
      name: data.customer.name,
      sub: customerSubtitle,
    },
    ...(withTech
      ? [
          {
            x: X + sw2 + 12,
            title: "TÉCNICO",
            sig: data.technicianSignature,
            name: data.technicianName ?? DASH,
            sub: technicianSubtitle,
          },
        ]
      : []),
  ].forEach((card) => {
    c.rect(card.x, c.y, sw2, cardSigH, { fill: GRAY.card, radius: 12 });
    c.line(card.title, card.x + 16, c.y + 14, sw2 - 32, label);
    signature(
      c,
      card.sig,
      card.name,
      card.sub,
      card.x + 16,
      c.y + 14 + c.lineHeight(label) + 8,
      sw2 - 32,
      sigStyle,
    );
  });
  c.y += cardSigH + 22;

  verifyBox(c, data, X, W, { fill: col.soft, stroke: col.border, radius: 12, qr: 104 });

  c.footers((cv, page, total) =>
    footer(cv, page, total, generatedLine(data), { x: X, line: true }),
  );
}

/* ================================================================== 3. MINIMALISTA */

function minimal(c: Canvas, data: ReportData) {
  const col = palette(data);
  const X = 72;
  const W = PAGE_W - X * 2;
  const labelW = 150;
  const cx = X + labelW + 24;
  const cw = W - labelW - 24;
  const label = p(10, { color: GRAY.label, spacing: 1.4 });
  const body = p(13, { lineGap: 4 });
  const soft = p(13, { color: GRAY.soft, lineGap: 4 });

  c.continuation = (cv) => {
    cv.line(data.company.name, X, 48, 400, p(11.5, { color: GRAY.soft }));
    cv.line(data.code, PAGE_W - X - 200, 48, 200, {
      ...p(11.5, { color: GRAY.soft }),
      align: "right",
    });
    return 96;
  };

  /** Linha "RÓTULO | conteúdo" com divisória em cima; conteúdo desenhado pela função. */
  const row = (name: string, height: number, draw: (y: number) => void) => {
    c.ensure(height + 28);
    c.hline(X, PAGE_W - X, c.y);
    c.line(name.toUpperCase(), X, c.y + 16, labelW, label);
    draw(c.y + 14);
    c.y += height + 28;
  };
  const textRow = (name: string, main: string, extra?: string) => {
    const h = c.measure(main, cw, body) + (extra ? c.measure(extra, cw, soft) : 0);
    row(name, h, (y) => {
      const mh = c.text(main, cx, y, cw, body);
      if (extra) c.text(extra, cx, y + mh, cw, soft);
    });
  };

  // ---------- página 1
  if (data.logo) c.imageFit(data.logo, X, 64, 110, 44);
  else logo(c, data, X, 64, 44, 44, 4);
  let ry = 64;
  // Nome, documento, contato e endereço da empresa, alinhados à direita.
  for (const line of [data.company.name, ...companyLines(data)]) {
    c.line(line, PAGE_W - X - 360, ry, 360, { ...p(11.5, { color: GRAY.soft }), align: "right" });
    ry += c.lineHeight(p(11.5)) + 4;
  }
  c.y = Math.max(ry, 108) + 48;
  c.doc
    .save()
    .circle(X + 4, c.y + 6, 4)
    .fill(col.brand)
    .restore();
  c.line("RELATÓRIO DE ATENDIMENTO · CONCLUÍDA", X + 18, c.y, 500, label);
  c.y += 20;
  c.line(data.code, X, c.y, W, p(46, { color: GRAY.text }));
  c.y += c.lineHeight(p(46)) + 4;
  c.line(
    [data.completedLongDate, data.show.times ? data.timeRange : null].filter(Boolean).join(", "),
    X,
    c.y,
    W,
    p(13, { color: GRAY.soft }),
  );
  c.y += 52;

  const texts = problemFields(data);
  const customerLine = [
    data.customer.name,
    data.show.customerDocument ? data.customer.document : null,
    data.customer.phone,
  ]
    .filter(Boolean)
    .join(" · ");
  textRow("Cliente", customerLine, data.customer.address ?? undefined);
  const serviceLine = [
    data.serviceType,
    data.quoteApprovedDate ? `Orçamento aprovado em ${data.quoteApprovedDate}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  textRow("Técnico", data.technicianName ?? DASH, serviceLine || undefined);
  textRow("Relato", texts.problem);
  textRow("Serviço", texts.work);
  const minimalEquipment = equipmentText(data);
  if (minimalEquipment) textRow("Equipamentos", minimalEquipment);

  // Itens: descrição (com quantidade x valor embaixo) e total à direita. Sem preços: a
  // descrição ocupa a linha toda e embaixo vai só a quantidade.
  const prices = data.show.prices;
  const amountW = 120;
  const descW = prices ? cw - amountW - 12 : cw;
  const detail = p(11, { color: GRAY.soft });
  const itemH = (item: ReportData["items"][number]) =>
    c.measure(item.description, descW, p(13)) + (item.quantity ? c.lineHeight(detail) + 2 : 0) + 10;
  const items = data.items.length
    ? data.items
    : [{ description: "Nenhum item lançado nesta OS.", quantity: "", unitPrice: "", total: "" }];
  // Os itens entram em blocos que cabem na página (a lista pode ser longa).
  let first = true;
  let index = 0;
  while (index < items.length) {
    let h = 0;
    const start = index;
    while (
      index < items.length &&
      (h + itemH(items[index]!) + 28 <= c.remaining || index === start)
    ) {
      h += itemH(items[index]!);
      index++;
    }
    const chunk = items.slice(start, index);
    row(first ? "Itens" : "Itens (cont.)", h, (y) => {
      let iy = y;
      for (const item of chunk) {
        const dh = c.text(item.description, cx, iy, descW, p(13));
        if (item.quantity) {
          const qty = prices ? `${item.quantity} × ${item.unitPrice}` : `Qtd: ${item.quantity}`;
          c.line(qty, cx, iy + dh + 2, descW, detail);
        }
        if (prices) c.line(item.total, cx + descW + 12, iy, amountW, { ...p(13), align: "right" });
        iy += itemH(item);
      }
    });
    first = false;
  }
  const payment = data.show.payment ? data.payment : null;
  c.hline(X, PAGE_W - X, c.y);
  if (prices) {
    c.ensure(70);
    c.y += 22;
    c.line(`TOTAL${payment ? ` · ${payment.toUpperCase()}` : ""}`, X, c.y + 14, 380, label);
    const totalStyle = p(30, { color: GRAY.text });
    const tw = c.width(data.total, totalStyle);
    c.line(data.total, PAGE_W - X - tw - 2, c.y, tw + 2, totalStyle);
    c.y += 58;
  } else if (data.show.payment) {
    // Sem preços: o pagamento vira uma linha "PAGAMENTO | Pix — pago".
    textRow("Pagamento", payment ?? "Não informado");
  } else if (data.warranty) {
    // Só espaço para o texto da garantia; sem ela, a próxima linha usa o mesmo traço.
    c.y += 22;
  }
  if (data.warranty) {
    const warranty = `Garantia de ${data.warranty}.${data.warrantyTerms ? ` ${data.warrantyTerms}` : ""}`;
    const wh = c.measure(warranty, W, p(12, { lineGap: 4 }));
    c.ensure(wh);
    c.text(warranty, X, c.y, W, p(12, { color: GRAY.soft, lineGap: 4 }));
    c.y += wh + 28;
  }

  // ---------- página 2 (fotos). Sem fotos, o resto continua na mesma página.
  if (data.show.photos) {
    c.newPage();
    c.line(
      `${data.code} · fotos, assinatura e verificação`,
      X,
      c.y,
      W,
      p(20, { color: GRAY.text }),
    );
    c.y += 48;
    const photos: PhotoGridStyle = {
      cols: 2,
      gap: 10,
      height: 140,
      radius: 2,
      caption: p(11, { color: GRAY.soft }),
      captionGap: 5,
    };
    for (const [name, list] of [
      ["Antes", data.photosBefore],
      ["Depois", data.photosAfter],
    ] as const) {
      if (!list.length) {
        textRow(`Fotos · ${name}`, "Sem fotos.");
        continue;
      }
      // Duas fotos por linha; cada linha de fotos pode ir para a página seguinte.
      for (let i = 0; i < list.length; i += 2) {
        const chunk = list.slice(i, i + 2);
        row(i === 0 ? `Fotos · ${name}` : "", photoGridHeight(c, chunk.length, photos), (y) =>
          photoGrid(c, chunk, cx, y, cw, photos),
        );
      }
    }
  }
  if (data.show.technicianNotes) textRow("Observações", texts.notes);

  const sigStyle: SignatureStyle = {
    imageHeight: 56,
    name: p(12.5, { font: "SB" }),
    sub: p(11, { color: GRAY.soft }),
    lineColor: GRAY.lineDark,
  };
  const confirm = p(12, { color: GRAY.soft, lineGap: 3 });
  const sigH = c.measure(CONFIRMATION_TEXT, cw, confirm) + 12 + signatureHeight(c, sigStyle);
  row("Assinaturas", sigH, (y) => {
    const dh = c.text(CONFIRMATION_TEXT, cx, y, cw, confirm) + 12;
    // Sem a assinatura do técnico, a do cliente ocupa a largura toda.
    const withTech = data.show.technicianSignature;
    const half = withTech ? (cw - 24) / 2 : cw;
    signature(
      c,
      data.customerSignature,
      data.customer.name,
      customerSubtitle,
      cx,
      y + dh,
      half,
      sigStyle,
    );
    if (withTech) {
      signature(
        c,
        data.technicianSignature,
        data.technicianName ?? DASH,
        technicianSubtitle,
        cx + half + 24,
        y + dh,
        half,
        sigStyle,
      );
    }
  });
  const qr = 96;
  const vt = cw - qr - 20;
  const vh = Math.max(
    qr,
    c.measure(verifyText(data), vt, p(12, { lineGap: 3 })) + 8 + c.lineHeight(p(12)),
  );
  row("Verificação", vh, (y) => {
    c.qr(data.verifyUrl, cx, y, qr);
    const th = c.text(
      verifyText(data),
      cx + qr + 20,
      y,
      vt,
      p(12, { color: GRAY.soft, lineGap: 3 }),
    );
    c.text(
      shortUrl(data.verifyUrl),
      cx + qr + 20,
      y + th + 8,
      vt,
      p(12, { font: "SB", color: col.brand }),
    );
  });
  c.hline(X, PAGE_W - X, c.y);

  c.footers((cv, page, total) =>
    footer(cv, page, total, `Gerado por Gerenciador OS em ${data.generatedAt}`, {
      x: X,
      line: false,
      right: `${page} / ${total}`,
      style: p(10.5, { color: GRAY.label, spacing: 0.4 }),
    }),
  );
}

/* ================================================================== 4. COMPACTO */

function compact(c: Canvas, data: ReportData) {
  const col = palette(data);
  const X = 44;
  const W = PAGE_W - X * 2;
  const h2 = p(11, { font: "XB", color: col.brand, spacing: 0.66 });
  const h2H = c.lineHeight(h2) + 6;
  const para = p(12, { lineGap: 3 });

  c.continuation = (cv) => {
    cv.line(data.company.name, X, 30, 400, p(13, { font: "B" }));
    cv.line(`${data.code} · continuação`, PAGE_W - X - 240, 31, 240, {
      ...p(11, { color: GRAY.soft }),
      align: "right",
    });
    cv.hline(X, PAGE_W - X, 54, col.brand, 2);
    return 70;
  };

  // ---------- cabeçalho
  logo(c, data, X, 36, 48, 48, 10);
  c.line(data.company.name, X + 60, 42, 440, p(15, { font: "B" }));
  c.line(
    [data.company.document, data.company.contact].filter(Boolean).join(" · "),
    X + 60,
    62,
    440,
    p(11, { color: GRAY.soft }),
  );
  // Endereço da empresa na linha de baixo (antes do traço colorido).
  if (data.company.address) {
    c.line(data.company.address, X + 60, 78, 440, p(11, { color: GRAY.soft }));
  }
  c.line("RELATÓRIO · CONCLUÍDA", PAGE_W - X - 200, 40, 200, {
    ...p(9.5, { font: "B", color: col.brand, spacing: 0.76 }),
    align: "right",
  });
  c.line(data.code, PAGE_W - X - 200, 54, 200, { ...p(22, { font: "B" }), align: "right" });
  c.hline(X, PAGE_W - X, 98, col.brand, 3);
  c.y = 116;

  // ---------- dados em 4 colunas
  const grid: GridStyle = {
    cols: 4,
    gapX: 16,
    gapY: 10,
    between: 1,
    label: { ...p(9.5, { font: "B", color: GRAY.label, spacing: 0.76 }), upper: true },
    value: p(12),
  };
  const fields: Field[] = [
    {
      label: "Cliente",
      value: [data.customer.name, data.customer.phone].filter(Boolean).join(" · "),
      span: 2,
    },
    { label: "Data", value: data.date },
    ...(data.show.times
      ? [
          {
            label: "Horário",
            value: data.timeStart && data.timeEnd ? `${data.timeStart} às ${data.timeEnd}` : null,
          },
        ]
      : []),
    { label: "Endereço", value: data.customer.address, span: 2 },
    { label: "Técnico", value: data.technicianName },
    { label: "Tipo", value: data.serviceType },
    ...approvedField(data, "Orçamento aprovado em", 2),
  ];
  c.y += fieldGrid(c, fields, X, c.y, W, grid) + 16;

  // ---------- relato e serviço
  const texts = problemFields(data);
  const half = (W - 16) / 2;
  const th = Math.max(c.measure(texts.problem, half, para), c.measure(texts.work, half, para));
  c.ensure(h2H + th);
  c.line("RELATO", X, c.y, half, h2);
  c.line("SERVIÇO REALIZADO", X + half + 16, c.y, half, h2);
  c.text(texts.problem, X, c.y + h2H, half, para);
  c.text(texts.work, X + half + 16, c.y + h2H, half, para);
  c.y += h2H + th + 16;

  // ---------- equipamentos (só se houver)
  const compactEquipment = equipmentText(data);
  if (compactEquipment) {
    const eh = c.measure(compactEquipment, W, para);
    c.ensure(h2H + eh);
    c.line("EQUIPAMENTOS", X, c.y, W, h2);
    c.text(compactEquipment, X, c.y + h2H, W, para);
    c.y += h2H + eh + 16;
  }

  // ---------- itens
  itemsTable(
    c,
    data,
    X,
    W,
    [
      { ...columns(data, 50, 100, "Unit.")[0]!, title: "Item" },
      ...columns(data, 50, 100, "Unit.").slice(1),
    ],
    {
      head: p(9.5, { font: "B", color: GRAY.soft, spacing: 0.76 }),
      cell: p(12),
      padX: 8,
      padY: 6,
      headBackground: (cv, x, y, w, h) => cv.hline(x, x + w, y + h),
      rowBackground: (cv, x, y, w, h) => cv.hline(x, x + w, y + h),
    },
  );
  // Linha de resumo: pagamento e garantia (só os que existem) e o total à direita.
  const summary = [
    data.show.payment ? (data.payment ?? "Pagamento não informado") : null,
    data.warranty ? `Garantia ${data.warranty}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const totalText = `Total ${data.total}`;
  const tStyle = p(16, { font: "B", color: col.on });
  const tw = data.show.prices ? c.width(totalText, tStyle) + 24 : 0;
  const summaryW = data.show.prices ? W - tw - 16 : W;
  if (summary || data.show.prices) {
    const sh = Math.max(data.show.prices ? 32 : 0, c.measure(summary, summaryW, p(12)));
    c.ensure(sh + 16);
    c.y += 8;
    if (summary) {
      c.text(summary, X, c.y + 6, summaryW, p(12, { color: GRAY.muted, lineGap: 2 }));
    }
    if (data.show.prices) {
      c.rect(PAGE_W - X - tw, c.y, tw, 32, { fill: col.brand, radius: 6 });
      c.line(totalText, PAGE_W - X - tw + 12, c.y + 7, tw, tStyle);
    }
    c.y += sh + 16;
  } else {
    c.y += 16;
  }
  if (data.warranty && data.warrantyTerms) {
    const wh = c.measure(data.warrantyTerms, W, p(11));
    c.ensure(wh + 10);
    c.text(data.warrantyTerms, X, c.y, W, p(11, { color: GRAY.soft }));
    c.y += wh + 12;
  }

  // ---------- fotos (antes e depois juntas, 4 por linha)
  const photos = [
    ...data.photosBefore.map((ph) => ({ ...ph, phase: "Antes" })),
    ...data.photosAfter.map((ph) => ({ ...ph, phase: "Depois" })),
  ];
  const photoStyle: PhotoGridStyle = {
    cols: 4,
    gap: 10,
    height: 104,
    radius: 6,
    caption: p(10.5, { color: GRAY.muted }),
    captionGap: 3,
    border: GRAY.lineDark,
    prefix: (ph) => `${(ph as { phase?: string }).phase ?? ""} · `,
  };
  if (data.show.photos) {
    c.ensure(
      h2H + (photos.length ? photoGridHeight(c, Math.min(4, photos.length), photoStyle) : 16),
    );
    c.line("FOTOS — ANTES E DEPOIS", X, c.y, W, h2);
    c.y += h2H;
    if (!photos.length) {
      c.line("Nenhuma foto registrada nesta OS.", X, c.y, W, p(12, { color: GRAY.soft }));
      c.y += 24;
    }
    for (let i = 0; i < photos.length; i += 4) {
      const chunk = photos.slice(i, i + 4);
      const h = photoGridHeight(c, chunk.length, photoStyle);
      c.ensure(h);
      photoGrid(c, chunk, X, c.y, W, photoStyle);
      c.y += h + 10;
    }
    c.y += 6;
  }

  // ---------- observações
  if (data.show.technicianNotes) {
    const nh = c.measure(texts.notes, W, para);
    c.ensure(h2H + nh);
    c.line("OBSERVAÇÕES", X, c.y, W, h2);
    c.text(texts.notes, X, c.y + h2H, W, para);
    c.y += h2H + nh + 16;
  }

  // ---------- assinaturas + QR lado a lado
  const qrW = 260;
  const sigAreaW = W - qrW - 16;
  const sigStyle: SignatureStyle = {
    imageHeight: 48,
    name: p(11.5, { font: "B" }),
    sub: p(10.5, { color: GRAY.soft }),
    lineColor: GRAY.text,
  };
  const boxH = 24 + signatureHeight(c, sigStyle);
  c.ensure(boxH);
  c.rect(X, c.y, sigAreaW, boxH, { stroke: GRAY.line, radius: 8 });
  // Sem a assinatura do técnico, a do cliente ocupa a caixa toda.
  const withTech = data.show.technicianSignature;
  const sw = withTech ? (sigAreaW - 28 - 14) / 2 : sigAreaW - 28;
  signature(
    c,
    data.customerSignature,
    data.customer.name,
    customerSubtitle,
    X + 14,
    c.y + 12,
    sw,
    sigStyle,
  );
  if (withTech) {
    signature(
      c,
      data.technicianSignature,
      data.technicianName ?? DASH,
      technicianSubtitle,
      X + 14 + sw + 14,
      c.y + 12,
      sw,
      sigStyle,
    );
  }
  const qx = PAGE_W - X - qrW;
  c.rect(qx, c.y, qrW, boxH, { fill: col.soft, stroke: col.border, radius: 8 });
  const qs = Math.min(84, boxH - 24);
  c.rect(qx + 12, c.y + (boxH - qs - 8) / 2, qs + 8, qs + 8, { fill: "#ffffff", radius: 4 });
  c.qr(data.verifyUrl, qx + 16, c.y + (boxH - qs) / 2, qs);
  const vx = qx + 12 + qs + 8 + 10;
  const vw = qrW - (vx - qx) - 10;
  const vy = c.y + 14;
  const vh = c.text("Documento verificável", vx, vy, vw, p(11, { font: "B" }));
  c.text(shortUrl(data.verifyUrl), vx, vy + vh + 4, vw, p(10.5, { color: GRAY.body, lineGap: 2 }));
  c.y += boxH;

  c.footers((cv, page, total) =>
    footer(cv, page, total, `Gerado por Gerenciador OS em ${data.generatedAt}`, {
      x: X,
      line: true,
      right: total === 1 ? "Página única" : `Página ${page} de ${total}`,
    }),
  );
}

/* ================================================================== 5. FORMULÁRIO */

function form(c: Canvas, data: ReportData) {
  const col = palette(data);
  const X = 44;
  const W = PAGE_W - X * 2;
  const border = GRAY.muted;
  const cellGrid = (cols: number): Parameters<typeof borderedGrid>[4] => ({
    cols,
    gapX: 0,
    gapY: 0,
    between: 2,
    label: { ...p(9.5, { font: "B", color: GRAY.soft, spacing: 0.57 }), upper: true },
    value: p(12.5, { lineGap: 2 }),
    minHeight: 36,
    padX: 8,
    padY: 6,
    border,
  });
  // Seções numeradas na ordem em que aparecem: bloco desligado não deixa número pulado.
  let section = 0;
  const bar = (name: string) => {
    section += 1;
    const text = `${section}. ${name}`;
    const style = p(11, { font: "XB", color: col.on, spacing: 1.1 });
    const h = c.lineHeight(style) + 12;
    c.ensure(h + 40);
    c.rect(X, c.y, W, h, { fill: col.brand });
    c.line(text, X + 8, c.y + 6, W - 16, style);
    c.y += h;
  };

  c.continuation = (cv) => {
    cv.rect(X, 32, W, 40, { stroke: border });
    cv.line(data.company.name, X + 10, 44, W - 220, p(13, { font: "B" }));
    cv.rect(PAGE_W - X - 190, 32, 190, 40, { fill: col.soft, stroke: border });
    cv.line(`OS Nº ${data.number}`, PAGE_W - X - 190, 44, 190, {
      ...p(14, { font: "B" }),
      align: "center",
    });
    return 84;
  };

  // ---------- cabeçalho em 3 células
  c.y = 36;
  const lines = companyLines(data);
  const companyH = Math.max(
    96,
    20 + c.measure(data.company.name, W - 320 - 16, p(16, { font: "B" })) + lines.length * 16,
  );
  c.rect(X, c.y, 130, companyH, { stroke: border });
  if (data.logo) c.imageFit(data.logo, X + 10, c.y + 10, 110, companyH - 20);
  else logo(c, data, X + 35, c.y + (companyH - 60) / 2, 60, 60, 8);
  c.rect(X + 130, c.y, W - 320, companyH, { stroke: border });
  let ty = c.y + 12;
  ty += c.text(data.company.name, X + 138, ty, W - 336, p(16, { font: "B" })) + 2;
  for (const line of lines) {
    c.line(line, X + 138, ty, W - 336, p(11, { color: GRAY.muted }));
    ty += 16;
  }
  const nx = PAGE_W - X - 190;
  c.rect(nx, c.y, 190, companyH, { fill: col.soft, stroke: border });
  const mid = c.y + companyH / 2;
  c.line("ORDEM DE SERVIÇO", nx, mid - 30, 190, {
    ...p(9.5, { font: "B", color: GRAY.soft, spacing: 0.57 }),
    align: "center",
  });
  c.line(`Nº ${data.number}`, nx, mid - 16, 190, { ...p(24, { font: "B" }), align: "center" });
  c.line("CONCLUÍDA", nx, mid + 16, 190, {
    ...p(11, { font: "B", color: col.brand }),
    align: "center",
  });
  c.y += companyH + 12;

  // ---------- 1. cliente
  bar("DADOS DO CLIENTE");
  borderedGrid(
    c,
    [
      { label: "Nome", value: data.customer.name, span: 2 },
      ...documentField(data),
      { label: "Telefone", value: data.customer.phone },
      { label: "Endereço", value: data.customer.address, span: 4 },
    ],
    X,
    W,
    cellGrid(4),
  );
  c.y += 12;

  // ---------- 2. atendimento
  const texts = problemFields(data);
  bar("ATENDIMENTO");
  borderedGrid(
    c,
    [
      { label: "Técnico", value: data.technicianName, span: 2 },
      { label: "Data", value: data.date },
      ...(data.show.times
        ? [
            {
              label: "Entrada / saída",
              value: data.timeStart && data.timeEnd ? `${data.timeStart} / ${data.timeEnd}` : null,
            },
          ]
        : []),
      { label: "Tipo de serviço", value: data.serviceType, span: data.quoteApprovedDate ? 2 : 4 },
      ...approvedField(data, "Orçamento aprovado em", 2),
      { label: "Defeito relatado", value: texts.problem, span: 4 },
      { label: "Serviço executado", value: texts.work, span: 4 },
      // Equipamentos atendidos: só se houver.
      ...(equipmentText(data)
        ? [{ label: "Equipamentos atendidos", value: equipmentText(data), span: 4 }]
        : []),
    ],
    X,
    W,
    cellGrid(4),
  );
  c.y += 12;

  // ---------- 3. itens
  bar("SERVIÇOS E MATERIAIS");
  const cols: Column[] = [
    {
      title: "Nº",
      width: 40,
      value: (_i, n) => (data.items.length ? String(n + 1).padStart(2, "0") : ""),
    },
    ...columns(data, 56, 100, "Unit."),
  ];
  itemsTable(c, data, X, W, cols, {
    head: p(9.5, { font: "B", color: GRAY.soft, spacing: 0.57 }),
    cell: p(12),
    padX: 8,
    padY: 6,
    columnLines: border,
    headBackground: (cv, x, y, w, h) => cv.rect(x, y, w, h, { fill: GRAY.card, stroke: border }),
    rowBackground: (cv, x, y, w, h) => cv.rect(x, y, w, h, { stroke: border }),
  });
  if (data.show.prices) {
    const totalH = 30;
    c.ensure(totalH);
    c.rect(X, c.y, W, totalH, { fill: col.soft, stroke: border });
    c.line("TOTAL", X, c.y + 8, W - 116, { ...p(12, { font: "B" }), align: "right" });
    c.line(data.total, PAGE_W - X - 108, c.y + 7, 100, {
      ...p(14, { font: "B" }),
      align: "right",
    });
    c.y += totalH;
  }
  c.y += 12;

  // Pagamento e garantia: só as células que existem (uma sozinha ocupa a linha toda).
  const terms: Field[] = [
    ...(data.show.payment ? [{ label: "Forma de pagamento", value: data.payment }] : []),
    ...(data.warranty
      ? [
          {
            label: "Garantia",
            value: `${data.warranty}${data.warrantyTerms ? `. ${data.warrantyTerms}` : ""}`,
          },
        ]
      : []),
  ];
  if (terms.length) {
    borderedGrid(c, terms, X, W, cellGrid(2));
    c.y += 12;
  }

  // ---------- assinaturas
  const sigStyle: SignatureStyle = {
    imageHeight: 46,
    name: p(11, { font: "B" }),
    sub: p(10.5, { color: GRAY.soft }),
    lineColor: GRAY.text,
  };
  const sh = Math.max(96, signatureHeight(c, sigStyle) + 16);
  c.ensure(sh);
  // Sem a assinatura do técnico, a do cliente ocupa a célula inteira (sem célula vazia).
  const withTech = data.show.technicianSignature;
  const sw = withTech ? W / 2 : W;
  c.rect(X, c.y, sw, sh, { stroke: border });
  if (withTech) c.rect(X + sw, c.y, sw, sh, { stroke: border });
  const sy = c.y + sh - signatureHeight(c, sigStyle) - 8;
  signature(
    c,
    data.customerSignature,
    `Cliente: ${data.customer.name}`,
    customerSubtitle,
    X + 8,
    sy,
    sw - 16,
    sigStyle,
  );
  if (withTech) {
    signature(
      c,
      data.technicianSignature,
      `Técnico: ${data.technicianName ?? DASH}`,
      technicianSubtitle,
      X + sw + 8,
      sy,
      sw - 16,
      sigStyle,
    );
  }
  c.y += sh;

  // ---------- página 2: fotos, observações, autenticidade. Sem fotos, continua na mesma
  // página (sem página nova quase vazia).
  if (data.show.photos) {
    c.newPage();
    const photoStyle: PhotoGridStyle = {
      cols: 2,
      gap: 0,
      height: 150,
      radius: 0,
      caption: p(11, { color: GRAY.muted }),
      captionGap: 4,
    };
    for (const [name, list] of [
      ["ANTES", data.photosBefore],
      ["DEPOIS", data.photosAfter],
    ] as const) {
      bar(`FOTOS — ${name}`);
      if (!list.length) {
        borderedGrid(c, [{ label: "Fotos", value: "Sem fotos registradas." }], X, W, cellGrid(1));
      }
      for (let i = 0; i < list.length; i += 2) {
        const chunk = list.slice(i, i + 2);
        const cellH = photoGridHeight(c, 1, photoStyle) + 16;
        c.ensure(cellH);
        chunk.forEach((photo, k) => {
          const x = X + k * (W / 2);
          c.rect(x, c.y, W / 2, cellH, { stroke: border });
          photoGrid(c, [photo], x + 8, c.y + 8, W / 2 - 16, { ...photoStyle, cols: 1 });
        });
        if (chunk.length === 1) c.rect(X + W / 2, c.y, W / 2, cellH, { stroke: border });
        c.y += cellH;
      }
      c.y += 12;
    }
  } else {
    c.y += 12;
  }
  if (data.show.technicianNotes) {
    bar("OBSERVAÇÕES");
    borderedGrid(c, [{ label: "Observações do técnico", value: texts.notes }], X, W, cellGrid(1));
    c.y += 12;
  }
  bar("AUTENTICIDADE");
  verifyBox(c, data, X, W, { stroke: border, radius: 0, qr: 96, pad: 12 });

  c.footers((cv, page, total) =>
    footer(cv, page, total, `${data.code} · Gerado por Gerenciador OS em ${data.generatedAt}`, {
      x: X,
      line: false,
    }),
  );
}

/* ================================================================== escolha */

const RENDERERS: Record<ReportTemplate, (c: Canvas, data: ReportData) => void> = {
  CLASSIC: classic,
  BAND: band,
  MINIMAL: minimal,
  COMPACT: compact,
  FORM: form,
};

/** Desenha o PDF no modelo pedido e devolve os bytes e o número de páginas. */
export async function renderReportPdf(
  data: ReportData,
): Promise<{ pdf: Buffer; pageCount: number }> {
  const canvas = new Canvas(`Relatório de atendimento ${data.code}`, data.code);
  RENDERERS[data.template](canvas, data);
  const pageCount = canvas.pageCount;
  const pdf = await canvas.finish();
  return { pdf, pageCount };
}
