"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ClipboardList, Download, Loader2, Plus, RefreshCw, Search } from "lucide-react";
import { PageHeader, SecondaryButton, StatusBadge } from "@/components/ui";
import { Pagination } from "@/components/cadastros";
import { useAuth } from "@/lib/auth";
import {
  customersApi,
  techniciansApi,
  type Customer,
  type Paginated,
  type Technician,
} from "@/lib/cadastros";
import { formatMoney } from "@/lib/format";
import {
  LIST_TABS,
  PRIORITIES,
  PRIORITY_LABELS,
  canOpenOrders,
  displayStatus,
  formatDateTime,
  formatDayShort,
  orderListPath,
  priorityClass,
  summaryPath,
  type DashboardSummary,
  type OrderListParams,
  type WorkOrderPriority,
  type WorkOrderSummaryRow,
} from "@/lib/ordens";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

type Tab = NonNullable<OrderListParams["tab"]>;

/** Data mostrada na lista: o dia marcado (sem hora); sem data, o dia/hora de abertura. */
function rowDate(order: WorkOrderSummaryRow) {
  return order.scheduledDay
    ? formatDayShort(order.scheduledDay)
    : `Aberta ${formatDateTime(order.createdAt)}`;
}

/** Nome do cadastro com aviso discreto quando ele foi arquivado depois. */
function NameWithArchived({ name, archived }: { name: string; archived: boolean }) {
  return (
    <>
      {name}
      {archived && <span className="os-archived-tag">arquivado</span>}
    </>
  );
}

/** Lista de Ordens de Serviço: números do período, abas por status, filtros e paginação. */
export default function OrdersPage() {
  const router = useRouter();
  const { can, state } = useAuth();
  const session = state.status === "authenticated" ? state.session : null;
  // Técnico e Financeiro não abrem OS (o servidor também recusa).
  const canCreate = canOpenOrders(session?.user.role, session?.permissions ?? []);
  // O técnico só vê as próprias OS: filtrar por técnico não serve e expõe os colegas.
  const canSeeTeam = can("technicians:read") && session?.user.role !== "TECHNICIAN";

  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [tab, setTab] = useState<Tab>("");
  const [priority, setPriority] = useState<"" | WorkOrderPriority>("");
  const [technicianId, setTechnicianId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);

  const list = useApiQuery<Paginated<WorkOrderSummaryRow>>(
    orderListPath({ page, search, tab, priority, technicianId, customerId, fromDate, toDate }),
  );
  const summary = useApiQuery<DashboardSummary>(summaryPath(30));
  // Opções dos filtros: só cadastros ativos (os arquivados continuam achados pela busca).
  const technicians = useApiQuery<Paginated<Technician>>(
    canSeeTeam ? techniciansApi.listPath({ page: 1, pageSize: 100 }) : null,
  );
  const customers = useApiQuery<Paginated<Customer>>(
    can("customers:read") ? customersApi.listPath({ page: 1, pageSize: 100 }) : null,
  );

  const rows = list.data?.data ?? [];
  const s = summary.data;
  const filtered = Boolean(
    search || tab || priority || technicianId || customerId || fromDate || toDate,
  );

  // Qualquer mudança de filtro volta para a página 1.
  const changeFilter =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };

  const tabCount = (value: Tab) => {
    if (!s) return undefined;
    if (value === "") return s.total;
    if (value === "overdue") return s.overdue;
    return s.byStatus[value] ?? 0;
  };

  /** CSV da página atual (o que está na tela). */
  function exportCsv() {
    const header = ["OS", "Cliente", "Resumo", "Técnico", "Data", "Status", "Prioridade", "Total"];
    const lines = rows.map((o) => [
      o.code,
      o.customer.name,
      o.title,
      o.technician?.name ?? "",
      rowDate(o),
      displayStatus(o).label,
      PRIORITY_LABELS[o.priority],
      formatMoney(o.totalCents),
    ]);
    const csv = [header, ...lines]
      .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";"))
      .join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ordens-de-servico.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="GESTÃO OPERACIONAL"
        title="Ordens de Serviço"
        description="Gerencie, acompanhe e organize os atendimentos da sua equipe."
        actions={
          <>
            <SecondaryButton onClick={exportCsv}>
              <Download size={16} /> Exportar CSV
            </SecondaryButton>
            {canCreate && (
              <Link className="btn-primary" href="/os/nova">
                <Plus size={16} /> Nova OS
              </Link>
            )}
          </>
        }
      />
      <div className="os-stats" aria-busy={!s}>
        <div>
          <small>Total de OS</small>
          <b>{s?.total ?? "–"}</b>
          <span>todas as ordens</span>
        </div>
        <div>
          <small>Em andamento</small>
          <b className="stat-blue">{s?.inProgress ?? "–"}</b>
          <span>atendimentos ativos</span>
        </div>
        <div>
          <small>Aguardando</small>
          <b className="stat-amber">{s ? (s.byStatus.WAITING ?? 0) : "–"}</b>
          <span>peça, cliente ou retorno</span>
        </div>
        <div>
          <small>Concluídas</small>
          <b className="stat-green">{s?.completedInPeriod ?? "–"}</b>
          <span>nos últimos 30 dias</span>
        </div>
        <div>
          <small>Atrasadas</small>
          <b className="stat-red">{s?.overdue ?? "–"}</b>
          <span>data marcada já passou</span>
        </div>
      </div>
      <section className="panel os-list-panel">
        <div className="os-tabs" role="tablist" aria-label="Filtrar por status">
          {LIST_TABS.map((t) => (
            <button
              key={t.value || "all"}
              role="tab"
              aria-selected={tab === t.value}
              className={tab === t.value ? "selected" : ""}
              onClick={() => changeFilter(setTab)(t.value)}
            >
              {t.label}
              {tabCount(t.value) !== undefined && <span>{tabCount(t.value)}</span>}
            </button>
          ))}
        </div>
        <div className="os-toolbar cad-filters">
          <label className="searchbox os-search">
            <Search size={17} aria-hidden />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => changeFilter(setSearchInput)(e.target.value)}
              placeholder="Buscar por nº da OS, cliente, serviço ou técnico"
              aria-label="Buscar"
            />
          </label>
          <label className="cad-select-label">
            Prioridade
            <select
              className="cad-select"
              value={priority}
              onChange={(e) => changeFilter(setPriority)(e.target.value as "" | WorkOrderPriority)}
            >
              <option value="">Todas</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
          {canSeeTeam && (
            <label className="cad-select-label">
              Técnico
              <select
                className="cad-select"
                value={technicianId}
                onChange={(e) => changeFilter(setTechnicianId)(e.target.value)}
              >
                <option value="">Todos</option>
                {technicians.data?.data.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {customers.data && (
            <label className="cad-select-label">
              Cliente
              <select
                className="cad-select os-filter-customer"
                value={customerId}
                onChange={(e) => changeFilter(setCustomerId)(e.target.value)}
              >
                <option value="">Todos</option>
                {customers.data.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="cad-select-label">
            De
            <input
              type="date"
              className="cad-select"
              value={fromDate}
              onChange={(e) => changeFilter(setFromDate)(e.target.value)}
            />
          </label>
          <label className="cad-select-label">
            Até
            <input
              type="date"
              className="cad-select"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => changeFilter(setToDate)(e.target.value)}
            />
          </label>
        </div>
        {list.error ? (
          <div className="cad-state" role="alert">
            <b>Não foi possível carregar as ordens de serviço.</b>
            <p>{list.error.message}</p>
            <button type="button" className="btn-secondary" onClick={list.reload}>
              <RefreshCw size={15} /> Tentar de novo
            </button>
          </div>
        ) : !list.data ? (
          <div className="cad-state" role="status">
            <Loader2 size={22} className="spin" />
            <span>Carregando ordens de serviço…</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="os-empty" role="status">
            <ClipboardList size={26} />
            {filtered ? (
              <>
                <b>Nenhuma OS encontrada</b>
                <span>Tente ajustar a busca ou os filtros.</span>
              </>
            ) : (
              <>
                <b>Nenhuma ordem de serviço ainda</b>
                <span>Abra a primeira OS para começar a acompanhar os atendimentos.</span>
                {canCreate && (
                  <Link className="btn-primary" href="/os/nova">
                    <Plus size={16} /> Abrir primeira OS
                  </Link>
                )}
              </>
            )}
          </div>
        ) : (
          <div
            className={`os-table-scroll ${list.loading ? "cad-loading-overlay" : ""}`}
            aria-busy={list.loading}
          >
            <table className="os-table">
              <thead>
                <tr>
                  <th>ORDEM</th>
                  <th>CLIENTE</th>
                  <th>RESUMO / SERVIÇO</th>
                  <th>TÉCNICO</th>
                  <th>DATA</th>
                  <th>STATUS</th>
                  <th>PRIORIDADE</th>
                  <th className="num">TOTAL</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => {
                  const status = displayStatus(o);
                  return (
                    <tr
                      key={o.id}
                      className="os-click-row"
                      onClick={() => router.push(`/os/${encodeURIComponent(o.id)}`)}
                    >
                      <td className="order-id">
                        {/* Link de verdade: funciona com teclado e "abrir em nova aba". */}
                        <Link
                          href={`/os/${encodeURIComponent(o.id)}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {o.code}
                        </Link>
                        {/* OS criada pela aprovação de um orçamento: mostra de qual. */}
                        {o.quote && <small className="os-row-sub">{o.quote.code}</small>}
                      </td>
                      <td>
                        <strong>
                          <NameWithArchived {...o.customer} />
                        </strong>
                      </td>
                      <td>
                        {o.title}
                        {o.service && <small className="os-row-sub">{o.service.name}</small>}
                      </td>
                      <td className={o.technician ? undefined : "muted"}>
                        {o.technician ? <NameWithArchived {...o.technician} /> : "Sem técnico"}
                      </td>
                      <td>{rowDate(o)}</td>
                      <td>
                        <StatusBadge label={status.label} tone={status.tone} />
                      </td>
                      <td>
                        <span className={priorityClass(o.priority)}>
                          {PRIORITY_LABELS[o.priority]}
                        </span>
                      </td>
                      <td className="num os-money">{formatMoney(o.totalCents)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {list.data && list.data.meta.total > 0 && (
          <div className="os-pagination-wrap">
            <Pagination
              shown={rows.length}
              total={list.data.meta.total}
              page={list.data.meta.page}
              totalPages={list.data.meta.totalPages}
              noun="ordens"
              onPage={setPage}
            />
          </div>
        )}
      </section>
    </div>
  );
}
