"use client";

/**
 * /equipamentos/[id] — detalhe do equipamento: dados do cadastro, última manutenção,
 * histórico de OS (cada uma abre a OS) e os contratos que cobrem o aparelho.
 * O técnico também abre (só equipamentos das OS dele; a API filtra), sem botão de editar.
 */
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ClipboardList, FileSignature, List, Pencil, Plus } from "lucide-react";
import { PageHeader, Panel, StatusBadge } from "@/components/ui";
import { LoadState } from "@/components/cadastros";
import { useAuth } from "@/lib/auth";
import {
  EQUIPMENT_SITUATION_LABELS,
  EQUIPMENT_SITUATION_TONES,
  brandModel,
  equipmentApi,
  formatLastMaintenance,
  formatPlainDay,
  warrantyState,
  type EquipmentDetail,
} from "@/lib/equipamentos";
import { STATUS_LABELS, STATUS_TONES, dateToLocalDay } from "@/lib/ordens";
import { useApiQuery } from "@/lib/use-api";

export default function EquipmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const query = useApiQuery<EquipmentDetail>(equipmentApi.itemPath(id));
  // Dia de hoje (local) para dizer se a garantia ainda vale. Calculado uma vez.
  const [today] = useState(() => dateToLocalDay(new Date()));
  const item = query.data && query.data.id === id ? query.data : undefined;

  if (!item) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/equipamentos" />
      </div>
    );
  }

  const canWrite = can("equipment:write");
  const warranty = warrantyState(item.warrantyUntil, today);
  const subtitle = [brandModel(item), item.serialNumber ? `Série ${item.serialNumber}` : ""]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={`EQUIPAMENTO · ${item.code}`}
        title={item.name}
        description={subtitle || "Sem marca, modelo ou série informados."}
        actions={
          <>
            <Link className="btn-secondary" href="/equipamentos">
              <List size={16} /> Lista
            </Link>
            {canWrite && (
              <Link
                className="btn-primary"
                href={`/equipamentos/${encodeURIComponent(item.id)}/editar`}
              >
                <Pencil size={16} /> Editar
              </Link>
            )}
          </>
        }
      />

      <div className="detail-status-row">
        <StatusBadge
          label={EQUIPMENT_SITUATION_LABELS[item.status]}
          tone={EQUIPMENT_SITUATION_TONES[item.status]}
        />
        {item.archivedAt && <span className="os-archived-tag">arquivado</span>}
      </div>

      <div className={`detail-grid ${can("contracts:read") ? "" : "eq-single"}`}>
        <section className="detail-main">
          <Panel>
            <div className="detail-panel-title">
              <h2>Dados do equipamento</h2>
            </div>
            <div className="detail-summary-grid">
              <div>
                <small>Cliente</small>
                <b>
                  {can("customers:read") ? (
                    <Link href={`/clientes/${encodeURIComponent(item.customer.id)}`}>
                      {item.customer.name}
                    </Link>
                  ) : (
                    item.customer.name
                  )}
                  {item.customer.archivedAt && <span className="os-archived-tag">arquivado</span>}
                </b>
              </div>
              <div>
                <small>Local</small>
                <b>{item.location || "Não informado"}</b>
              </div>
              <div>
                <small>Marca</small>
                <b>{item.brand || "—"}</b>
              </div>
              <div>
                <small>Modelo</small>
                <b>{item.model || "—"}</b>
              </div>
              <div>
                <small>Número de série</small>
                <b>{item.serialNumber || "—"}</b>
              </div>
              <div>
                <small>Instalação</small>
                <b>{formatPlainDay(item.installedOn)}</b>
              </div>
              <div>
                <small>Garantia até</small>
                <b className={warranty === "expired" ? "stat-red" : undefined}>
                  {formatPlainDay(item.warrantyUntil)}
                  {warranty === "active" && " · em garantia"}
                  {warranty === "expired" && " · vencida"}
                </b>
              </div>
              <div>
                <small>Última manutenção</small>
                <b>{formatLastMaintenance(item.lastMaintenanceAt)}</b>
              </div>
            </div>
            {item.notes && (
              <div className="detail-description">
                <small>OBSERVAÇÕES</small>
                <p>{item.notes}</p>
              </div>
            )}
          </Panel>

          <Panel>
            <div className="detail-panel-title">
              <h2>Histórico de OS</h2>
              <span className="detail-muted">{item.workOrderCount} OS</span>
            </div>
            {item.history.length === 0 ? (
              <div className="detail-empty">
                <ClipboardList size={18} /> Nenhuma OS com este equipamento ainda.
              </div>
            ) : (
              <ul className="eq-history">
                {item.history.map((row) => (
                  <li key={row.id}>
                    <div>
                      <Link href={`/os/${encodeURIComponent(row.id)}`}>
                        <b>{row.code}</b>
                      </Link>{" "}
                      {row.title}
                      {row.contractId && <span className="cad-tag">preventiva</span>}
                      <small>
                        {row.completedAt
                          ? `Concluída em ${formatLastMaintenance(row.completedAt)}`
                          : row.scheduledDate
                            ? `Data ${formatPlainDay(row.scheduledDate)}`
                            : `Aberta em ${formatLastMaintenance(row.createdAt)}`}
                        {row.technicianName ? ` · ${row.technicianName}` : ""}
                      </small>
                    </div>
                    <StatusBadge
                      label={STATUS_LABELS[row.status]}
                      tone={STATUS_TONES[row.status]}
                    />
                  </li>
                ))}
              </ul>
            )}
            {item.historyTruncated && (
              <p className="cad-field-hint">Mostrando só as OS mais recentes.</p>
            )}
          </Panel>
        </section>

        {/* Contratos: só para quem vê contratos (para os outros a lista vem sempre vazia). */}
        {can("contracts:read") && (
          <aside className="detail-side">
            <Panel>
              <div className="detail-panel-title">
                <h2>Contratos</h2>
              </div>
              {item.contracts.length === 0 ? (
                <div className="detail-empty">
                  <FileSignature size={18} /> Nenhum contrato cobre este equipamento.
                </div>
              ) : (
                <ul className="eq-history">
                  {item.contracts.map((contract) => {
                    const expired = !contract.canceled && contract.endDate < today;
                    return (
                      <li key={contract.id}>
                        <div>
                          <Link href={`/contratos/${encodeURIComponent(contract.id)}`}>
                            <b>{contract.code}</b>
                          </Link>{" "}
                          {contract.title}
                          <small>Até {formatPlainDay(contract.endDate)}</small>
                        </div>
                        {contract.canceled ? (
                          <StatusBadge label="Cancelado" tone="gray" />
                        ) : expired ? (
                          <StatusBadge label="Vencido" tone="red" />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
              {can("contracts:write") && !item.archivedAt && (
                <Link
                  className="detail-action full"
                  href={`/contratos/novo?customerId=${encodeURIComponent(item.customer.id)}`}
                >
                  <Plus size={14} /> Novo contrato
                </Link>
              )}
            </Panel>
          </aside>
        )}
      </div>
    </div>
  );
}
