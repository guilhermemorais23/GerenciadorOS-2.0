"use client";

/**
 * /contratos/[id] — detalhe do contrato: situação, vigência, valor mensal e total,
 * periodicidade, serviço, equipamentos cobertos, próxima preventiva com "Gerar OS",
 * calendário das preventivas (marcando as já geradas, com link para a OS) e as OS geradas.
 * Ações: Editar e "Cancelar contrato" (pede o motivo), conforme as permissões do servidor.
 */
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import {
  CalendarCheck2,
  CalendarClock,
  CircleDollarSign,
  ClipboardList,
  ClipboardPlus,
  List,
  Loader2,
  Pencil,
  XCircle,
} from "lucide-react";
import { PageHeader, Panel, StatusBadge } from "@/components/ui";
import { LoadState } from "@/components/cadastros";
import { EquipmentPanel } from "@/components/equipamentos";
import { SimpleDialog } from "@/components/simple-dialog";
import { ToastViewport, useToasts } from "@/components/toast";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  CONTRACT_LIMITS,
  CONTRACT_SITUATION_LABELS,
  CONTRACT_SITUATION_TONES,
  FREQUENCY_LABELS,
  contractPath,
  contractsApi,
  formatMonths,
  formatPeriodRange,
  preventiveWhen,
  scheduleRows,
  validateCancelReason,
  type ContractDetail,
  type ScheduleState,
} from "@/lib/contratos";
import { SITUATION_BADGES, formatCompetence } from "@/lib/financeiro";
import { formatMoney } from "@/lib/format";
import { STATUS_LABELS, STATUS_TONES, dateToLocalDay, formatDayShort } from "@/lib/ordens";
import { useApiQuery } from "@/lib/use-api";
import { useGeneratePreventive } from "../_components/use-generate";

/** Texto curto de cada dia do calendário. */
const SCHEDULE_LABELS: Record<ScheduleState, string> = {
  generated: "OS gerada",
  next: "Próxima",
  skipped: "Não gerada",
  future: "Programada",
};

export default function ContractDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const query = useApiQuery<ContractDetail>(contractPath(id));
  const [cancelOpen, setCancelOpen] = useState(false);
  // Dia de hoje (local) para "atrasada há N dias" / "em N dias". Calculado uma vez.
  const [today] = useState(() => dateToLocalDay(new Date()));
  const toasts = useToasts();
  const { busyId, generate } = useGeneratePreventive(toasts.show, query.reload);
  const contract = query.data && query.data.id === id ? query.data : undefined;

  if (!contract) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/contratos" />
      </div>
    );
  }

  const next = contract.nextPreventive;
  const when = next ? preventiveWhen(next, today) : null;
  const rows = scheduleRows(contract.schedule, contract.workOrders, next);
  const busy = busyId === contract.id;

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={`CONTRATO · ${contract.code}`}
        title={contract.title}
        description={contract.customer.name}
        actions={
          <>
            <Link className="btn-secondary" href="/contratos">
              <List size={16} /> Lista
            </Link>
            {contract.permissions.canCancel && (
              <button type="button" className="btn-secondary" onClick={() => setCancelOpen(true)}>
                <XCircle size={16} /> Cancelar contrato
              </button>
            )}
            {contract.permissions.canEdit && (
              <Link
                className="btn-primary"
                href={`/contratos/${encodeURIComponent(contract.id)}/editar`}
              >
                <Pencil size={16} /> Editar
              </Link>
            )}
          </>
        }
      />

      <div className="detail-status-row">
        <StatusBadge
          label={CONTRACT_SITUATION_LABELS[contract.situation]}
          tone={CONTRACT_SITUATION_TONES[contract.situation]}
        />
        <span className="detail-muted">
          Vigência {formatPeriodRange(contract.startDate, contract.endDate)}
        </span>
      </div>
      {contract.canceledAt && (
        <div className="cad-notice warning" role="status">
          Contrato cancelado
          {contract.cancelReason ? ` · Motivo: ${contract.cancelReason}` : ""}. As OS já geradas
          continuam valendo.
        </div>
      )}

      <div className="detail-grid">
        <section className="detail-main">
          <Panel>
            <div className="detail-panel-title">
              <h2>Resumo do contrato</h2>
            </div>
            <div className="detail-summary-grid">
              <div>
                <small>Cliente</small>
                <b>
                  {can("customers:read") ? (
                    <Link href={`/clientes/${encodeURIComponent(contract.customer.id)}`}>
                      {contract.customer.name}
                    </Link>
                  ) : (
                    contract.customer.name
                  )}
                  {contract.customer.archived && <span className="os-archived-tag">arquivado</span>}
                </b>
              </div>
              <div>
                <small>Vigência</small>
                <b>
                  {formatPeriodRange(contract.startDate, contract.endDate)} ·{" "}
                  {formatMonths(contract.months)}
                </b>
              </div>
              <div>
                <small>Valor mensal</small>
                <b className="os-money">{formatMoney(contract.monthlyCents)}</b>
              </div>
              <div>
                <small>Total do contrato</small>
                <b className="os-money">{formatMoney(contract.totalCents)}</b>
              </div>
              <div>
                <small>Periodicidade das preventivas</small>
                <b>{FREQUENCY_LABELS[contract.frequency]}</b>
              </div>
              <div>
                <small>Serviço da preventiva</small>
                <b>
                  {contract.service.name}
                  {contract.service.archivedAt && (
                    <span className="os-archived-tag">arquivado</span>
                  )}
                </b>
              </div>
            </div>
            <p className="cad-field-hint ct-finance-hint">
              {contract.generateMonthly
                ? `A mensalidade vence todo dia ${contract.billingDay} e é lançada sozinha no Financeiro.`
                : "A mensalidade automática está desligada neste contrato. Para ligar, edite o contrato: ela começa no mês em que você ligar."}
            </p>
            {contract.notes && (
              <div className="detail-description">
                <small>OBSERVAÇÕES</small>
                <p>{contract.notes}</p>
              </div>
            )}
          </Panel>

          <Panel>
            <div className="detail-panel-title">
              <h2>
                <CalendarClock size={16} aria-hidden /> Próxima preventiva
              </h2>
            </div>
            {next && when ? (
              <div className="ct-next">
                <div>
                  <b>{formatDayShort(next)}</b>
                  <StatusBadge
                    label={when.label}
                    tone={when.late ? "red" : contract.preventiveDue ? "amber" : "blue"}
                  />
                  {!contract.preventiveDue && <small>O botão libera 7 dias antes da data.</small>}
                </div>
                {contract.permissions.canGenerate && (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busyId !== null || !contract.preventiveDue}
                    aria-busy={busy}
                    onClick={() => void generate(contract.id, next)}
                  >
                    {busy ? (
                      <Loader2 size={16} className="spin" aria-hidden />
                    ) : (
                      <ClipboardPlus size={16} aria-hidden />
                    )}{" "}
                    {busy ? "Gerando…" : "Gerar OS"}
                  </button>
                )}
              </div>
            ) : (
              <div className="detail-empty">
                <CalendarCheck2 size={18} />
                {contract.canceledAt
                  ? "Contrato cancelado: não há próximas preventivas."
                  : "Não há mais preventivas nesta vigência."}
              </div>
            )}
          </Panel>

          <EquipmentPanel items={contract.equipment} title="Equipamentos cobertos" />

          <Panel>
            <div className="detail-panel-title">
              <h2>Calendário das preventivas</h2>
              <span className="detail-muted">
                {contract.workOrders.length} de {contract.schedule.length} geradas
              </span>
            </div>
            {rows.length === 0 ? (
              <div className="detail-empty">Nenhuma preventiva dentro da vigência.</div>
            ) : (
              <ol className="ct-schedule">
                {rows.map((row) => (
                  <li key={row.day} className={`ct-schedule-${row.state}`}>
                    <span className="ct-schedule-day">{formatDayShort(row.day)}</span>
                    <span className="ct-schedule-state">{SCHEDULE_LABELS[row.state]}</span>
                    {row.workOrder && (
                      <Link href={`/os/${encodeURIComponent(row.workOrder.id)}`}>
                        {row.workOrder.code}
                      </Link>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </section>

        <aside className="detail-side">
          {/* Mensalidades: null = a pessoa não vê o Financeiro (o bloco some). */}
          {contract.fees && (
            <Panel>
              <div className="detail-panel-title">
                <h2>
                  <CircleDollarSign size={16} aria-hidden /> Mensalidades
                </h2>
                <Link className="detail-muted" href="/financeiro">
                  Abrir o Financeiro
                </Link>
              </div>
              {contract.fees.length === 0 ? (
                <div className="detail-empty">Nenhuma mensalidade lançada ainda.</div>
              ) : (
                <ul className="fee-list">
                  {contract.fees.map((fee) => (
                    <li key={fee.id}>
                      <div>
                        <b>{fee.competence ? formatCompetence(fee.competence) : "Mensalidade"}</b>
                        <small>
                          {fee.paidAt
                            ? `Paga em ${formatDayShort(fee.paidAt)}`
                            : fee.dueDate
                              ? `Vence em ${formatDayShort(fee.dueDate)}`
                              : ""}
                        </small>
                      </div>
                      <b className="os-money">{formatMoney(fee.amountCents)}</b>
                      <StatusBadge
                        label={SITUATION_BADGES[fee.situation].label}
                        tone={SITUATION_BADGES[fee.situation].tone}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
          <Panel>
            <div className="detail-panel-title">
              <h2>OS geradas</h2>
            </div>
            {contract.workOrders.length === 0 ? (
              <div className="detail-empty">
                <ClipboardList size={18} /> Nenhuma OS gerada ainda.
              </div>
            ) : (
              <ul className="eq-history">
                {contract.workOrders.map((wo) => (
                  <li key={wo.id}>
                    <div>
                      <Link href={`/os/${encodeURIComponent(wo.id)}`}>
                        <b>{wo.code}</b>
                      </Link>{" "}
                      {wo.title}
                      <small>
                        {wo.period ? `Preventiva de ${formatDayShort(wo.period)}` : "Preventiva"}
                      </small>
                    </div>
                    <StatusBadge label={STATUS_LABELS[wo.status]} tone={STATUS_TONES[wo.status]} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </aside>
      </div>

      {cancelOpen && (
        <CancelDialog
          contract={contract}
          onClose={() => setCancelOpen(false)}
          onDone={() => {
            setCancelOpen(false);
            toasts.show("success", `${contract.code} cancelado.`);
            query.reload();
          }}
        />
      )}
      <ToastViewport toasts={toasts.toasts} onDismiss={toasts.dismiss} />
    </div>
  );
}

/** Cancelar com motivo obrigatório (3 a 500 letras). Não tem volta. */
function CancelDialog({
  contract,
  onClose,
  onDone,
}: {
  contract: ContractDetail;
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
      await contractsApi.cancel(contract.id, reason);
      onDone();
    } catch (err) {
      setSaving(false);
      setError(err instanceof ApiError ? err.message : "Não foi possível cancelar. Tente de novo.");
    }
  }

  return (
    <SimpleDialog
      id="contract-cancel"
      title={`Cancelar ${contract.code}?`}
      description="O contrato para de gerar preventivas e mensalidades. As OS já geradas e as mensalidades vencidas continuam; as que ainda vão vencer são canceladas. Não tem volta."
      busy={saving}
      onClose={onClose}
    >
      <label className="simple-dialog-field">
        Motivo *
        <textarea
          className="form-input form-textarea"
          placeholder="Ex.: cliente encerrou o contrato, mudou de endereço…"
          maxLength={CONTRACT_LIMITS.cancelReason}
          value={reason}
          disabled={saving}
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
          className="btn-danger"
          disabled={saving}
          onClick={() => void cancel()}
        >
          {saving ? "Cancelando…" : "Cancelar contrato"}
        </button>
      </div>
    </SimpleDialog>
  );
}
