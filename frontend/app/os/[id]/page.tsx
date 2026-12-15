"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  List,
  Lock,
  MapPin,
  Package,
  Pencil,
  Phone,
  RotateCcw,
} from "lucide-react";
import { PageHeader, Panel, StatusBadge } from "@/components/ui";
import { LoadState } from "@/components/cadastros";
import { EquipmentPanel } from "@/components/equipamentos";
import { ToastViewport, useToasts } from "@/components/toast";
import { ApiError } from "@/lib/api";
import { initials, useAuth } from "@/lib/auth";
import { deliveryPaths, deliveryToast, type SendResult } from "@/lib/envios";
import { formatMoney, formatPhone } from "@/lib/format";
import {
  PRIORITY_LABELS,
  REOPEN_REASON_MAX,
  TRANSITION_LABELS,
  describeEvent,
  displayStatus,
  eventTone,
  formatDateTime,
  formatQuantity,
  formatDay,
  formatDayShort,
  orderPath,
  ordersApi,
  pendingPriceCount,
  priorityClass,
  quoteBadge,
  quoteBlockedTransitions,
  quoteDraftHint,
  validateReopenReason,
  type WorkOrderDetail,
  type WorkOrderStatus,
} from "@/lib/ordens";
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  canDownloadReport,
  reportPaths,
  type WorkOrderSignature,
} from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";
import { BillingPanel } from "../_components/billing-panel";
import { CompletionReport } from "../_components/completion-report";
import { OrderPhotos } from "../_components/order-photos";
import { OrderSignatures } from "../_components/order-signatures";
import { ReportPanel, type DeliveryList } from "../_components/report-panel";
import { SendReportDialog } from "../_components/send-report-dialog";
import { useDeliveryTracker, type TrackedOutcome } from "../_components/use-delivery-tracker";

/** "há 5 min", "há 3 h", "há 2 dias" desde a abertura. */
function since(iso: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} dias`;
}

/** Status que pedem confirmação antes (não têm volta). */
const FINAL: WorkOrderStatus[] = ["COMPLETED", "CANCELED"];

/** /os/[id] — detalhe da OS: dados, itens com total, responsável, cliente e histórico. */
export default function OrderDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { can, state } = useAuth();
  const query = useApiQuery<WorkOrderDetail>(orderPath(id));
  // Janela de envio do PDF: "completed" = abriu sozinha logo após concluir; "manual" = botão.
  const [sendDialog, setSendDialog] = useState<null | "completed" | "manual">(null);
  const [busy, setBusy] = useState<WorkOrderStatus | null>(null);
  const [confirming, setConfirming] = useState<WorkOrderStatus | null>(null);
  const [actionError, setActionError] = useState("");
  // Concluir barrado porque há material com preço a definir (409 PRICE_PENDING).
  const [pricePendingError, setPricePendingError] = useState("");
  // Diálogo de reabertura: aberto/fechado, motivo digitado, erro e envio em andamento.
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenError, setReopenError] = useState("");
  const [reopening, setReopening] = useState(false);
  // Aprovação do orçamento: confirmação aberta e pedido em andamento.
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [approving, setApproving] = useState(false);
  const order = query.data && query.data.id === id ? query.data : undefined;
  // Envios do PDF ao cliente (só existem com a OS concluída).
  const deliveries = useApiQuery<DeliveryList>(
    // Técnico não vê o histórico de envios (403): nem pede.
    order?.status === "COMPLETED" && canDownloadReport(order.permissions)
      ? deliveryPaths.list(id)
      : null,
  );
  // Avisos no canto da tela (envio saiu / falhou).
  const toasts = useToasts();
  const reloadOrder = query.reload;
  const reloadDeliveries = deliveries.reload;
  const showToast = toasts.show;
  // Fim do acompanhamento de um envio: aviso no canto + listas atualizadas (envios e
  // histórico). Código da OS e destino vêm guardados do momento do pedido.
  const onDeliveryDone = useCallback(
    ({ step, delivery }: TrackedOutcome, meta: { code: string; destination: string }) => {
      const toast = deliveryToast({
        step,
        orderCode: meta.code,
        destination: delivery?.destination ?? meta.destination,
        lastError: delivery?.lastError,
      });
      showToast(toast.tone, toast.text);
      reloadDeliveries();
      reloadOrder();
    },
    [reloadDeliveries, reloadOrder, showToast],
  );
  const track = useDeliveryTracker(id, onDeliveryDone);
  // Ao pedir para concluir, confere se o cliente já assinou (aviso suave, não bloqueia).
  const signatures = useApiQuery<{ data: WorkOrderSignature[] }>(
    confirming === "COMPLETED" && order ? reportPaths.signatures(order.id) : null,
  );
  const missingCustomerSignature =
    confirming === "COMPLETED" &&
    !signatures.loading &&
    !signatures.error &&
    signatures.data !== undefined &&
    !signatures.data.data.some((s) => s.role === "CUSTOMER");

  if (!order) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/os" />
      </div>
    );
  }

  /** Um envio entrou (ou já estava) na fila: atualiza a lista e acompanha até ele sair. */
  function onQueued(result: SendResult) {
    reloadDeliveries();
    track(result.id, { code: order!.code, destination: result.destination });
  }

  async function changeStatus(status: WorkOrderStatus) {
    setBusy(status);
    setActionError("");
    setPricePendingError("");
    try {
      const updated = await ordersApi.changeStatus(order!.id, status);
      setConfirming(null);
      query.reload();
      // Concluiu: abre a janela de envio do PDF só para quem pode enviar (a gestão). O
      // técnico continua vendo e baixando o PDF no bloco "Relatório PDF".
      if (status === "COMPLETED" && updated.permissions.canSendReport) {
        setSendDialog("completed");
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "PRICE_PENDING") {
        // Aviso próprio (amarelo), com o caminho para resolver; fecha a confirmação.
        setPricePendingError(err.message);
        setConfirming(null);
        query.reload();
        return;
      }
      setActionError(
        err instanceof ApiError ? err.message : "Não foi possível mudar o status. Tente de novo.",
      );
      // Se outra pessoa mudou a OS, recarrega para mostrar o estado atual.
      if (err instanceof ApiError && err.status === 409) query.reload();
    } finally {
      setBusy(null);
    }
  }

  /** Aprova o orçamento (gestão). O servidor explica o 409 (sem itens, preço a definir...). */
  async function approveQuote() {
    setApproving(true);
    setActionError("");
    try {
      await ordersApi.approveQuote(order!.id);
      setConfirmApprove(false);
      query.reload();
    } catch (err) {
      setConfirmApprove(false);
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Não foi possível aprovar o orçamento. Tente de novo.",
      );
      if (err instanceof ApiError && err.status === 409) query.reload();
    } finally {
      setApproving(false);
    }
  }

  /** Envia a reabertura com o motivo; deu certo, fecha o diálogo e recarrega a OS. */
  async function reopen(event: React.FormEvent) {
    event.preventDefault();
    const problem = validateReopenReason(reopenReason);
    if (problem) {
      setReopenError(problem);
      return;
    }
    setReopening(true);
    setReopenError("");
    try {
      await ordersApi.reopen(order!.id, reopenReason);
      setReopenOpen(false);
      setReopenReason("");
      setActionError("");
      setPricePendingError("");
      query.reload();
    } catch (err) {
      setReopenError(
        err instanceof ApiError ? err.message : "Não foi possível reabrir a OS. Tente de novo.",
      );
      // Já não está concluída (outra pessoa mudou): recarrega para mostrar o estado atual.
      if (err instanceof ApiError && err.status === 409) query.reload();
    } finally {
      setReopening(false);
    }
  }

  const status = displayStatus(order);
  // Itens com preço "a definir pela gestão" (impedem concluir).
  const pendingCount = pendingPriceCount(order.items);
  const finished = order.status === "COMPLETED" || order.status === "CANCELED";
  // Gestão pode resolver na hora: leva direto para a edição dos preços.
  const canFixPrices = order.permissions.canEdit && order.permissions.canEditPrices;
  const editHref = `/os/${encodeURIComponent(order.id)}/editar`;
  const { transitions } = order.permissions;
  // Botão principal: o próximo passo natural; os demais ficam como secundários.
  const primary = (["COMPLETED", "IN_PROGRESS", "SCHEDULED"] as WorkOrderStatus[]).find((s) =>
    transitions.includes(s),
  );
  const secondary = transitions.filter((s) => s !== primary);
  // Orçamento: selo e os botões que esperam a aprovação (aparecem desativados).
  const isTechnician = state.status === "authenticated" && state.session.user.role === "TECHNICIAN";
  const quote = quoteBadge(order);
  const quoteBlocked = quoteBlockedTransitions(order, { isTechnician });
  const quoteDraftOpen = order.quoteStatus === "DRAFT" && !finished;
  const canOpenCustomer = can("customers:write") && !order.customer.archived;
  const companyName =
    state.status === "authenticated" && state.session.kind === "organization"
      ? state.session.organization.name
      : null;
  // Texto do botão enquanto espera: concluir também gera o PDF (pode levar alguns segundos).
  const waitLabel = busy === "COMPLETED" ? "Concluindo e gerando o PDF…" : "Aguarde…";

  const actionButton = (target: WorkOrderStatus, isPrimary: boolean) => (
    <button
      key={target}
      type="button"
      className={target === "CANCELED" ? "btn-danger" : isPrimary ? "btn-primary" : "btn-secondary"}
      disabled={busy !== null}
      onClick={() => (FINAL.includes(target) ? setConfirming(target) : void changeStatus(target))}
    >
      {target === "COMPLETED" && <CheckCircle2 size={16} />}
      {busy === target ? waitLabel : TRANSITION_LABELS[target]}
    </button>
  );

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={`ORDEM DE SERVIÇO · ${order.code}`}
        title={order.title}
        description={`${order.customer.name}${order.customer.city ? ` · ${order.customer.city}` : ""}`}
        actions={
          <>
            <Link className="btn-secondary" href="/os">
              <List size={16} /> Lista de OS
            </Link>
            {order.permissions.canEdit && (
              <Link className="btn-secondary" href={editHref}>
                <Pencil size={16} /> Editar
              </Link>
            )}
            {order.permissions.canReopen && (
              <button
                type="button"
                className="btn-secondary"
                aria-expanded={reopenOpen}
                aria-controls="os-reopen"
                onClick={() => {
                  setReopenOpen(true);
                  setReopenError("");
                }}
              >
                <RotateCcw size={16} /> Reabrir OS
              </button>
            )}
            {order.permissions.canApproveQuote && (
              <button
                type="button"
                className="btn-primary"
                aria-expanded={confirmApprove}
                aria-controls="os-approve-quote"
                disabled={approving}
                onClick={() => {
                  setConfirmApprove(true);
                  setActionError("");
                }}
              >
                <ClipboardCheck size={16} /> Aprovar orçamento
              </button>
            )}
            {primary && actionButton(primary, true)}
          </>
        }
      />
      <div className="detail-status-row">
        <StatusBadge label={status.label} tone={status.tone} />
        {quote && <StatusBadge label={quote.label} tone={quote.tone} />}
        <span className={priorityClass(order.priority)}>
          Prioridade {PRIORITY_LABELS[order.priority].toLowerCase()}
        </span>
        <span className="detail-muted">
          <Clock3 size={14} /> Aberta há {since(order.createdAt)}
        </span>
        {(secondary.length > 0 || quoteBlocked.length > 0) && (
          <span className="os-status-actions">
            {secondary.map((target) => actionButton(target, false))}
            {/* Esperam a aprovação do orçamento: desativados, com a explicação abaixo. */}
            {quoteBlocked.map((target) => (
              <button
                key={target}
                type="button"
                className="btn-secondary"
                disabled
                aria-describedby="os-quote-draft-hint"
              >
                <Lock size={14} aria-hidden /> {TRANSITION_LABELS[target]}
              </button>
            ))}
          </span>
        )}
      </div>

      {quoteDraftOpen && (
        <div id="os-quote-draft-hint" className="cad-notice info os-quote-hint" role="note">
          <Lock size={15} aria-hidden /> {quoteDraftHint(isTechnician)}
        </div>
      )}

      {/* Confirmação da aprovação do orçamento (some se a OS deixou de poder aprovar). */}
      {confirmApprove && order.permissions.canApproveQuote && (
        <div
          id="os-approve-quote"
          className="cad-notice info os-confirm"
          role="dialog"
          aria-labelledby="os-approve-quote-title"
        >
          <b id="os-approve-quote-title">Aprovar o orçamento da {order.code}?</b> Total de{" "}
          <b className="os-money">{formatMoney(order.totalCents)}</b> em {order.items.length}{" "}
          {order.items.length === 1 ? "item" : "itens"}. Depois de aprovado, os itens ficam fixos:
          qualquer mudança exige o motivo (aditivo), que fica no histórico. A OS passa a poder ser
          agendada e iniciada.
          {order.items.length === 0 && (
            <p className="os-confirm-warning">
              <AlertTriangle size={15} aria-hidden /> A OS ainda não tem itens. Inclua pelo menos um
              em “Editar” antes de aprovar.
            </p>
          )}
          {pendingCount > 0 && (
            <p className="os-confirm-warning">
              <AlertTriangle size={15} aria-hidden /> Há {pendingCount}{" "}
              {pendingCount === 1 ? "item" : "itens"} com preço a definir. Defina o preço antes de
              aprovar.
            </p>
          )}
          <div className="cad-confirm">
            <button
              type="button"
              className="btn-secondary"
              disabled={approving}
              onClick={() => setConfirmApprove(false)}
            >
              Voltar
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={approving}
              onClick={() => void approveQuote()}
            >
              <ClipboardCheck size={16} aria-hidden />{" "}
              {approving ? "Aprovando…" : "Sim, aprovar orçamento"}
            </button>
          </div>
        </div>
      )}

      {confirming && (
        <div className={`cad-notice ${confirming === "CANCELED" ? "danger" : "info"} os-confirm`}>
          <b>
            {confirming === "COMPLETED" ? `Concluir a ${order.code}?` : `Cancelar a ${order.code}?`}
          </b>{" "}
          {confirming === "COMPLETED"
            ? "Depois de concluída, a OS não pode mais ser editada (só a gestão pode reabrir). O PDF com fotos e assinaturas é gerado na hora e a gestão recebe o aviso no sino."
            : "A OS cancelada sai da agenda e não pode ser reaberta."}
          {missingCustomerSignature && (
            <p className="os-confirm-hint">
              <AlertTriangle size={15} aria-hidden /> O cliente ainda não assinou. Dá para concluir
              assim mesmo, mas o PDF sai sem a assinatura dele (colete em “Assinaturas”).
            </p>
          )}
          {confirming === "COMPLETED" && pendingCount > 0 && (
            <p className="os-confirm-warning">
              <AlertTriangle size={15} aria-hidden /> Há {pendingCount}{" "}
              {pendingCount === 1 ? "item" : "itens"} com preço a definir. A OS só pode ser
              concluída depois que a gestão definir o preço.
            </p>
          )}
          <div className="cad-confirm">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy !== null}
              onClick={() => setConfirming(null)}
            >
              Voltar
            </button>
            <button
              type="button"
              className={confirming === "CANCELED" ? "btn-danger solid" : "btn-primary"}
              disabled={busy !== null}
              onClick={() => void changeStatus(confirming)}
            >
              {busy ? waitLabel : confirming === "COMPLETED" ? "Sim, concluir" : "Sim, cancelar"}
            </button>
          </div>
        </div>
      )}
      {/* Diálogo de reabertura (some sozinho se a OS deixou de poder ser reaberta). */}
      {reopenOpen && order.permissions.canReopen && (
        <form
          id="os-reopen"
          className="cad-notice info os-confirm os-reopen"
          role="dialog"
          aria-labelledby="os-reopen-title"
          onSubmit={(e) => void reopen(e)}
          noValidate
        >
          <b id="os-reopen-title">Reabrir a {order.code}?</b> A OS volta para “Em andamento” e pode
          ser editada de novo. O motivo fica registrado no histórico.
          <label className="os-reopen-field" htmlFor="os-reopen-reason">
            <span>Motivo da reabertura *</span>
            <textarea
              id="os-reopen-reason"
              className="form-input form-textarea"
              placeholder="Ex.: cliente pediu retorno, serviço precisa de ajuste…"
              maxLength={REOPEN_REASON_MAX}
              value={reopenReason}
              aria-invalid={reopenError ? true : undefined}
              aria-describedby="os-reopen-help"
              autoFocus
              onChange={(e) => {
                setReopenReason(e.target.value);
                setReopenError("");
              }}
            />
            <small id="os-reopen-help" className={reopenError ? "cad-field-error" : "detail-muted"}>
              {reopenError || `${reopenReason.trim().length}/${REOPEN_REASON_MAX} caracteres`}
            </small>
          </label>
          <div className="cad-confirm">
            <button
              type="button"
              className="btn-secondary"
              disabled={reopening}
              onClick={() => {
                setReopenOpen(false);
                setReopenError("");
              }}
            >
              Voltar
            </button>
            <button type="submit" className="btn-primary" disabled={reopening}>
              <RotateCcw size={16} /> {reopening ? "Aguarde…" : "Sim, reabrir"}
            </button>
          </div>
        </form>
      )}
      {pricePendingError && (
        <div className="cad-notice warning" role="alert">
          <AlertTriangle size={15} aria-hidden /> <b>Não dá para concluir ainda.</b>{" "}
          {pricePendingError}
          {canFixPrices && (
            <>
              {" "}
              <Link href={editHref}>Definir preços</Link>
            </>
          )}
        </div>
      )}
      {actionError && (
        <div className="cad-notice danger" role="alert">
          {actionError}
        </div>
      )}
      {pendingCount > 0 && !finished && !pricePendingError && (
        <div className="cad-notice warning" role="status">
          <AlertTriangle size={15} aria-hidden /> {pendingCount}{" "}
          {pendingCount === 1 ? "item está" : "itens estão"} com preço a definir pela gestão. A OS
          só pode ser concluída depois que o preço for definido.
          {canFixPrices && (
            <>
              {" "}
              <Link href={editHref}>Definir preços</Link>
            </>
          )}
        </div>
      )}
      {order.overdue && (
        <div className="cad-notice warning" role="status">
          <AlertTriangle size={15} aria-hidden /> A data marcada ({formatDay(order.scheduledDay)})
          já passou e a OS ainda não foi concluída.
        </div>
      )}

      <div className="detail-grid">
        <section className="detail-main">
          {/* OS concluída: o PDF vem primeiro (é o que se faz com ela agora: ver e enviar).
              key: busca a lista de versões de novo quando uma versão nova aparece. */}
          {order.status === "COMPLETED" && (
            <ReportPanel
              key={order.latestReport?.id ?? "sem-pdf"}
              order={order}
              deliveries={deliveries}
              onSend={() => setSendDialog("manual")}
              onChanged={query.reload}
            />
          )}
          <Panel>
            <div className="detail-panel-title">
              <h2>Resumo do atendimento</h2>
              <span className="detail-muted">Atualizada {formatDateTime(order.updatedAt)}</span>
            </div>
            <div className="detail-summary-grid">
              <div>
                <small>Serviço principal</small>
                <b>
                  {order.service ? order.service.name : "Não definido"}
                  {order.service?.archived && <span className="os-archived-tag">arquivado</span>}
                </b>
              </div>
              <div>
                <small>Solicitação</small>
                <b>{order.title}</b>
              </div>
              <div>
                <small>Data do atendimento</small>
                <b>{formatDay(order.scheduledDay)}</b>
              </div>
              {/* OS criada pela aprovação de um orçamento: link para ele (Fase F). */}
              {order.quote && (
                <div>
                  <small>Orçamento de origem</small>
                  <b>
                    {can("quotes:read") ? (
                      <Link href={`/orcamentos/${encodeURIComponent(order.quote.id)}`}>
                        {order.quote.code}
                      </Link>
                    ) : (
                      order.quote.code
                    )}
                  </b>
                </div>
              )}
              {/* Preventiva gerada por um contrato (Fase G): link para o contrato. */}
              {order.contract && (
                <div>
                  <small>
                    Preventiva do contrato
                    {order.contractPeriod ? ` · ${formatDayShort(order.contractPeriod)}` : ""}
                  </small>
                  <b>
                    {can("contracts:read") ? (
                      <Link href={`/contratos/${encodeURIComponent(order.contract.id)}`}>
                        {order.contract.code}
                      </Link>
                    ) : (
                      order.contract.code
                    )}{" "}
                    · {order.contract.title}
                  </b>
                </div>
              )}
              {/* OS aberta a partir de um chamado (Fase G). */}
              {order.ticket && (
                <div>
                  <small>Veio do chamado</small>
                  <b>
                    {can("tickets:read") ? (
                      <Link href={`/chamados/${encodeURIComponent(order.ticket.id)}`}>
                        {order.ticket.code}
                      </Link>
                    ) : (
                      order.ticket.code
                    )}
                  </b>
                </div>
              )}
              {/* Pagamento: só para quem vê o financeiro (o técnico não vê valores a receber).
                  Situação derivada das parcelas (Fase H): A receber, Pago em parte ou Pago. */}
              {can("finance:read") && order.status !== "CANCELED" && (
                <div>
                  <small>Pagamento</small>
                  <b className={order.paymentStatus === "PAID" ? "stat-green" : undefined}>
                    {order.paymentStatus === "PAID"
                      ? `Pago${order.paymentMethod ? ` · ${PAYMENT_METHOD_LABELS[order.paymentMethod]}` : ""}${
                          order.paidAt ? ` em ${formatDateTime(order.paidAt)}` : ""
                        }`
                      : order.paymentStatus
                        ? PAYMENT_STATUS_LABELS[order.paymentStatus]
                        : "Sem cobrança"}
                  </b>
                </div>
              )}
              <div>
                <small>Local</small>
                <b>{order.address || order.customer.address || "Não informado"}</b>
              </div>
            </div>
            <div className="detail-description">
              <small>DESCRIÇÃO</small>
              <p>{order.description || "Sem descrição."}</p>
            </div>
          </Panel>

          {/* Equipamentos atendidos (Fase G). Some quando a OS não tem nenhum. */}
          <EquipmentPanel items={order.equipment} />

          <Panel>
            <div className="detail-panel-title">
              <h2>Serviços e materiais</h2>
              <span className="detail-progress os-money">{formatMoney(order.totalCents)}</span>
            </div>
            {order.items.length === 0 ? (
              <div className="detail-empty">
                <Package size={18} /> Nenhum item registrado nesta OS.
                {order.permissions.canEdit && order.permissions.canEditItems && !finished && (
                  <>
                    {" "}
                    <Link className="text-link" href={editHref}>
                      Incluir serviços e materiais
                    </Link>
                  </>
                )}
              </div>
            ) : (
              <div className="os-table-scroll">
                <table className="cad-table os-items-table">
                  <thead>
                    <tr>
                      <th>ITEM</th>
                      <th className="num">QTD.</th>
                      <th className="num">VALOR UNIT.</th>
                      <th className="num">TOTAL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.items.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <b>{item.description}</b>
                          <span className={`cad-tag ${item.kind === "MATERIAL" ? "person" : ""}`}>
                            {item.kind === "SERVICE" ? "Serviço" : "Material"}
                          </span>
                          {item.pricePending && (
                            <span className="os-price-pending">Preço a definir</span>
                          )}
                        </td>
                        <td className="num">{formatQuantity(item.quantity)}</td>
                        {/* Preço pendente: mostra "a definir" no lugar de R$ 0,00. */}
                        <td className="num os-money">
                          {item.pricePending ? "A definir" : formatMoney(item.unitPriceCents)}
                        </td>
                        <td className="num os-money">
                          {item.pricePending ? "A definir" : formatMoney(item.totalCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3}>
                        Total da OS
                        {pendingCount > 0 && (
                          <span className="os-row-sub">Sem os itens com preço a definir</span>
                        )}
                      </td>
                      <td className="num os-money">
                        <b>{formatMoney(order.totalCents)}</b>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Panel>

          {/* Pagamento (Fase H): condição e parcelas, com a baixa por parcela. */}
          {can("finance:read") && (
            <BillingPanel
              key={`${order.id}|${order.totalCents}|${order.status}`}
              orderId={order.id}
              totalCents={order.totalCents}
              onChanged={query.reload}
            />
          )}

          {/* Relatório de conclusão, fotos e assinaturas: o que vai no PDF entregue ao cliente.
              key: recomeça o formulário quando a OS passa a poder (ou não) ser editada. */}
          <CompletionReport
            key={`${order.id}|${order.permissions.canEdit}`}
            order={order}
            onSaved={query.reload}
          />
          <OrderPhotos
            orderId={order.id}
            canCollect={order.permissions.canCollect}
            onLocked={query.reload}
          />
          <OrderSignatures order={order} onChanged={query.reload} />
        </section>

        <aside className="detail-side">
          <Panel>
            <div className="detail-panel-title">
              <h2>Responsável</h2>
            </div>
            {order.technician ? (
              <>
                <div className="detail-person">
                  <div className="detail-avatar">{initials(order.technician.name)}</div>
                  <div>
                    <b>
                      {order.technician.name}
                      {order.technician.archived && (
                        <span className="os-archived-tag">arquivado</span>
                      )}
                    </b>
                    <small>
                      Técnico{order.technician.specialty ? ` · ${order.technician.specialty}` : ""}
                    </small>
                  </div>
                </div>
                {order.technician.phone && (
                  <div className="detail-contact">
                    <Phone size={15} /> {formatPhone(order.technician.phone)}
                  </div>
                )}
              </>
            ) : (
              <div className="detail-empty">Sem técnico atribuído.</div>
            )}
            <div className="detail-contact">
              <CalendarClock size={15} /> {formatDay(order.scheduledDay)}
            </div>
          </Panel>

          <Panel>
            <div className="detail-panel-title">
              <h2>Cliente</h2>
            </div>
            <div className="detail-person">
              <div className="detail-avatar client-avatar">{initials(order.customer.name)}</div>
              <div>
                <b>
                  {order.customer.name}
                  {order.customer.archived && <span className="os-archived-tag">arquivado</span>}
                </b>
                <small>{order.customer.type === "COMPANY" ? "Empresa" : "Pessoa"}</small>
              </div>
            </div>
            {order.customer.phone && (
              <div className="detail-contact">
                <Phone size={15} /> {formatPhone(order.customer.phone)}
              </div>
            )}
            {(order.customer.address || order.customer.city) && (
              <div className="detail-contact">
                <MapPin size={15} />{" "}
                {[order.customer.address, order.customer.city].filter(Boolean).join(" · ")}
              </div>
            )}
            {canOpenCustomer && (
              <Link
                className="detail-action full"
                href={`/clientes/${encodeURIComponent(order.customer.id)}`}
              >
                Abrir cadastro do cliente
              </Link>
            )}
          </Panel>

          <Panel>
            <div className="detail-panel-title">
              <h2>Histórico</h2>
            </div>
            <div className="detail-timeline">
              {[...order.events].reverse().map((event) => {
                const text = describeEvent(event);
                // Destaque: falha em vermelho, aditivo em amarelo, aprovação/envio em verde.
                const tone = eventTone(event.type);
                return (
                  <div className={`timeline-item timeline-${tone}`} key={event.id}>
                    <div className={`timeline-marker done ${tone}`}>
                      {tone === "danger" || tone === "warn" ? (
                        <AlertTriangle size={9} aria-hidden />
                      ) : (
                        <CheckCircle2 size={12} aria-hidden />
                      )}
                    </div>
                    <div>
                      <b>{text.title}</b>
                      <small>{text.detail}</small>
                      <span>
                        {formatDateTime(event.createdAt)} · {event.userName}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        </aside>
      </div>

      {/* Só abre com a OS já concluída na tela (logo após concluir, espera o recarregamento). */}
      {sendDialog && order.status === "COMPLETED" && (
        <SendReportDialog
          key={order.latestReport?.id ?? "sem-pdf"}
          order={order}
          companyName={companyName}
          justCompleted={sendDialog === "completed"}
          onClose={() => setSendDialog(null)}
          onChanged={query.reload}
          onQueued={onQueued}
        />
      )}
      {/* Avisos do envio (canto superior direito). Sempre na tela, para o leitor anunciar. */}
      <ToastViewport toasts={toasts.toasts} onDismiss={toasts.dismiss} />
    </div>
  );
}
