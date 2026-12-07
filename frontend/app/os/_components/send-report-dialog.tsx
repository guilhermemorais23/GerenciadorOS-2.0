"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Check,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Loader2,
  Mail,
  MessageCircle,
  Send,
  X,
} from "lucide-react";
import { ApiError } from "@/lib/api";
import type { WorkOrderDetail } from "@/lib/ordens";
import {
  SEND_MESSAGE_MAX,
  currentReport,
  reportFileInfo,
  reportFileName,
  reportPaths,
  reportsApi,
  sendErrorMessage,
  sendPayload,
  suggestedSendMessage,
  validateSendForm,
  type SendFormErrors,
} from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";
import { ReportMissing, type ReportList } from "./report-panel";
import { usePdfActions } from "./use-pdf-actions";

/**
 * Janela "Enviar relatório ao cliente". Abre sozinha logo depois de concluir a OS e também
 * pelo botão "Enviar ao cliente" do bloco Relatório PDF.
 * - E-mail já preenchido com o do cliente; mensagem sugerida; "cópia para mim" marcado.
 * - WhatsApp aparece desativado ("Em breve").
 * - Se o PDF falhou, mostra o aviso com "Gerar de novo" no lugar do formulário.
 * No celular ocupa a tela toda; Esc ou "Agora não" fecham.
 */
export function SendReportDialog({
  order,
  companyName,
  justCompleted,
  onClose,
  onChanged,
}: {
  order: WorkOrderDetail;
  companyName: string | null;
  /** Aberta logo após concluir: mostra o selo "OS concluída". */
  justCompleted: boolean;
  onClose: () => void;
  /** Gerou um PDF novo ou enviou (histórico mudou): o detalhe recarrega. */
  onChanged: () => void;
}) {
  const query = useApiQuery<ReportList>(reportPaths.reports(order.id));
  const pdf = usePdfActions(order.id, order.code);
  const current = query.data ? currentReport(query.data.data) : null;
  const dialogRef = useRef<HTMLDivElement>(null);

  const [to, setTo] = useState(order.customer.email ?? "");
  const [message, setMessage] = useState(() =>
    suggestedSendMessage(order.customer.name, companyName),
  );
  const [copyToMe, setCopyToMe] = useState(true);
  const [errors, setErrors] = useState<SendFormErrors>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [result, setResult] = useState<{ to: string; copyTo: string | null } | null>(null);

  // onClose guardado numa ref: o efeito abaixo roda só ao abrir (senão a cada recarga da
  // página o foco voltaria para a janela no meio da digitação).
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  // Ao abrir: foco na janela (sem abrir o teclado do celular), página de fundo sem rolar,
  // Esc fecha. Ao fechar, tudo volta como estava.
  useEffect(() => {
    dialogRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  async function send(event: FormEvent) {
    event.preventDefault();
    const problems = validateSendForm({ to, message });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setSending(true);
    setSendError("");
    try {
      const sent = await reportsApi.send(order.id, sendPayload({ to, message, copyToMe }));
      setResult({ to: sent.to, copyTo: sent.copyTo });
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.code === "VALIDATION_ERROR") {
        setErrors({ to: "Confira o e-mail." });
      }
      setSendError(
        err instanceof ApiError ? sendErrorMessage(err) : "Não foi possível enviar. Tente de novo.",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    // Toque no fundo escuro fecha (só se o toque começou no fundo, não ao arrastar uma
    // seleção de texto de dentro da janela para fora).
    <div
      className="pdf-dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="pdf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-report-title"
        tabIndex={-1}
      >
        <header className="pdf-dialog-head">
          <div>
            {justCompleted && (
              <span className="pdf-done-tag">
                <Check size={14} aria-hidden /> OS concluída
              </span>
            )}
            <h2 id="send-report-title">Enviar relatório ao cliente</h2>
            <p>
              {current
                ? `O PDF da ${order.code} foi gerado com fotos, assinatura e QR code.`
                : `Relatório da ${order.code}.`}
            </p>
          </div>
          <button type="button" className="pdf-dialog-close" aria-label="Fechar" onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </header>

        {query.error && !query.data ? (
          <div className="cad-notice danger" role="alert">
            {query.error.message}
          </div>
        ) : !query.data ? (
          <div className="detail-empty" role="status">
            <Loader2 size={16} className="spin" aria-hidden /> Carregando o PDF…
          </div>
        ) : !current ? (
          <ReportMissing
            orderId={order.id}
            failed
            canRegenerate={order.permissions.canRegenerateReport}
            onDone={() => {
              query.reload();
              onChanged();
            }}
          />
        ) : (
          <div className="pdf-file-card">
            <FileText size={28} className="pdf-file-icon" aria-hidden />
            <div className="pdf-file-text">
              <b>{reportFileName(order.code, current.version)}</b>
              <small>{reportFileInfo(current)}</small>
            </div>
            <div className="pdf-file-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={pdf.busy !== null}
                onClick={() => void pdf.view(current)}
              >
                <Eye size={16} aria-hidden /> {pdf.busy ? "Aguarde…" : "Ver PDF"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={pdf.busy !== null}
                onClick={() => void pdf.download(current)}
              >
                <Download size={16} aria-hidden /> Baixar
              </button>
            </div>
          </div>
        )}
        {pdf.error && (
          <div className="cad-notice danger" role="alert">
            {pdf.error}
          </div>
        )}

        {result ? (
          <div className="pdf-sent" role="status">
            <CheckCircle2 size={22} aria-hidden />
            <div>
              <b>Relatório enviado!</b>
              <p>
                Enviado para {result.to}.
                {result.copyTo ? ` Uma cópia foi para ${result.copyTo}.` : ""} O envio ficou no
                histórico da OS.
              </p>
            </div>
            <button type="button" className="btn-primary" onClick={onClose}>
              Fechar
            </button>
          </div>
        ) : (
          current &&
          order.permissions.canSendReport && (
            <form className="pdf-send-form" onSubmit={(e) => void send(e)} noValidate>
              <fieldset className="pdf-channels">
                <legend>Enviar por</legend>
                <div>
                  <button type="button" className="pdf-channel selected" aria-pressed="true">
                    <Mail size={18} aria-hidden /> E-mail
                  </button>
                  <button
                    type="button"
                    className="pdf-channel"
                    disabled
                    aria-describedby="send-whatsapp-soon"
                  >
                    <MessageCircle size={18} aria-hidden /> WhatsApp
                    <span id="send-whatsapp-soon" className="pdf-soon">
                      Em breve
                    </span>
                  </button>
                </div>
              </fieldset>
              <label className="pdf-field" htmlFor="send-to">
                <span>E-mail do cliente</span>
                <input
                  id="send-to"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  className="form-input"
                  placeholder="cliente@exemplo.com"
                  maxLength={160}
                  value={to}
                  aria-invalid={errors.to ? true : undefined}
                  aria-describedby={errors.to ? "send-to-error" : undefined}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setErrors((v) => ({ ...v, to: undefined }));
                  }}
                />
                {errors.to && (
                  <small id="send-to-error" className="cad-field-error">
                    {errors.to}
                  </small>
                )}
              </label>
              <label className="pdf-field" htmlFor="send-message">
                <span>Mensagem (opcional)</span>
                <textarea
                  id="send-message"
                  className="form-input form-textarea"
                  rows={3}
                  maxLength={SEND_MESSAGE_MAX * 2}
                  value={message}
                  aria-invalid={errors.message ? true : undefined}
                  aria-describedby="send-message-help"
                  onChange={(e) => {
                    setMessage(e.target.value);
                    setErrors((v) => ({ ...v, message: undefined }));
                  }}
                />
                <small
                  id="send-message-help"
                  className={errors.message ? "cad-field-error" : "cad-field-hint"}
                >
                  {errors.message || `${message.trim().length}/${SEND_MESSAGE_MAX} caracteres`}
                </small>
              </label>
              <label className="pdf-check">
                <input
                  type="checkbox"
                  checked={copyToMe}
                  onChange={(e) => setCopyToMe(e.target.checked)}
                />
                Enviar uma cópia para mim
              </label>
              {sendError && (
                <div className="cad-notice danger" role="alert">
                  {sendError}
                </div>
              )}
              <footer className="pdf-dialog-actions">
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Agora não
                </button>
                <button type="submit" className="btn-primary" disabled={sending}>
                  <Send size={16} aria-hidden /> {sending ? "Enviando…" : "Enviar por e-mail"}
                </button>
              </footer>
            </form>
          )
        )}
        {/* Sem permissão de envio (ex.: financeiro) ou sem PDF: só fechar. */}
        {!result && (!current || !order.permissions.canSendReport) && (
          <footer className="pdf-dialog-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Fechar
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
