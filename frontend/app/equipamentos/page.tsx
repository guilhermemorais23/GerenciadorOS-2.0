"use client";

/**
 * /equipamentos — lista dos equipamentos dos clientes (Fase G): busca (código, nome, marca,
 * modelo, série, local e nome do cliente), filtros de cliente e situação, Ativos/Arquivados
 * e paginação. Quem tem equipment:write cadastra, edita e arquiva; o técnico só vê os
 * equipamentos das OS dele (a API já filtra), sem ações de escrita.
 */
import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { PageHeader, Panel, StatusBadge } from "@/components/ui";
import { ListFilters, ListState, Pagination, RowActions } from "@/components/cadastros";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { customersApi, type Customer, type ListStatus } from "@/lib/cadastros";
import {
  EQUIPMENT_SITUATIONS,
  EQUIPMENT_SITUATION_LABELS,
  EQUIPMENT_SITUATION_TONES,
  brandModel,
  equipmentApi,
  formatLastMaintenance,
  type Equipment,
  type EquipmentSituation,
  type Paginated,
} from "@/lib/equipamentos";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

export default function EquipmentPage() {
  const { can } = useAuth();
  const canWrite = can("equipment:write");
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [customerId, setCustomerId] = useState("");
  const [situation, setSituation] = useState<EquipmentSituation | "">("");
  const [status, setStatus] = useState<ListStatus>("active");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  const list = useApiQuery<Paginated<Equipment>>(
    equipmentApi.listPath({ page, search, status, customerId, situation }),
  );
  // Clientes para o filtro (os 100 primeiros; com mais, a busca acha pelo nome do cliente).
  const customers = useApiQuery<Paginated<Customer>>(
    can("customers:read") ? customersApi.listPath({ page: 1, pageSize: 100 }) : null,
  );
  const rows = list.data?.data ?? [];
  const href = (item: Equipment) => `/equipamentos/${encodeURIComponent(item.id)}`;

  // Qualquer mudança de filtro volta para a página 1.
  const changeFilter =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };

  async function toggleArchive(item: Equipment) {
    const archived = item.archivedAt !== null;
    const question = archived
      ? `Desarquivar "${item.code} · ${item.name}"? Ele volta a aparecer para marcar nas OS.`
      : `Arquivar "${item.code} · ${item.name}"? Ele sai da lista na hora de marcar nas OS; o histórico continua.`;
    if (!window.confirm(question)) return;
    setBusyId(item.id);
    setActionError("");
    try {
      await (archived ? equipmentApi.unarchive(item.id) : equipmentApi.archive(item.id));
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else list.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CADASTROS"
        title="Equipamentos"
        description="Aparelhos instalados nos clientes, com histórico de manutenção."
        actions={
          canWrite && (
            <Link className="btn-primary" href="/equipamentos/novo">
              <Plus size={16} /> Novo equipamento
            </Link>
          )
        }
      />
      <Panel>
        <ListFilters
          search={searchInput}
          onSearch={changeFilter(setSearchInput)}
          placeholder="Buscar por código, nome, marca, série ou cliente"
          status={status}
          onStatus={changeFilter(setStatus)}
        >
          {customers.data && (
            <label className="cad-select-label">
              Cliente
              <select
                className="cad-select eq-filter-customer"
                value={customerId}
                onChange={(e) => changeFilter(setCustomerId)(e.target.value)}
              >
                <option value="">Todos</option>
                {customers.data.data.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="cad-select-label">
            Situação
            <select
              className="cad-select"
              value={situation}
              onChange={(e) =>
                changeFilter(setSituation)(e.target.value as EquipmentSituation | "")
              }
            >
              <option value="">Todas</option>
              {EQUIPMENT_SITUATIONS.map((s) => (
                <option key={s} value={s}>
                  {EQUIPMENT_SITUATION_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        </ListFilters>
        {actionError && (
          <div className="cad-notice danger" role="alert">
            {actionError}
          </div>
        )}
        <ListState
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          total={list.data?.meta.total}
          filtered={Boolean(search || customerId || situation)}
          status={status}
          noun="equipamentos"
          firstTime={
            <>
              <b>Nenhum equipamento cadastrado.</b>
              <p>
                {canWrite
                  ? "Cadastre os aparelhos dos clientes para ligar às OS e ver o histórico de cada um."
                  : "Os equipamentos das suas OS aparecem aqui."}
              </p>
              {canWrite && (
                <Link className="btn-primary" href="/equipamentos/novo">
                  <Plus size={16} /> Cadastrar primeiro equipamento
                </Link>
              )}
            </>
          }
        >
          <div className="os-table-scroll">
            <table className="clients-table cad-table eq-table">
              <thead>
                <tr>
                  <th>CÓDIGO</th>
                  <th>EQUIPAMENTO</th>
                  <th>CLIENTE</th>
                  <th>LOCAL</th>
                  <th>SITUAÇÃO</th>
                  <th>ÚLTIMA MANUTENÇÃO</th>
                  <th className="num">OS</th>
                  {canWrite && <th className="num">AÇÕES</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => {
                  const details = [
                    brandModel(item),
                    item.serialNumber ? `Série ${item.serialNumber}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <tr key={item.id}>
                      <td data-label="Código">
                        <Link className="eq-code" href={href(item)}>
                          {item.code}
                        </Link>
                      </td>
                      <td data-label="Equipamento">
                        <Link className="eq-row-name" href={href(item)}>
                          <b>{item.name}</b>
                        </Link>
                        <small>{details || "sem marca/modelo"}</small>
                      </td>
                      <td data-label="Cliente">
                        {item.customer.name}
                        {item.customer.archivedAt && (
                          <span className="os-archived-tag">arquivado</span>
                        )}
                      </td>
                      <td data-label="Local" className={item.location ? undefined : "muted"}>
                        {item.location || "—"}
                      </td>
                      <td data-label="Situação">
                        <StatusBadge
                          label={EQUIPMENT_SITUATION_LABELS[item.status]}
                          tone={EQUIPMENT_SITUATION_TONES[item.status]}
                        />
                      </td>
                      <td
                        data-label="Última manutenção"
                        className={item.lastMaintenanceAt ? undefined : "muted"}
                      >
                        {formatLastMaintenance(item.lastMaintenanceAt)}
                      </td>
                      <td data-label="OS" className="num">
                        {item.workOrderCount}
                      </td>
                      {canWrite && (
                        <td>
                          <RowActions
                            editHref={`${href(item)}/editar`}
                            archived={item.archivedAt !== null}
                            busy={busyId === item.id}
                            onToggleArchive={() => void toggleArchive(item)}
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {list.data && (
            <Pagination
              shown={rows.length}
              total={list.data.meta.total}
              page={list.data.meta.page}
              totalPages={list.data.meta.totalPages}
              noun="equipamentos"
              onPage={setPage}
            />
          )}
        </ListState>
      </Panel>
    </div>
  );
}
