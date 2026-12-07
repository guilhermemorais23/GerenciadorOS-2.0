// Conteúdo dos 5 modelos do PDF da OS: endereço da empresa presente e nenhum dado repetido
// (ex.: "Pagamento: … — a receber" aparecia duas vezes no modelo Faixa).
//
// O pdfkit grava o texto com a fonte Inter embutida (códigos de glifo, não letras), então
// o texto não é legível nos bytes do PDF. Por isso o teste gera o PDF de verdade e guarda
// cada texto que vai para a página (chamadas a doc.text, já com o corte "…" aplicado).
import PDFDocument from "pdfkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REPORT_TEMPLATES, type ReportTemplate } from "../src/modules/reports/report-data.js";
import { renderReportPdf } from "../src/modules/reports/pdf/templates.js";
import { sampleReportData } from "../src/modules/reports/sample.js";

const COMPANY_ADDRESS = "Rua das Palmeiras, 210 — Centro, Campinas/SP";
const PAYMENT = "Pix — a receber";

/** Gera o PDF do modelo e devolve os textos escritos na página. */
async function renderTexts(template: ReportTemplate) {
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
    const { pdf } = await renderReportPdf(data);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  } finally {
    spy.mockRestore();
  }
  return texts;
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
