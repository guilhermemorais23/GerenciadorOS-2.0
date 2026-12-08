// Conteúdo dos 5 modelos do PDF da OS: endereço da empresa presente e nenhum dado repetido
// (ex.: "Pagamento: … — a receber" aparecia duas vezes no modelo Faixa); interruptores
// sim/não (bloco desligado não aparece) e garantia ligada/desligada.
//
// O pdfkit grava o texto com a fonte Inter embutida (códigos de glifo, não letras), então
// o texto não é legível nos bytes do PDF. Por isso o teste gera o PDF de verdade e guarda
// cada texto que vai para a página (chamadas a doc.text, já com o corte "…" aplicado).
import PDFDocument from "pdfkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALL_REPORT_OPTIONS,
  REPORT_OPTIONS,
  REPORT_TEMPLATES,
  type ReportData,
  type ReportOptions,
  type ReportTemplate,
} from "../src/modules/reports/report-data.js";
import { renderReportPdf } from "../src/modules/reports/pdf/templates.js";
import { sampleReportData } from "../src/modules/reports/sample.js";

const COMPANY_ADDRESS = "Rua das Palmeiras, 210 — Centro, Campinas/SP";
const PAYMENT = "Pix — a receber";

/** Tudo desligado. */
const ALL_OFF = Object.fromEntries(REPORT_OPTIONS.map((o) => [o, false])) as ReportOptions;

/** Dados de exemplo do modelo (tudo ligado, com pagamento "a receber"). */
async function sample(template: ReportTemplate) {
  const data = await sampleReportData({
    template,
    brandColor: "#1264ed",
    logo: null,
    company: {
      name: "Climatiza Bem Serviços Ltda",
      document: "CNPJ 12.345.678/0001-90",
      contact: "(11) 99876-5432",
      address: COMPANY_ADDRESS,
    },
    verifyUrl: "https://app.exemplo.com/v/7F3K-92QA-XM4P",
  });
  data.payment = PAYMENT;
  return data;
}

/** Gera o PDF do modelo e devolve os textos escritos na página (e o número de páginas). */
async function renderTexts(template: ReportTemplate) {
  return (await renderData(await sample(template))).texts;
}

async function renderData(data: ReportData) {
  const texts: string[] = [];
  const original = PDFDocument.prototype.text;
  const spy = vi.spyOn(PDFDocument.prototype, "text").mockImplementation(function (
    this: PDFKit.PDFDocument,
    ...args: unknown[]
  ) {
    if (typeof args[0] === "string") texts.push(args[0]);
    return (original as (...a: unknown[]) => PDFKit.PDFDocument).apply(this, args);
  });
  try {
    const { pdf, pageCount } = await renderReportPdf(data);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    return { texts, pageCount };
  } finally {
    spy.mockRestore();
  }
}

/** Quantas vezes o trecho aparece no texto todo (sem diferenciar maiúsculas). */
function count(texts: string[], needle: string) {
  const all = texts.join("\n").toLowerCase();
  return all.split(needle.toLowerCase()).length - 1;
}

afterEach(() => vi.restoreAllMocks());

describe("conteúdo dos modelos do PDF", () => {
  it.each(REPORT_TEMPLATES)("%s mostra o endereço da empresa uma vez", async (template) => {
    const texts = await renderTexts(template);
    expect(count(texts, COMPANY_ADDRESS)).toBe(1);
  });

  it.each(REPORT_TEMPLATES)("%s mostra a forma de pagamento uma vez só", async (template) => {
    const texts = await renderTexts(template);
    expect(count(texts, "a receber")).toBe(1);
  });
});

// Textos que só existem quando o bloco está ligado (dados do exemplo).
const OFF_MARKERS: Record<keyof ReportOptions, string[]> = {
  prices: ["R$", "total"],
  payment: ["Pix", "pagamento"],
  technicianSignature: ["Técnico · 05/12/2026 às 15:43"],
  photos: ["foto", "Evaporadora suja", "Termômetro"],
  technicianNotes: ["Recomendada limpeza preventiva", "observaç"],
  customerDocument: ["CPF"],
  times: ["13:10", "15:40", "horário", "entrada / saída"],
  equipment: ["Split Hi Wall", "Série LG12INV-88421", "Quarto do casal", "equipamentos"],
};

describe("interruptores sim/não do PDF", () => {
  it.each(REPORT_TEMPLATES)(
    "%s com tudo desligado: gera sem erro e nenhum bloco desligado aparece",
    async (template) => {
      // Os dados continuam lá: quem esconde é o modelo (o service também zera os dados).
      const data = await sample(template);
      data.show = ALL_OFF;
      data.warranty = null;
      const { texts, pageCount } = await renderData(data);
      for (const [option, markers] of Object.entries(OFF_MARKERS)) {
        for (const marker of markers) {
          expect(count(texts, marker), `${option}: "${marker}"`).toBe(0);
        }
      }
      expect(count(texts, "garantia")).toBe(0);
      expect(count(texts, "não informad")).toBe(0);
      // O que continua: itens (descrição e quantidade), cliente, QR e assinatura do cliente.
      expect(count(texts, "Limpeza completa de split")).toBe(1);
      expect(count(texts, "Mariana Souza Lima")).toBeGreaterThan(0);
      expect(count(texts, "Documento verificável") + count(texts, "Verificação")).toBeGreaterThan(
        0,
      );
      // Sem fotos não sobra página quase vazia: o Compacto cabe em 1 e os outros em até 2.
      expect(pageCount).toBeLessThanOrEqual(template === "COMPACT" ? 1 : 2);
    },
  );

  it.each(REPORT_TEMPLATES)("%s com tudo ligado mostra cada bloco", async (template) => {
    const data = await sample(template);
    expect(data.show).toEqual(ALL_REPORT_OPTIONS);
    const { texts } = await renderData(data);
    for (const [option, markers] of Object.entries(OFF_MARKERS)) {
      // O Compacto nunca mostrou o documento do cliente (desenho aprovado: página única).
      if (template === "COMPACT" && option === "customerDocument") continue;
      expect(
        markers.some((marker) => count(texts, marker) > 0),
        option,
      ).toBe(true);
    }
  });

  it.each(REPORT_TEMPLATES)(
    "%s: cada interruptor sozinho tira só o seu bloco",
    async (template) => {
      for (const option of REPORT_OPTIONS) {
        const data = await sample(template);
        data.show = { ...ALL_REPORT_OPTIONS, [option]: false };
        const { texts } = await renderData(data);
        for (const marker of OFF_MARKERS[option]) {
          expect(count(texts, marker), `${template} sem ${option}: "${marker}"`).toBe(0);
        }
      }
    },
  );

  it("os dados desligados nem chegam ao desenho (sampleReportData aplica os interruptores)", async () => {
    const data = await sampleReportData({
      template: "CLASSIC",
      brandColor: "#1264ed",
      logo: null,
      company: { name: "X", document: null, contact: null, address: null },
      verifyUrl: "https://app.exemplo.com/v/X",
      show: ALL_OFF,
    });
    expect(data).toMatchObject({
      payment: null,
      notes: null,
      timeRange: null,
      timeStart: null,
      timeEnd: null,
      total: "",
      photosBefore: [],
      photosAfter: [],
      technicianSignature: null,
      customer: { document: null },
    });
    expect(data.items.every((i) => i.unitPrice === "" && i.total === "")).toBe(true);
  });
});

describe("equipamentos no PDF (Fase G)", () => {
  it.each(REPORT_TEMPLATES)(
    "%s mostra marca, modelo, série e local do equipamento uma vez",
    async (template) => {
      const texts = await renderTexts(template);
      expect(count(texts, "Série LG12INV-88421")).toBe(1);
      expect(count(texts, "LG Dual Inverter")).toBe(1);
      expect(count(texts, "Local: Quarto do casal")).toBe(1);
    },
  );

  it.each(REPORT_TEMPLATES)(
    "%s sem equipamento na OS: o bloco some (nem título, nem linha vazia)",
    async (template) => {
      const data = await sample(template);
      data.equipment = [];
      const { texts } = await renderData(data);
      expect(count(texts, "equipamentos")).toBe(0);
      expect(count(texts, "não informad")).toBe(0);
      // O resto continua.
      expect(count(texts, "a receber")).toBe(1);
    },
  );

  it.each(REPORT_TEMPLATES)("%s com 3 equipamentos lista os 3", async (template) => {
    const data = await sample(template);
    data.equipment = [
      { name: "Split Sala", details: "Gree G-Top · Série GR-1" },
      { name: "Split Quarto", details: "" },
      { name: "Freezer", details: "Consul CHB53 · Série CS-9 · Local: Cozinha" },
    ];
    const { texts } = await renderData(data);
    for (const marker of ["Split Sala", "Série GR-1", "Split Quarto", "Local: Cozinha"]) {
      expect(count(texts, marker), marker).toBe(1);
    }
  });
});

describe("garantia no PDF", () => {
  it.each(REPORT_TEMPLATES)(
    "%s com garantia: mostra os dias e o texto da empresa",
    async (template) => {
      const texts = await renderTexts(template);
      expect(count(texts, "90 dias")).toBeGreaterThan(0);
      expect(count(texts, "Não cobre mau uso")).toBe(1);
    },
  );

  it.each(REPORT_TEMPLATES)(
    '%s sem garantia: o bloco não aparece (nem "não informada")',
    async (template) => {
      const data = await sample(template);
      data.warranty = null;
      const { texts } = await renderData(data);
      expect(count(texts, "garantia")).toBe(0);
      expect(count(texts, "Não cobre mau uso")).toBe(0);
      expect(count(texts, "não informada")).toBe(0);
      // O resto continua: pagamento e total.
      expect(count(texts, "a receber")).toBe(1);
    },
  );
});

describe("orçamento aprovado no PDF", () => {
  it.each(REPORT_TEMPLATES)("%s mostra a data da aprovação uma vez", async (template) => {
    const texts = await renderTexts(template);
    expect(count(texts, "orçamento aprovado em")).toBe(1);
    expect(texts.join("\n")).toContain("04/12/2026");
  });

  it.each(REPORT_TEMPLATES)(
    "%s de OS antiga (sem orçamento) não mostra a linha",
    async (template) => {
      const data = await sample(template);
      data.quoteApprovedDate = null;
      const { texts } = await renderData(data);
      expect(count(texts, "orçamento aprovado")).toBe(0);
    },
  );
});
