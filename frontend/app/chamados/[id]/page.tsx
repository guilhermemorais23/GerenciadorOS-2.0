"use client";

/**
 * /chamados/[id] — detalhe do chamado: quem pediu, descrição, equipamento, histórico e as
 * ações (só a gestão com tickets:write; o servidor diz o que pode em `permissions`):
 * - "Em análise" / "Voltar para Novo";
 * - "Virar orçamento": cria o orçamento já preenchido e abre a edição dele;
 * - "Virar OS": janela curta com o serviço (opcional) e abre a OS criada;
 * - "Cancelar": pede o motivo.
 * O servidor é idempotente na conversão (201 criou, 200 já existia): os dois levam ao mesmo
 * lugar. Os botões travam enquanto a resposta não chega (sem clique duplo).
 * Chamado avulso (permissions.needsCustomer): "Cadastrar cliente" (vai para /clientes/novo
 * com nome e telefone e volta com ?novoCliente=ID, que liga o chamado) ou escolher um cliente
 * existente aqui mesmo.
 */
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  FileText,
  List,
  MapPin,
  Pencil,
  Phone,
  RotateCcw,
  Search,
  UserPlus,
  Wrench,
  XCircle,
} from "lucide-react";
import { PageHeader, Panel, StatusBadge } from "@/components/ui";
import { LoadState } from "@/components/cadastros";
import { CustomerPicker } from "@/components/customer-picker";
import { PaymentTermsPicker } from "@/components/payment-terms";
import { SimpleDialog } from "@/components/simple-dialog";
import { ToastViewport, useToasts } from "@/components/toast";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { servicesApi, type Paginated, type Service } from "@/lib/cadastros";
import {
  CHANNEL_LABELS,
  NEW_CUSTOMER_PARAM,
  consumeNewCustomerMark,
  markNewCustomer,
  TICKET_LIMITS,
  TICKET_STATUS_LABELS,
  TICKET_STATUS_TONES,
  describeTicketEvent,
  equipmentLabel,
  isTicketOpen,
  newCustomerHref,
  requesterPhone,
  ticketPath,
  ticketsApi,
  validateCancelReason,
  type TicketDetail,
  type TicketEventType,
} from "@/lib/chamados";
import { defaultTermsDraft, termsFromDraft, type TermsDraft } from "@/lib/financeiro";
import { formatMoney, onlyDigits } from "@/lib/format";
import { formatDateTime } from "@/lib/ordens";
import { useApiQuery } from "@/lib/use-api";
import { UrgencyBadge, WaitingBadge, useNow } from "../_components/ticket-bits";

/** Cor do marcador do histórico: convertido em verde, cancelado em vermelho. */
function eventTone(type: TicketEventType, to: string | null): "ok" | "danger" | "done" {
  if (type === "CONVERTED") return "ok";
  if (type === "STATUS_CHANGED" && to === "CANCELED") return "danger";
  return "done";
}

/** Mensagem legível de um erro da API. */
const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

export default function TicketDetailPage() {
  return (
    // useSearchParams (volta do "Cadastrar cliente") exige Suspense no Next.
    <Suspense>
      <TicketDetailView />
    </Suspense>
  );
}

function TicketDetailView() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const { can } = useAuth();
  const now = useNow();
  const query = useApiQuery<TicketDetail>(ticketPath(id));
  const { toasts, show, dismiss } = useToasts();
  const [busy, setBusy] = useState<null | "status" | "quote" | "link">(null);
  const [dialog, setDialog] = useState<null | "work-order" | "cancel">(null);
  const [picking, setPicking] = useState(false);
  const reload = query.reload;

  // Volta do "Cadastrar cliente": liga o cliente criado ao chamado (uma vez só) e limpa a URL.
  // Segurança: só liga se ESTE navegador saiu daqui pelo botão (marca na sessionStorage) e o
  // chamado ainda precisa de cliente; um link "?novoCliente=" mandado por outra pessoa não
  // altera nada.
  const newCustomerId = params.get(NEW_CUSTOMER_PARAM);
  const linked = useRef<string | null>(null);
  const needsCustomer =
    query.data && query.data.id === id ? query.data.permissions.needsCustomer : undefined;
  useEffect(() => {
    if (!newCustomerId || linked.current === newCustomerId || needsCustomer === undefined) return;
    linked.current = newCustomerId;
    const cleanUrl = `/chamados/${encodeURIComponent(id)}`;
    const expected = consumeNewCustomerMark(id);
    if (!expected || !needsCustomer) {
      router.replace(cleanUrl);
      return;
    }
    ticketsApi
      .update(id, { customerId: newCustomerId })
      .then(() => {
        show("success", "Cliente cadastrado e ligado ao chamado.");
        reload();
      })
      .catch((err: unknown) =>
        show("error", errorText(err, "Não foi possível ligar o cliente ao chamado.")),
      )
      .finally(() => router.replace(cleanUrl));
  }, [id, newCustomerId, needsCustomer, reload, router, show]);

  const ticket = query.data && query.data.id === id ? query.data : undefined;
  if (!ticket) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/chamados" />
      </div>
    );
  }

  const open = isTicketOpen(ticket.status);
  const perms = ticket.permissions;
  const phone = requesterPhone(ticket);
  const phoneDigits = onlyDigits(ticket.contactPhone || ticket.customer?.phone);
  const locked = busy !== null;

  /** Erro de conflito (outra pessoa mexeu antes): avisa e recarrega a tela. */
  function fail(err: unknown, fallback: string) {
    setBusy(null);
    show("error", errorText(err, fallback));
    if (err instanceof ApiError && (err.status === 409 || err.status === 404)) reload();
  }

  async function changeStatus(status: "NEW" | "ANALYZING") {
    setBusy("status");
    try {
      await ticketsApi.setStatus(ticket!.id, status);
      setBusy(null);
      show("success", status === "ANALYZING" ? "Chamado em análise." : "Chamado voltou para Novo.");
      reload();
    } catch (err) {
      fail(err, "Não foi possível mudar a situação.");
    }
  }

  async function convertToQuote() {
    setBusy("quote");
    try {
      const result = await ticketsApi.convertToQuote(ticket!.id);
      // Fica travado até a outra tela abrir (sem segundo clique).
      router.push(`/orcamentos/${encodeURIComponent(result.quote.id)}/editar`);
    } catch (err) {
      fail(err, "Não foi possível criar o orçamento.");
    }
  }

  async function linkCustomer(customerId: string) {
    setBusy("link");
    try {
      await ticketsApi.update(ticket!.id, { customerId });
      setBusy(null);
      setPicking(false);
      show("success", "Cliente ligado ao chamado.");
      reload();
    } catch (err) {
      fail(err, "Não foi possível ligar o cliente.");
    }
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={`CHAMADO · ${ticket.code}`}
        title={ticket.requesterName}
        description={`Registrado em ${formatDateTime(ticket.createdAt)} · ${CHANNEL_LABELS[ticket.channel]}`}
        actions={
          <>
            <Link className="btn-secondary" href="/chamados">
              <List size={16} /> Lista
            </Link>
            {perms.canEdit && (
              <Link
                className="btn-secondary"
                href={`/chamados/${encodeURIComponent(ticket.id)}/editar`}
              >
                <Pencil size={16} /> Editar
              </Link>
            )}
            {perms.canEdit && ticket.status === "NEW" && (
              <button
                type="button"
                className="btn-secondary"
                disabled={locked}
                onClick={() => void changeStatus("ANALYZING")}
              >
                <Search size={16} /> {busy === "status" ? "Salvando…" : "Em análise"}
              </button>
            )}
            {perms.canEdit && ticket.status === "ANALYZING" && (
              <button
                type="button"
                className="btn-secondary"
                disabled={locked}
                onClick={() => void changeStatus("NEW")}
              >
                <RotateCcw size={16} /> {busy === "status" ? "Salvando…" : "Voltar para Novo"}
              </button>
            )}
            {perms.canCancel && (
              <button
                type="button"
                className="btn-secondary"
                disabled={locked}
                onClick={() => setDialog("cancel")}
              >
                <XCircle size={16} /> Cancelar
              </button>
            )}
            {perms.canConvertToQuote && (
              <button
                type="button"
                className="btn-secondary"
                disabled={locked}
                onClick={() => void convertToQuote()}
              >
                <FileText size={16} /> {busy === "quote" ? "Criando…" : "Virar orçamento"}
              </button>
            )}
            {perms.canConvertToWorkOrder && (
              <button
                type="button"
                className="btn-primary"
                disabled={locked}
                onClick={() => setDialog("work-order")}
              >
                <ClipboardList size={16} /> Virar OS
              </button>
            )}
          </>
        }
      />

      <div
        className={`quote-status-bar ticket-status-bar ${ticket.status.toLowerCase()}`}
        role="status"
      >
        <StatusBadge
          label={TICKET_STATUS_LABELS[ticket.status]}
          tone={TICKET_STATUS_TONES[ticket.status]}
        />
        <UrgencyBadge urgency={ticket.urgency} />
        {ticket.status === "NEW" && <WaitingBadge now={now} createdAt={ticket.createdAt} />}
        {ticket.status === "CONVERTED" && (
          <span>
            Convertido em {formatDateTime(ticket.convertedAt)}
            {ticket.quote && (
              <>
                {" · "}
                <Link href={`/orcamentos/${encodeURIComponent(ticket.quote.id)}`}>
                  <FileText size={14} aria-hidden /> Orçamento {ticket.quote.code}
                </Link>
              </>
            )}
            {ticket.workOrder && (
              <>
                {" · "}
                <Link href={`/os/${encodeURIComponent(ticket.workOrder.id)}`}>
                  <ClipboardList size={14} aria-hidden /> {ticket.workOrder.code}
                </Link>
              </>
            )}
          </span>
        )}
        {ticket.status === "CANCELED" && (
          <span>{ticket.cancelReason ? `Motivo: ${ticket.cancelReason}` : "Cancelado"}</span>
        )}
      </div>

      {open && perms.needsCustomer && perms.canEdit && (
        <section className="cad-notice warning ticket-needs-customer">
          <p>
            <AlertTriangle size={15} aria-hidden /> <b>{ticket.requesterName}</b> ainda não é
            cliente do cadastro. Para virar orçamento, ligue o chamado a um cliente.
          </p>
          <div className="ticket-needs-actions">
            {can("customers:write") && (
              <Link
                className="btn-primary"
                onClick={() => markNewCustomer(ticket.id)}
                href={newCustomerHref({
                  name: ticket.contactName,
                  phone: ticket.contactPhone,
                  returnTo: `/chamados/${encodeURIComponent(ticket.id)}`,
                })}
              >
                <UserPlus size={16} /> Cadastrar cliente
              </Link>
            )}
            {!picking && (
              <button
                type="button"
                className="btn-secondary"
                disabled={locked}
                onClick={() => setPicking(true)}
              >
                <Search size={16} /> Escolher cliente existente
              </button>
            )}
          </div>
          {picking && (
            <div className="ticket-pick">
              <CustomerPicker
                id="ticket-link-customer"
                value=""
                label=""
                disabled={locked}
                onChange={(customer) => {
                  if (customer) void linkCustomer(customer.id);
                }}
              />
              <button
                type="button"
                className="cad-act"
                disabled={locked}
                onClick={() => setPicking(false)}
              >
                {busy === "link" ? "Ligando…" : "Fechar"}
              </button>
            </div>
          )}
        </section>
      )}

      <div className="detail-grid">
        <section className="detail-main">
          <Panel>
            <div className="detail-panel-title">
              <h2>O que precisa</h2>
            </div>
            <p className="quote-notes">{ticket.description}</p>
          </Panel>
          <Panel>
            <div className="detail-panel-title">
              <h2>Equipamento</h2>
            </div>
            {ticket.equipment ? (
              <div className="detail-contact">
                <Wrench size={15} aria-hidden />
                <span>
                  {can("equipment:read") ? (
                    <Link href={`/equipamentos/${encodeURIComponent(ticket.equipment.id)}`}>
                      {equipmentLabel(ticket.equipment)}
                    </Link>
                  ) : (
                    equipmentLabel(ticket.equipment)
                  )}
                  {[ticket.equipment.brand, ticket.equipment.model, ticket.equipment.location]
                    .filter(Boolean)
                    .map((part) => ` · ${part}`)
                    .join("")}
                </span>
              </div>
            ) : (
              <div className="detail-empty">
                <Wrench size={18} /> Nenhum equipamento informado.
              </div>
            )}
          </Panel>
        </section>

        <aside className="detail-side">
          <Panel>
            <div className="detail-panel-title">
              <h2>Quem pediu</h2>
            </div>
            <div className="detail-person">
              <div>
                <b>
                  {ticket.customer && can("customers:read") ? (
                    <Link href={`/clientes/${encodeURIComponent(ticket.customer.id)}`}>
                      {ticket.requesterName}
                    </Link>
                  ) : (
                    ticket.requesterName
                  )}
                  {!ticket.customer && <span className="os-archived-tag">sem cadastro</span>}
                  {ticket.customer?.archivedAt && (
                    <span className="os-archived-tag">arquivado</span>
                  )}
                </b>
              </div>
            </div>
            {phone && (
              <div className="detail-contact">
                <Phone size={15} aria-hidden />
                {/* Toque no telefone já liga (celular). */}
                <a href={`tel:${phoneDigits}`}>{phone}</a>
              </div>
            )}
            <div className="detail-contact">
              <MapPin size={15} aria-hidden /> {ticket.address || "Endereço não informado"}
            </div>
          </Panel>

          <Panel>
            <div className="detail-panel-title">
              <h2>Histórico</h2>
            </div>
            <div className="detail-timeline">
              {[...ticket.events].reverse().map((event) => {
                const text = describeTicketEvent(event);
                const tone = eventTone(event.type, event.toValue);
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
                      {text.detail && <small>{text.detail}</small>}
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

      {dialog === "work-order" && (
        <WorkOrderDialog ticket={ticket} onClose={() => setDialog(null)} onConflict={reload} />
      )}
      {dialog === "cancel" && (
        <CancelDialog
          ticket={ticket}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            show("success", "Chamado cancelado.");
            reload();
          }}
        />
      )}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}

/**
 * "Virar OS": escolhe o serviço (opcional — vira o primeiro item, com o preço do cadastro) e
 * cria a OS aberta e aprovada. Sem serviço = OS sem itens (completa depois).
 */
function WorkOrderDialog({
  ticket,
  onClose,
  onConflict,
}: {
  ticket: TicketDetail;
  onClose: () => void;
  onConflict: () => void;
}) {
  const router = useRouter();
  const [serviceId, setServiceId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const services = useApiQuery<Paginated<Service>>(
    servicesApi.listPath({ page: 1, pageSize: 100 }),
  );
  // Condição de pagamento (Fase H): o total previsto é o preço do serviço escolhido.
  const [termsDraft, setTermsDraft] = useState<TermsDraft>(() => defaultTermsDraft());
  const totalCents = services.data?.data.find((s) => s.id === serviceId)?.basePriceCents ?? 0;

  async function convert() {
    const terms = termsFromDraft(termsDraft, totalCents);
    if (!terms.ok) {
      setError(terms.message);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await ticketsApi.convertToWorkOrder(ticket.id, serviceId || null, terms.terms);
      // Criada agora (201) ou já existia (200): abre a mesma OS. Fica travado até abrir.
      router.push(`/os/${encodeURIComponent(result.workOrder.id)}`);
    } catch (err) {
      setSaving(false);
      setError(errorText(err, "Não foi possível criar a OS. Tente de novo."));
      if (err instanceof ApiError && err.status === 409) onConflict();
    }
  }

  return (
    <SimpleDialog
      id="ticket-work-order"
      title={`Criar OS a partir do ${ticket.code}?`}
      description="A OS nasce aberta e aprovada, com a descrição, o cliente e o equipamento do chamado. A prioridade segue a urgência."
      busy={saving}
      onClose={onClose}
    >
      <div className="simple-dialog-grid">
        <label className="simple-dialog-field">
          Serviço (opcional)
          <select
            className="form-input"
            value={serviceId}
            disabled={saving}
            onChange={(e) => setServiceId(e.target.value)}
          >
            <option value="">Sem serviço (incluir depois)</option>
            {services.data?.data.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {formatMoney(s.basePriceCents)}
              </option>
            ))}
          </select>
          {services.error && <small className="cad-field-error">{services.error.message}</small>}
        </label>
      </div>
      <PaymentTermsPicker
        id="ticket-terms"
        draft={termsDraft}
        totalCents={totalCents}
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
          Voltar
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={saving}
          onClick={() => void convert()}
        >
          {saving ? "Criando a OS…" : "Criar OS"}
        </button>
      </div>
    </SimpleDialog>
  );
}

/** Cancelar com motivo obrigatório (fica no histórico). Não tem volta. */
function CancelDialog({
  ticket,
  onClose,
  onDone,
}: {
  ticket: TicketDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function cancel() {
    const problem = validateCancelReason(reason);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await ticketsApi.cancel(ticket.id, reason);
      onDone();
    } catch (err) {
      setSaving(false);
      setError(errorText(err, "Não foi possível cancelar. Tente de novo."));
    }
  }

  return (
    <SimpleDialog
      id="ticket-cancel"
      title={`Cancelar o ${ticket.code}?`}
      description="O chamado sai da caixa de entrada. O motivo fica no histórico."
      busy={saving}
      onClose={onClose}
    >
      <label className="simple-dialog-field">
        Motivo *
        <textarea
          className="form-input form-textarea"
          value={reason}
          maxLength={TICKET_LIMITS.cancelReason}
          disabled={saving}
          placeholder="Ex.: cliente resolveu sozinho; pedido duplicado"
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setReason(e.target.value);
            setError("");
          }}
        />
      </label>
      {error && (
        <div className="cad-notice danger" role="alert">
          {error}
        </div>
      )}
      <div className="pdf-dialog-actions">
        <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>
          Voltar
        </button>
        <button
          type="button"
          className="btn-danger solid"
          disabled={saving}
          onClick={() => void cancel()}
        >
          {saving ? "Cancelando…" : "Cancelar chamado"}
        </button>
      </div>
    </SimpleDialog>
  );
}
