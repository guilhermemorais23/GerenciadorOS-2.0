// Dados de EXEMPLO para o botão "Ver exemplo" das Configurações › Relatório PDF.
// Usa a logo, a cor e os dados da própria empresa; cliente, itens e fotos são fictícios.
import sharp from "sharp";
import type { ReportData, ReportImage, ReportOptions, ReportTemplate } from "./report-data.js";
import {
  ALL_REPORT_OPTIONS,
  applyReportOptions,
  formatDateTime,
  formatLongDate,
  formatMoney,
} from "./report-data.js";

/** Foto ilustrativa desenhada (sem foto real de ninguém). */
async function fakePhoto(label: string, hue: number): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="hsl(${hue},45%,72%)"/><stop offset="1" stop-color="hsl(${hue + 30},40%,45%)"/>
    </linearGradient></defs>
    <rect width="800" height="600" fill="url(#g)"/>
    <rect x="250" y="190" width="300" height="190" rx="18" fill="none" stroke="#ffffff" stroke-width="14" opacity="0.8"/>
    <circle cx="340" cy="260" r="26" fill="#ffffff" opacity="0.8"/>
    <path d="M550 360 L450 270 L300 380" fill="none" stroke="#ffffff" stroke-width="14" opacity="0.8"/>
    <text x="400" y="480" font-family="Arial" font-size="40" fill="#ffffff" text-anchor="middle">${label}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 70 }).toBuffer();
}

/** Assinatura ilustrativa (rabisco). */
async function fakeSignature(path: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="124"><path d="${path}" fill="none" stroke="#1e3a8a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export async function sampleReportData(input: {
  template: ReportTemplate;
  brandColor: string;
  logo: Buffer | null;
  company: ReportData["company"];
  verifyUrl: string;
  /** Interruptores do PDF (padrão: tudo ligado). */
  show?: ReportOptions;
}): Promise<ReportData> {
  const now = new Date();
  const photos = async (list: [string, number][]): Promise<ReportImage[]> =>
    Promise.all(
      list.map(async ([caption, hue]) => ({ caption, data: await fakePhoto(caption, hue) })),
    );
  const items = [
    ["Limpeza completa de split (serviço)", "1", 18000, 18000],
    ["Troca de capacitor (serviço)", "1", 9000, 9000],
    ["Capacitor 35 µF (material)", "1", 4500, 4500],
    ["Cabo PP 2x1,5 mm (material)", "1,5", 333, 500],
    ["Recarga de gás R-410A (material)", "1", 22000, 22000],
  ] as const;
  const total = items.reduce((sum, i) => sum + i[3], 0);
  return applyReportOptions({
    template: input.template,
    brandColor: input.brandColor,
    show: input.show ?? ALL_REPORT_OPTIONS,
    logo: input.logo,
    company: input.company,
    code: "OS-00042",
    number: "00042",
    completedDate: "05/12/2026",
    completedLongDate: formatLongDate(new Date("2026-12-05T18:40:00Z")),
    customer: {
      name: "Mariana Souza Lima (exemplo)",
      document: "CPF ***.456.789-**",
      phone: "(11) 91234-5678",
      address: "Av. Brasil, 1500, ap. 82 — Jd. Europa, Campinas/SP",
    },
    technicianName: "Carlos Henrique Alves",
    date: "05/12/2026",
    timeRange: "13:10 às 15:40 (2h30)",
    timeStart: "13:10",
    timeEnd: "15:40",
    serviceType: "Manutenção corretiva",
    quoteApprovedDate: "04/12/2026",
    problem: "Ar-condicionado do quarto não gela e pinga água pela evaporadora.",
    workPerformed:
      "Limpeza completa da evaporadora e do dreno, troca do capacitor do compressor e recarga de gás. Equipamento testado: saída de ar a 9 °C.",
    items: items.map(([description, quantity, unit, line]) => ({
      description,
      quantity,
      unitPrice: formatMoney(unit),
      total: formatMoney(line),
    })),
    equipment: [
      {
        name: "Split Hi Wall 12.000 BTUs",
        details: "LG Dual Inverter · Série LG12INV-88421 · Local: Quarto do casal",
      },
    ],
    total: formatMoney(total),
    payment: "Pix — pago",
    warranty: "90 dias para o serviço, até 05/03/2027",
    warrantyTerms: "Não cobre mau uso, quedas de energia ou intervenção de terceiros.",
    notes:
      "Recomendada limpeza preventiva a cada 6 meses. O suporte da condensadora apresenta ferrugem leve; vale avaliar a troca na próxima visita.",
    photosBefore: await photos([
      ["Evaporadora suja", 200],
      ["Dreno entupido", 20],
    ]),
    photosAfter: await photos([
      ["Evaporadora limpa", 150],
      ["Termômetro: 9 °C", 210],
    ]),
    customerSignature: {
      image: await fakeSignature(
        "M16 88c20-52 36-68 44-52s-16 60-4 60 28-56 40-52-4 44 8 44 20-32 32-32 4 28 16 28 24-40 36-40-8 36 8 36 36-24 52-28 24 12 44 8 60-12 80-16",
      ),
      name: "Mariana Souza Lima (exemplo)",
      signedAt: "05/12/2026 às 15:42",
    },
    technicianSignature: {
      image: await fakeSignature(
        "M20 80c28-8 40-48 56-44s-12 52 4 52 32-60 48-56-8 52 8 52 44-28 60-24 12 20 32 16 52-20 68-24",
      ),
      name: "Carlos Henrique Alves",
      signedAt: "05/12/2026 às 15:43",
    },
    verifyUrl: input.verifyUrl,
    verifyLabel: input.verifyUrl,
    generatedAt: formatDateTime(now),
  });
}
