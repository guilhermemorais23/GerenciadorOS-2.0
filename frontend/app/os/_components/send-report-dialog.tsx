"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  Clock3,
  Download,
  Eye,
  FileText,
  Layers,
  Loader2,
  Mail,
  MessageCircle,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import { ApiError } from "@/lib/api";
import {
  SEND_CHANNELS,
  canOfferResend,
  deliveriesApi,
  duplicateNotice,
  isChannelAvailable,
  isFinalDeliveryStatus,
  sendRequestBody,
  type DeliveryChannel,
  type SendResult,
} from "@/lib/envios";
import type { WorkOrderDetail } from "@/lib/ordens";
import {
  SEND_MESSAGE_MAX,
  currentReport,
  reportFileInfo,
  reportFileName,
  reportPaths,
  sendErrorMessage,
  suggestedSendMessage,
  validateSendForm,
  type SendFormErrors,
} from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";
import { ReportMissing, type ReportList } from "./report-panel";
import { usePdfActions } from "./use-pdf-actions";

/** Ícone de cada canal na escolha. */
const CHANNEL_ICONS: Record<DeliveryChannel, typeof Mail> = {
  EMAIL: Mail,
  WHATSAPP: MessageCircle,
  BOTH: Layers,
};

/**
 * Janela "Enviar relatório ao cliente" (só a gestão envia). Abre sozinha logo depois de
 * concluir a OS (para quem pode enviar) e pelo botão "Enviar" do bloco Relatório PDF.
 * - Primeiro a escolha do canal: E-mail ativo; WhatsApp e Ambos desativados ("Em breve").
 * - Depois o formulário do e-mail: para, mensagem sugerida e "cópia para mim".
 * - O envio entra numa fila no servidor: a janela mostra "na fila" e a página acompanha o
 *   envio (onQueued), com aviso no canto da tela quando ele sai ou falha.
 * - Clique duplo não gera dois pedidos: o botão fica desativado durante o envio e o
 *   servidor devolve o envio que já existe (deduplicated). "Enviar de novo" pede
 *   confirmação e manda resend: true.
 * - Se o PDF falhou, mostra o aviso com "Gerar de novo" no lugar do formulário.
 * No celular ocupa a tela toda; Esc ou "Agora não" fecham.
 */
export function SendReportDialog({
  order,
  companyName,
  justCompleted,
  onClose,
  onChanged,
  onQueued,
}: {
  order: WorkOrderDetail;
  companyName: string | null;
  /** Aberta logo após concluir: mostra o selo "OS concluída". */
  justCompleted: boolean;
  onClose: () => void;
  /** Gerou um PDF novo: o detalhe recarrega. */
  onChanged: () => void;
  /** Um envio entrou (ou já estava) na fila: a página acompanha até ele sair. */
  onQueued: (result: SendResult) => void;
}) {
  const query = useApiQuery<ReportList>(reportPaths.reports(order.id));
  const pdf = usePdfActions(order.id, order.code);
  const current = query.data ? currentReport(query.data.data) : null;
  const dialogRef = useRef<HTMLDivElement>(null);

  const [channel, setChannel] = useState<DeliveryChannel>("EMAIL");
  const [to, setTo] = useState(order.customer.email ?? "");
  const [message, setMessage] = useState(() =>
    suggestedSendMessage(order.customer.name, companyName),
  );
  const [copyToMe, setCopyToMe] = useState(true);
  const [errors, setErrors] = useState<SendFormErrors>({});
  const [sending, setSending] = useState(false);
  // Trava síncrona contra o clique duplo (o estado "sending" só vale no próximo desenho).
  const sendingRef = useRef(false);
  const [sendError, setSendError] = useState("");
  // Envio novo que entrou na fila (mostra a confirmação no lugar do formulário).
  const [queued, setQueued] = useState<SendResult | null>(null);
  // O servidor devolveu um envio igual que já existia (clique duplo ou pedido repetido).
  const [duplicate, setDuplicate] = useState<SendResult | null>(null);
  const [confirmResend, setConfirmResend] = useState(false);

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

  /** Pede o envio. `resend` = reenvio de propósito (depois da confirmação). */
  async function send(resend: boolean) {
    if (sendingRef.current) return;
    const problems = validateSendForm({ to, message });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    sendingRef.current = true;
    setSending(true);
    setSendError("");
    try {
      const result = await deliveriesApi.send(
        order.id,
        sendRequestBody({ to, message, copyToMe, channel, resend }),
      );
      setConfirmResend(false);
      if (result.deduplicated) {
        setDuplicate(result);
        // Ainda na fila: acompanha esse mesmo envio (o aviso sai quando ele terminar).
        if (!isFinalDeliveryStatus(result.status)) onQueued(result);
      } else {
        setDuplicate(null);
        setQueued(result);
        onQueued(result);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "VALIDATION_ERROR") {
        setErrors({ to: "Confira o e-mail." });
      }
      setSendError(
        err instanceof ApiError ? sendErrorMessage(err) : "Não foi possível enviar. Tente de novo.",
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(false);
  }

  const canSend = isChannelAvailable(channel);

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
                ? `O PDF da ${order.code} foi gerado, com QR code de verificação.`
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

        {queued ? (
          <div className="pdf-sent" role="status">
            <Clock3 size={22} aria-hidden />
            <div>
              <b>Envio na fila</b>
              <p>
                O relatório vai para {queued.destination}
                {queued.copyTo ? `, com cópia para ${queued.copyTo}` : ""}. Avisamos no canto da
                tela quando o e-mail sair. Você já pode fechar esta janela.
              </p>
            </div>
            <button type="button" className="btn-primary" onClick={onClose}>
              Fechar
            </button>
          </div>
        ) : (
          current &&
          order.permissions.canSendReport && (
            <form className="pdf-send-form" onSubmit={submit} noValidate>
              <fieldset className="pdf-channels">
                <legend>Enviar por</legend>
                <div>
                  {SEND_CHANNELS.map((option) => {
                    const Icon = CHANNEL_ICONS[option.value];
                    const selected = channel === option.value;
                    return (
                      <label
                        key={option.value}
                        className={`pdf-channel ${selected ? "selected" : ""} ${option.available ? "" : "disabled"}`}
                      >
                        <input
                          type="radio"
                          name="send-channel"
                          className="sr-only"
                          value={option.value}
                          checked={selected}
                          disabled={!option.available}
                          aria-describedby={
                            option.available ? undefined : `send-soon-${option.value}`
                          }
                          onChange={() => setChannel(option.value)}
                        />
                        <Icon size={18} aria-hidden /> {option.label}
                        {!option.available && (
                          <span id={`send-soon-${option.value}`} className="pdf-soon">
                            Em breve
                          </span>
                        )}
                      </label>
                    );
                  })}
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
                    // Outro destino: o aviso de "envio repetido" não vale mais.
                    setDuplicate(null);
                    setConfirmResend(false);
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

              {duplicate && (
                <div className="cad-notice info pdf-duplicate" role="status">
                  <p>
                    <AlertTriangle size={15} aria-hidden /> {duplicateNotice(duplicate.status)}
                  </p>
                  {canOfferResend(duplicate.status) &&
                    (confirmResend ? (
                      <div className="pdf-resend-confirm">
                        <p>
                          <b>Enviar de novo para {duplicate.destination}?</b> O cliente vai receber
                          outro e-mail com o mesmo PDF.
                        </p>
                        <div className="cad-confirm">
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={sending}
                            onClick={() => setConfirmResend(false)}
                          >
                            Voltar
                          </button>
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={sending}
                            onClick={() => void send(true)}
                          >
                            <RotateCcw size={16} aria-hidden />{" "}
                            {sending ? "Enviando…" : "Sim, enviar de novo"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setConfirmResend(true)}
                      >
                        <RotateCcw size={16} aria-hidden /> Enviar de novo
                      </button>
                    ))}
                </div>
              )}
              {sendError && (
                <div className="cad-notice danger" role="alert">
                  {sendError}
                </div>
              )}
              <footer className="pdf-dialog-actions">
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Agora não
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={sending || !canSend}
                  aria-busy={sending || undefined}
                >
                  <Send size={16} aria-hidden /> {sending ? "Enviando…" : "Enviar por e-mail"}
                </button>
              </footer>
            </form>
          )
        )}
        {/* Sem permissão de envio (técnico, financeiro) ou sem PDF: só fechar. */}
        {!queued && (!current || !order.permissions.canSendReport) && (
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
