"use client";

/**
 * /orcamentos/[id] — detalhe do orçamento: cliente, itens com total, observações, histórico
 * (quem criou, editou, aprovou ou recusou, quando e o que mudou) e o link da OS criada.
 * Ações (só a gestão, só em rascunho):
 * - Aprovar: cria a OS com os itens copiados e fixos. Na mesma janela a pessoa escolhe o
 *   técnico (só no plano Equipe) e, se quiser, a data do atendimento.
 * - Recusar: motivo opcional. Aprovado ou recusado não volta para rascunho.
 */
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  List,
  MapPin,
  Package,
  Pencil,
  Phone,
  XCircle,
} from "lucide-react";
import { PageHeader, Panel, StatusBadge } from "@/components/ui";
import { LoadState } from "@/components/cadastros";
import { EquipmentPanel } from "@/components/equipamentos";
import { PaymentTermsPicker } from "@/components/payment-terms";
import { SimpleDialog } from "@/components/simple-dialog";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { techniciansApi, type Paginated, type Technician } from "@/lib/cadastros";
import { defaultTermsDraft, termsFromDraft, type TermsDraft } from "@/lib/financeiro";
import { formatMoney, formatPhone } from "@/lib/format";
import {
  STATUS_LABELS,
  STATUS_TONES,
  formatDateTime,
  formatDay,
  formatQuantity,
} from "@/lib/ordens";
import {
  QUOTE_LIMITS,
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_TONES,
  describeQuoteEvent,
  quotePath,
  quotesApi,
  validateApproval,
  validateRejectionReason,
  type QuoteDetail,
  type QuoteEventType,
} from "@/lib/orcamentos";
import { useApiQuery } from "@/lib/use-api";

/** Cor do marcador do histórico: aprovado em verde, recusado em vermelho. */
const EVENT_TONES: Record<QuoteEventType, "ok" | "danger" | "done"> = {
  CREATED: "done",
  UPDATED: "done",
  APPROVED: "ok",
  REJECTED: "danger",
};

export default function QuoteDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const query = useApiQuery<QuoteDetail>(quotePath(id));
  const [dialog, setDialog] = useState<null | "approve" | "reject">(null);
  const quote = query.data && query.data.id === id ? query.data : undefined;

  if (!quote) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/orcamentos" />
      </div>
    );
  }

  const editHref = `/orcamentos/${encodeURIComponent(quote.id)}/editar`;
  const wo = quote.workOrder;

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={`ORÇAMENTO · ${quote.code}`}
        title={quote.customer.name}
        description={`Criado em ${formatDateTime(quote.createdAt)} · ${quote.itemCount} ${
          quote.itemCount === 1 ? "item" : "itens"
        }`}
        actions={
          <>
            <Link className="btn-secondary" href="/orcamentos">
              <List size={16} /> Lista
            </Link>
            {quote.permissions.canEdit && (
              <Link className="btn-secondary" href={editHref}>
                <Pencil size={16} /> Editar
              </Link>
            )}
            {quote.permissions.canReject && (
              <button type="button" className="btn-secondary" onClick={() => setDialog("reject")}>
                <XCircle size={16} /> Recusar
              </button>
            )}
            {quote.permissions.canApprove && (
              <button type="button" className="btn-primary" onClick={() => setDialog("approve")}>
                <CheckCircle2 size={16} /> Aprovar e criar OS
              </button>
            )}
          </>
        }
      />

      <div className={`quote-status-bar ${quote.status.toLowerCase()}`} role="status">
        <StatusBadge
          label={QUOTE_STATUS_LABELS[quote.status]}
          tone={QUOTE_STATUS_TONES[quote.status]}
        />
        {quote.status === "DRAFT" && (
          <span>
            Rascunho: ainda pode mudar. Ao aprovar, a OS é criada com estes itens (fixos).
          </span>
        )}
        {quote.status === "APPROVED" && wo && (
          <span>
            Aprovado em {formatDateTime(quote.approvedAt)} ·{" "}
            <Link href={`/os/${encodeURIComponent(wo.id)}`}>
              <ClipboardList size={14} aria-hidden /> {wo.code}
            </Link>{" "}
            <StatusBadge label={STATUS_LABELS[wo.status]} tone={STATUS_TONES[wo.status]} /> ·{" "}
            {wo.technician ? wo.technician.name : "sem técnico"} · {formatDay(wo.scheduledDate)}
          </span>
        )}
        {quote.status === "REJECTED" && (
          <span>
            Recusado em {formatDateTime(quote.rejectedAt)}
            {quote.rejectionReason ? ` · Motivo: ${quote.rejectionReason}` : ""}
          </span>
        )}
        {/* Orçamento criado a partir de um chamado (Fase G). */}
        {quote.ticket && (
          <span className="quote-ticket-ref">
            Veio do chamado{" "}
            {can("tickets:read") ? (
              <Link href={`/chamados/${encodeURIComponent(quote.ticket.id)}`}>
                {quote.ticket.code}
              </Link>
            ) : (
              quote.ticket.code
            )}
          </span>
        )}
      </div>

      <div className="detail-grid">
        <section className="detail-main">
          <Panel>
            <div className="detail-panel-title">
              <h2>Serviços e materiais</h2>
              <span className="detail-progress os-money">{formatMoney(quote.totalCents)}</span>
            </div>
            {quote.items.length === 0 ? (
              <div className="detail-empty">
                <Package size={18} /> Nenhum item ainda.
                {quote.permissions.canEdit && (
                  <>
                    {" "}
                    <Link href={editHref}>Incluir itens</Link>
                  </>
                )}
              </div>
            ) : (
              <ul className="quote-items">
                {quote.items.map((item) => (
                  <li key={item.id}>
                    <div>
                      <b>{item.description}</b>
                      <span className={`cad-tag ${item.kind === "MATERIAL" ? "person" : ""}`}>
                        {item.kind === "SERVICE" ? "Serviço" : "Material"}
                      </span>
                      <small>
                        {formatQuantity(item.quantity)} × {formatMoney(item.unitPriceCents)}
                      </small>
                    </div>
                    <b className="os-money">{formatMoney(item.totalCents)}</b>
                  </li>
                ))}
                <li className="quote-items-total">
                  <span>Total do orçamento</span>
                  <b className="os-money">{formatMoney(quote.totalCents)}</b>
                </li>
              </ul>
            )}
          </Panel>
          {/* Equipamentos do orçamento (Fase G). Some quando não tem nenhum. */}
          <EquipmentPanel items={quote.equipment} />
          <Panel>
            <div className="detail-panel-title">
              <h2>Observações</h2>
            </div>
            <p className="quote-notes">{quote.notes || "Sem observações."}</p>
          </Panel>
        </section>

        <aside className="detail-side">
          <Panel>
            <div className="detail-panel-title">
              <h2>Cliente</h2>
            </div>
            <div className="detail-person">
              <div>
                <b>
                  {quote.customer.name}
                  {quote.customer.archived && <span className="os-archived-tag">arquivado</span>}
                </b>
              </div>
            </div>
            {quote.customer.phone && (
              <div className="detail-contact">
                <Phone size={15} /> {formatPhone(quote.customer.phone)}
              </div>
            )}
            <div className="detail-contact">
              <MapPin size={15} />{" "}
              {quote.address || quote.customer.address || "Endereço não informado"}
            </div>
          </Panel>

          <Panel>
            <div className="detail-panel-title">
              <h2>Histórico</h2>
            </div>
            <div className="detail-timeline">
              {[...quote.events].reverse().map((event) => {
                const text = describeQuoteEvent(event);
                const tone = EVENT_TONES[event.type] ?? "done";
                return (
                  <div className={`timeline-item timeline-${tone}`} key={event.id}>
                    <div className={`timeline-marker done ${tone}`}>
                      {tone === "danger" ? (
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

      {dialog === "approve" && (
        <ApproveDialog quote={quote} onClose={() => setDialog(null)} onChanged={query.reload} />
      )}
      {dialog === "reject" && (
        <RejectDialog
          quote={quote}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            query.reload();
          }}
        />
      )}
    </div>
  );
}

/**
 * Aprovar = criar a OS. Técnico só no plano Equipe (canAssign); data opcional, sem hora.
 * Duplo clique não cria duas OS: o botão trava e o servidor também garante (uma OS por
 * orçamento). Se outra pessoa aprovou antes, o servidor responde 409 e a tela recarrega.
 */
function ApproveDialog({
  quote,
  onClose,
  onChanged,
}: {
  quote: QuoteDetail;
  onClose: () => void;
  onChanged: () => void;
}) {
  const router = useRouter();
  const [technicianId, setTechnicianId] = useState("");
  const [date, setDate] = useState("");
  // Condição de pagamento (Fase H): vira as parcelas da OS.
  const [termsDraft, setTermsDraft] = useState<TermsDraft>(() => defaultTermsDraft());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const technicians = useApiQuery<Paginated<Technician>>(
    quote.permissions.canAssign ? techniciansApi.listPath({ page: 1, pageSize: 100 }) : null,
  );

  async function approve() {
    const problem = validateApproval({ itemCount: quote.items.length, date });
    if (problem) {
      setError(problem);
      return;
    }
    // O motivo já aparece embaixo da própria escolha; aqui só não deixa enviar.
    const terms = termsFromDraft(termsDraft, quote.totalCents);
    if (!terms.ok) {
      setError(terms.message);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const saved = await quotesApi.approve(quote.id, {
        ...(quote.permissions.canAssign ? { technicianId: technicianId || null } : {}),
        scheduledDate: date || null,
        paymentTerms: terms.terms,
      });
      // Vai direto para a OS criada.
      if (saved.workOrder) router.push(`/os/${encodeURIComponent(saved.workOrder.id)}`);
      else onChanged();
    } catch (err) {
      setSaving(false);
      if (err instanceof ApiError && err.status === 409) {
        setError(`${err.message} A tela foi atualizada.`);
        onChanged();
        return;
      }
      setError(err instanceof ApiError ? err.message : "Não foi possível aprovar. Tente de novo.");
    }
  }

  return (
    <SimpleDialog
      id="quote-approve"
      title={`Aprovar ${quote.code}?`}
      description={`Cria a OS para ${quote.customer.name} com ${quote.items.length} ${
        quote.items.length === 1 ? "item" : "itens"
      } (total ${formatMoney(quote.totalCents)}). Depois de aprovado, o orçamento não muda mais.`}
      busy={saving}
      onClose={onClose}
    >
      <div className="simple-dialog-grid">
        {quote.permissions.canAssign && (
          <label className="simple-dialog-field">
            Técnico (opcional)
            <select
              className="form-input"
              value={technicianId}
              disabled={saving}
              onChange={(e) => setTechnicianId(e.target.value)}
            >
              <option value="">Definir depois</option>
              {technicians.data?.data.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.specialty ? ` · ${t.specialty}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="simple-dialog-field">
          Data do atendimento (opcional)
          <input
            type="date"
            className="form-input"
            value={date}
            min="2000-01-01"
            max="2100-12-31"
            disabled={saving}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      </div>
      <PaymentTermsPicker
        id="quote-terms"
        draft={termsDraft}
        totalCents={quote.totalCents}
        disabled={saving}
        onChange={(next) => {
          setTermsDraft(next);
          setError("");
        }}
      />
      {error && (
        <div className="cad-notice danger" role="alert">
          {error}
        </div>
      )}
      <div className="pdf-dialog-actions">
        <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={saving || quote.items.length === 0}
          onClick={() => void approve()}
        >
          {saving ? "Criando a OS…" : "Aprovar e criar OS"}
        </button>
      </div>
      {quote.items.length === 0 && (
        <p className="simple-dialog-text">Inclua pelo menos um item antes de aprovar.</p>
      )}
    </SimpleDialog>
  );
}

/** Recusar com motivo opcional (fica no histórico). Não tem volta. */
function RejectDialog({
  quote,
  onClose,
  onDone,
}: {
  quote: QuoteDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function reject() {
    const problem = validateRejectionReason(reason);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await quotesApi.reject(quote.id, reason);
      onDone();
    } catch (err) {
      setSaving(false);
      setError(err instanceof ApiError ? err.message : "Não foi possível recusar. Tente de novo.");
    }
  }

  return (
    <SimpleDialog
      id="quote-reject"
      title={`Recusar ${quote.code}?`}
      description="O orçamento fica recusado e não volta para rascunho. Nenhuma OS é criada."
      busy={saving}
      onClose={onClose}
    >
      <label className="simple-dialog-field">
        Motivo (opcional)
        <textarea
          className="form-input form-textarea"
          placeholder="Ex.: cliente achou caro, fechou com outro…"
          maxLength={QUOTE_LIMITS.rejectionReason}
          value={reason}
          disabled={saving}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      {error && (
        <div className="cad-notice danger" role="alert">
          {error}
        </div>
      )}
      <div className="pdf-dialog-actions">
        <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn-danger"
          disabled={saving}
          onClick={() => void reject()}
        >
          {saving ? "Recusando…" : "Recusar orçamento"}
        </button>
      </div>
    </SimpleDialog>
  );
}
