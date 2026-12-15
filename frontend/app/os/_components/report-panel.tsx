"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Download,
  Eye,
  FileText,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Panel, StatusBadge } from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  deliveryStatusLabel,
  deliveryStatusTone,
  isFinalDeliveryStatus,
  type ReportDelivery,
} from "@/lib/envios";
import type { WorkOrderDetail } from "@/lib/ordens";
import {
  canDownloadReport,
  currentReport,
  formatDateTimeLong,
  previousReports,
  reportFileInfo,
  reportFileName,
  reportPaths,
  reportsApi,
  type WorkOrderReport,
} from "@/lib/relatorio";
import { useApiQuery, type ApiQuery } from "@/lib/use-api";
import { usePdfActions } from "./use-pdf-actions";

export type ReportList = { data: WorkOrderReport[] };
export type DeliveryList = { data: ReportDelivery[] };

/**
 * Bloco "Relatório PDF" da OS concluída: versão atual (Ver, Baixar e, para a gestão,
 * Enviar), link de autenticidade, envios ao cliente com o status de cada um e versões
 * anteriores marcadas como substituídas. Se a geração falhou, mostra "Gerar de novo".
 * Use com key = id da última versão, para buscar a lista de novo quando surgir outra.
 */
export function ReportPanel({
  order,
  deliveries,
  onSend,
  onChanged,
}: {
  order: WorkOrderDetail;
  /** Envios do PDF desta OS (a página busca e recarrega quando um envio muda). */
  deliveries: ApiQuery<DeliveryList>;
  /** Abre a janela de envio ao cliente. */
  onSend: () => void;
  /** Gerou uma versão nova: o detalhe recarrega. */
  onChanged: () => void;
}) {
  const query = useApiQuery<ReportList>(reportPaths.reports(order.id));
  const pdf = usePdfActions(order.id, order.code);
  const reports = query.data?.data ?? [];
  const current = currentReport(reports);
  const previous = previousReports(reports);
  // Técnico não baixa o PDF nem vê os envios (mostra o pagamento): só o aviso de que está pronto.
  const canDownload = canDownloadReport(order.permissions);

  return (
    <Panel>
      <div className="detail-panel-title">
        <h2>
          <FileText size={16} aria-hidden /> Relatório PDF
        </h2>
        {current && <span className="detail-muted">Versão {current.version}</span>}
      </div>
      {query.error && !query.data ? (
        <div className="cad-notice danger" role="alert">
          {query.error.message}{" "}
          <button type="button" className="pdf-link-btn" onClick={query.reload}>
            <RefreshCw size={14} aria-hidden /> Tentar de novo
          </button>
        </div>
      ) : !query.data ? (
        <div className="detail-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden /> Carregando o PDF…
        </div>
      ) : current && !canDownload ? (
        <div className="cad-notice info" role="status">
          <FileText size={15} aria-hidden /> <b>PDF pronto.</b> A gestão envia ao cliente.
        </div>
      ) : current ? (
        <>
          <div className="pdf-file-card">
            <FileText size={28} className="pdf-file-icon" aria-hidden />
            <div className="pdf-file-text">
              <b>{reportFileName(order.code, current.version)}</b>
              <small>
                {[reportFileInfo(current), `gerado em ${formatDateTimeLong(current.createdAt)}`]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
            <div className="pdf-file-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={pdf.busy !== null}
                onClick={() => void pdf.view(current)}
              >
                <Eye size={16} aria-hidden />
                {pdf.busy === `view:${current.id}` ? "Abrindo…" : "Ver PDF"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={pdf.busy !== null}
                onClick={() => void pdf.download(current)}
              >
                <Download size={16} aria-hidden />
                {pdf.busy === `download:${current.id}` ? "Baixando…" : "Baixar"}
              </button>
              {order.permissions.canSendReport && (
                <button type="button" className="btn-primary" onClick={onSend}>
                  <Mail size={16} aria-hidden /> Enviar
                </button>
              )}
            </div>
          </div>
          <p className="pdf-verify-line">
            <ShieldCheck size={15} aria-hidden /> Código de autenticidade{" "}
            <code>{current.verifyCode}</code> ·{" "}
            <a href={current.verifyUrl} target="_blank" rel="noopener noreferrer">
              Verificar autenticidade
            </a>
          </p>
        </>
      ) : (
        <ReportMissing
          orderId={order.id}
          failed={order.latestReport?.status === "FAILED" || reports[0]?.status === "FAILED"}
          canRegenerate={order.permissions.canRegenerateReport}
          onDone={() => {
            query.reload();
            onChanged();
          }}
        />
      )}
      {pdf.error && (
        <div className="cad-notice danger" role="alert">
          {pdf.error}
        </div>
      )}

      {canDownload && <DeliveryHistory deliveries={deliveries} />}

      {canDownload && previous.length > 0 && (
        <div className="pdf-versions">
          <h3>Versões anteriores</h3>
          <ul>
            {previous.map((report) => (
              <li key={report.id}>
                <div>
                  <b>
                    Versão {report.version} <span className="pdf-tag-superseded">substituída</span>
                  </b>
                  <small>
                    Gerada em {formatDateTimeLong(report.createdAt)}
                    {report.supersededAt
                      ? ` · substituída em ${formatDateTimeLong(report.supersededAt)}`
                      : ""}
                  </small>
                </div>
                <div className="pdf-version-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={pdf.busy !== null}
                    aria-label={`Ver a versão ${report.version}`}
                    onClick={() => void pdf.view(report)}
                  >
                    <Eye size={15} aria-hidden /> Ver
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={pdf.busy !== null}
                    aria-label={`Baixar a versão ${report.version}`}
                    onClick={() => void pdf.download(report)}
                  >
                    <Download size={15} aria-hidden /> Baixar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

/**
 * Envios do PDF ao cliente (mais novo primeiro): status (Na fila / Enviando / Enviado /
 * Falhou), destino, quem pediu e quando. Falha mostra o motivo curto e as tentativas.
 * Some quando a OS ainda não teve envio.
 */
function DeliveryHistory({ deliveries }: { deliveries: ApiQuery<DeliveryList> }) {
  if (deliveries.error && !deliveries.data) {
    return (
      <p className="pdf-deliveries-error" role="alert">
        Não foi possível carregar os envios.{" "}
        <button type="button" className="pdf-link-btn" onClick={deliveries.reload}>
          <RefreshCw size={14} aria-hidden /> Tentar de novo
        </button>
      </p>
    );
  }
  const list = deliveries.data?.data ?? [];
  if (list.length === 0) return null;
  return (
    <div className="pdf-deliveries">
      <h3>Envios ao cliente</h3>
      <ul>
        {list.map((delivery) => (
          <li key={delivery.id}>
            <div className="pdf-delivery-main">
              <StatusBadge
                label={deliveryStatusLabel(delivery.status)}
                tone={deliveryStatusTone(delivery.status)}
              />
              <b className="pdf-delivery-to">{delivery.destination}</b>
            </div>
            <small>
              {delivery.status === "SENT" && delivery.sentAt
                ? `Enviado em ${formatDateTimeLong(delivery.sentAt)}`
                : `Pedido em ${formatDateTimeLong(delivery.createdAt)}`}{" "}
              · por {delivery.requestedByName} · PDF versão {delivery.reportVersion}
              {delivery.copyTo ? ` · cópia para ${delivery.copyTo}` : ""}
            </small>
            {delivery.status === "FAILED" && (
              <small className="pdf-delivery-error">
                {delivery.lastError ? `Motivo: ${delivery.lastError} · ` : ""}
                {delivery.attempts} {delivery.attempts === 1 ? "tentativa" : "tentativas"}
              </small>
            )}
            {!isFinalDeliveryStatus(delivery.status) && delivery.attempts > 0 && (
              <small>
                {delivery.attempts} {delivery.attempts === 1 ? "tentativa" : "tentativas"} até
                agora; a fila tenta de novo sozinha.
              </small>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Sem PDF válido: aviso de falha (ou de OS sem PDF) e o botão "Gerar de novo" para quem
 * pode. Usado também na janela de envio.
 */
export function ReportMissing({
  orderId,
  failed,
  canRegenerate,
  onDone,
}: {
  orderId: string;
  failed: boolean;
  canRegenerate: boolean;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function regenerate() {
    setBusy(true);
    setError("");
    try {
      await reportsApi.regenerate(orderId);
      onDone();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Não foi possível gerar o PDF. Tente de novo.",
      );
      // 409 = já existe um PDF válido (outra pessoa gerou): recarrega para mostrar.
      if (err instanceof ApiError && err.status === 409) onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`cad-notice ${failed ? "warning" : "info"} pdf-missing`} role="status">
      <p>
        <AlertTriangle size={15} aria-hidden />{" "}
        {failed ? (
          <>
            <b>Não foi possível gerar o PDF desta OS.</b> A conclusão está valendo; gere o PDF de
            novo para enviar ao cliente.
          </>
        ) : (
          <>
            <b>Esta OS ainda não tem PDF.</b> Gere o relatório para baixar ou enviar ao cliente.
          </>
        )}
      </p>
      {canRegenerate && (
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => void regenerate()}
        >
          <RefreshCw size={16} className={busy ? "spin" : undefined} aria-hidden />
          {busy ? "Gerando o PDF…" : failed ? "Gerar de novo" : "Gerar PDF"}
        </button>
      )}
      {error && (
        <p className="cad-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
