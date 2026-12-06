"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  Camera,
  CheckCircle2,
  Clock3,
  FileText,
  List,
  Mail,
  MapPin,
  Package,
  Pencil,
  Phone,
} from "lucide-react";
import { PageHeader, Panel, StatusBadge } from "@/components/ui";
import { LoadState } from "@/components/cadastros";
import { ApiError } from "@/lib/api";
import { initials, useAuth } from "@/lib/auth";
import { formatMoney, formatPhone } from "@/lib/format";
import {
  PRIORITY_LABELS,
  TRANSITION_LABELS,
  describeEvent,
  displayStatus,
  formatDateTime,
  formatSchedule,
  orderPath,
  ordersApi,
  priorityClass,
  type WorkOrderDetail,
  type WorkOrderStatus,
} from "@/lib/ordens";
import { useApiQuery } from "@/lib/use-api";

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
  const { can } = useAuth();
  const query = useApiQuery<WorkOrderDetail>(orderPath(id));
  const [busy, setBusy] = useState<WorkOrderStatus | null>(null);
  const [confirming, setConfirming] = useState<WorkOrderStatus | null>(null);
  const [actionError, setActionError] = useState("");
  const order = query.data && query.data.id === id ? query.data : undefined;

  if (!order) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/os" />
      </div>
    );
  }

  async function changeStatus(status: WorkOrderStatus) {
    setBusy(status);
    setActionError("");
    try {
      await ordersApi.changeStatus(order!.id, status);
      setConfirming(null);
      query.reload();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Não foi possível mudar o status. Tente de novo.",
      );
      // Se outra pessoa mudou a OS, recarrega para mostrar o estado atual.
      if (err instanceof ApiError && err.status === 409) query.reload();
    } finally {
      setBusy(null);
    }
  }

  const status = displayStatus(order);
  const { transitions } = order.permissions;
  // Botão principal: o próximo passo natural; os demais ficam como secundários.
  const primary = (["COMPLETED", "IN_PROGRESS", "SCHEDULED"] as WorkOrderStatus[]).find((s) =>
    transitions.includes(s),
  );
  const secondary = transitions.filter((s) => s !== primary);
  const canOpenCustomer = can("customers:write") && !order.customer.archived;

  const actionButton = (target: WorkOrderStatus, isPrimary: boolean) => (
    <button
      key={target}
      type="button"
      className={target === "CANCELED" ? "btn-danger" : isPrimary ? "btn-primary" : "btn-secondary"}
      disabled={busy !== null}
      onClick={() => (FINAL.includes(target) ? setConfirming(target) : void changeStatus(target))}
    >
      {target === "COMPLETED" && <CheckCircle2 size={16} />}
      {busy === target ? "Aguarde…" : TRANSITION_LABELS[target]}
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
              <Link className="btn-secondary" href={`/os/${encodeURIComponent(order.id)}/editar`}>
                <Pencil size={16} /> Editar
              </Link>
            )}
            {primary && actionButton(primary, true)}
          </>
        }
      />
      <div className="detail-status-row">
        <StatusBadge label={status.label} tone={status.tone} />
        <span className={priorityClass(order.priority)}>
          Prioridade {PRIORITY_LABELS[order.priority].toLowerCase()}
        </span>
        <span className="detail-muted">
          <Clock3 size={14} /> Aberta há {since(order.createdAt)}
        </span>
        {secondary.length > 0 && (
          <span className="os-status-actions">
            {secondary.map((target) => actionButton(target, false))}
          </span>
        )}
      </div>

      {confirming && (
        <div className={`cad-notice ${confirming === "CANCELED" ? "danger" : "info"} os-confirm`}>
          <b>
            {confirming === "COMPLETED" ? `Concluir a ${order.code}?` : `Cancelar a ${order.code}?`}
          </b>{" "}
          {confirming === "COMPLETED"
            ? "Depois de concluída, a OS não pode mais ser editada. A gestão recebe o aviso no sino."
            : "A OS cancelada sai da agenda e não pode ser reaberta."}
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
              {busy ? "Aguarde…" : confirming === "COMPLETED" ? "Sim, concluir" : "Sim, cancelar"}
            </button>
          </div>
        </div>
      )}
      {actionError && (
        <div className="cad-notice danger" role="alert">
          {actionError}
        </div>
      )}
      {order.overdue && (
        <div className="cad-notice warning" role="status">
          <AlertTriangle size={15} aria-hidden /> O horário previsto de término (
          {formatDateTime(order.scheduledEnd)}) já passou e a OS ainda não foi concluída.
        </div>
      )}

      <div className="detail-grid">
        <section className="detail-main">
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
                <small>Agendamento</small>
                <b>{formatSchedule(order.scheduledStart, order.scheduledEnd)}</b>
              </div>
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

          <Panel>
            <div className="detail-panel-title">
              <h2>Serviços e materiais</h2>
              <span className="detail-progress os-money">{formatMoney(order.totalCents)}</span>
            </div>
            {order.items.length === 0 ? (
              <div className="detail-empty">
                <Package size={18} /> Nenhum item registrado nesta OS.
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
                        </td>
                        <td className="num">{item.quantity}</td>
                        <td className="num os-money">{formatMoney(item.unitPriceCents)}</td>
                        <td className="num os-money">{formatMoney(item.totalCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3}>Total da OS</td>
                      <td className="num os-money">
                        <b>{formatMoney(order.totalCents)}</b>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Panel>

          {order.status === "COMPLETED" && (
            <Panel>
              <div className="detail-panel-title">
                <h2>Documento da OS</h2>
              </div>
              <div className="detail-photo-placeholder">
                <div>
                  <FileText size={22} />
                  <b>Concluída em {formatDateTime(order.completedAt)}</b>
                  <small>PDF da OS e envio ao cliente chegam na próxima etapa.</small>
                </div>
                <button className="btn-secondary" disabled title="Disponível na próxima etapa">
                  <Mail size={15} /> Enviar ao cliente · em breve
                </button>
              </div>
            </Panel>
          )}

          <Panel>
            <div className="detail-panel-title">
              <h2>Fotos do atendimento</h2>
            </div>
            <div className="detail-photo-placeholder">
              <div>
                <Camera size={22} />
                <b>Fotos antes e depois</b>
                <small>Envio de fotos chega em uma próxima etapa.</small>
              </div>
              <button className="btn-secondary" disabled title="Disponível em uma próxima etapa">
                Adicionar fotos · em breve
              </button>
            </div>
          </Panel>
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
              <CalendarClock size={15} /> {formatSchedule(order.scheduledStart, order.scheduledEnd)}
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
                return (
                  <div className="timeline-item" key={event.id}>
                    <div className="timeline-marker done">
                      <CheckCircle2 size={12} />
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
    </div>
  );
}
