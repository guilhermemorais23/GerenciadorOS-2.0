"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api";
import { downloadPdf, openPdfInNewTab } from "@/lib/arquivos";
import { reportFileName, reportsApi, type WorkOrderReport } from "@/lib/relatorio";

type PdfTarget = Pick<WorkOrderReport, "id" | "version">;

/**
 * "Ver PDF" (abre em outra aba) e "Baixar" de uma versão do PDF da OS, com o estado de
 * espera e a mensagem de erro. Usado no bloco Relatório PDF e na janela de envio.
 */
export function usePdfActions(orderId: string, orderCode: string) {
  // Qual ação está em andamento ("view:id" ou "download:id"), para mostrar "Aguarde…".
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Não foi possível abrir o PDF. Tente de novo.",
      );
    } finally {
      setBusy(null);
    }
  }

  return {
    busy,
    error,
    view: (report: PdfTarget) =>
      run(`view:${report.id}`, () =>
        openPdfInNewTab(
          () => reportsApi.pdf(orderId, report.id),
          reportFileName(orderCode, report.version),
        ),
      ),
    download: (report: PdfTarget) =>
      run(`download:${report.id}`, () =>
        downloadPdf(
          () => reportsApi.pdf(orderId, report.id, true),
          reportFileName(orderCode, report.version),
        ),
      ),
  };
}
