"use client";

/**
 * /contratos — contratos de manutenção (Fase G):
 * - topo com o resumo (ativos, vencendo, valor mensal somado);
 * - "Preventivas a gerar": preventivas atrasadas ou dos próximos 7 dias, com "Gerar OS";
 * - lista de contratos com abas por situação, busca e paginação.
 * A mensalidade de cada contrato é lançada sozinha no Financeiro (Fase H).
 */
import Link from "next/link";
import { useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  CircleDollarSign,
  ClipboardPlus,
  FileSignature,
  Loader2,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { PageHeader, StatusBadge } from "@/components/ui";
import { Pagination } from "@/components/cadastros";
import { ToastViewport, useToasts } from "@/components/toast";
import { useAuth } from "@/lib/auth";
import {
  CONTRACT_SITUATION_LABELS,
  CONTRACT_SITUATION_TONES,
  CONTRACT_TABS,
  FREQUENCY_LABELS,
  PREVENTIVES_PATH,
  contractListPath,
  formatPeriodRange,
  preventiveWhen,
  type ContractList,
  type ContractSituation,
  type PreventivesResponse,
} from "@/lib/contratos";
import { formatMoney } from "@/lib/format";
import { formatDayShort } from "@/lib/ordens";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";
import { useGeneratePreventive } from "./_components/use-generate";

export default function ContractsPage() {
  const { can } = useAuth();
  const canWrite = can("contracts:write");
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [situation, setSituation] = useState<"" | ContractSituation>("");
  const [page, setPage] = useState(1);

  const list = useApiQuery<ContractList>(contractListPath({ page, search, situation }));
  const preventives = useApiQuery<PreventivesResponse>(PREVENTIVES_PATH);
  const toasts = useToasts();
  // Depois de gerar: atualiza o topo (a preventiva sai da lista) e a lista (próxima data).
  const { busyId, generate } = useGeneratePreventive(toasts.show, () => {
    preventives.reload();
    list.reload();
  });
  const rows = list.data?.data ?? [];
  const summary = preventives.data?.summary;
  const due = preventives.data?.due ?? [];
  const today = preventives.data?.today;

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="COMERCIAL"
        title="Contratos"
        description="Contratos de manutenção com preventivas programadas."
        actions={
          canWrite && (
            <Link className="btn-primary" href="/contratos/novo">
              <Plus size={16} /> Novo contrato
            </Link>
          )
        }
      />

      <div className="fin-totals" aria-busy={!summary}>
        <div>
          <span className="fin-total-icon green">
            <CheckCircle2 size={18} aria-hidden />
          </span>
          <small>Contratos ativos</small>
          <b>{summary ? summary.active : "–"}</b>
          <span>Em vigência hoje</span>
        </div>
        <div>
          <span className="fin-total-icon amber">
            <AlertTriangle size={18} aria-hidden />
          </span>
          <small>Vencendo</small>
          <b>{summary ? summary.expiring : "–"}</b>
          <span>Terminam em até 30 dias</span>
        </div>
        <div>
          <span className="fin-total-icon blue">
            <CircleDollarSign size={18} aria-hidden />
          </span>
          <small>Valor mensal</small>
          <b className="os-money">{summary ? formatMoney(summary.monthlyCents) : "–"}</b>
          <span>Ainda não lançado no Financeiro</span>
        </div>
      </div>

      <section className="panel ct-due" aria-labelledby="ct-due-title">
        <div className="detail-panel-title">
          <h2 id="ct-due-title">
            <CalendarClock size={16} aria-hidden /> Preventivas a gerar
          </h2>
          {preventives.data && (
            <span className="detail-muted">
              Atrasadas ou nos próximos {preventives.data.windowDays} dias
            </span>
          )}
        </div>
        {preventives.error ? (
          <div className="cad-state" role="alert">
            <b>Não foi possível carregar as preventivas.</b>
            <p>{preventives.error.message}</p>
            <button type="button" className="btn-secondary" onClick={preventives.reload}>
              <RefreshCw size={15} /> Tentar de novo
            </button>
          </div>
        ) : !preventives.data ? (
          <div className="cad-state" role="status">
            <Loader2 size={22} className="spin" />
            <span>Carregando preventivas…</span>
          </div>
        ) : due.length === 0 ? (
          <div className="detail-empty">
            <CheckCircle2 size={18} /> Nenhuma preventiva para gerar agora.
          </div>
        ) : (
          <ul className="fin-list">
            {due.map((contract) => {
              const when =
                contract.nextPreventive && today
                  ? preventiveWhen(contract.nextPreventive, today)
                  : null;
              const busy = busyId === contract.id;
              return (
                <li key={contract.id} className="fin-row ct-due-row">
                  <div className="fin-row-main">
                    <Link
                      className="quote-row-link"
                      href={`/contratos/${encodeURIComponent(contract.id)}`}
                    >
                      <b>{contract.code}</b> · {contract.customer.name}
                    </Link>
                    <span className="fin-row-refs">
                      {contract.title} · {contract.service.name}
                    </span>
                  </div>
                  <div className="fin-row-status">
                    <b>{contract.nextPreventive ? formatDayShort(contract.nextPreventive) : "—"}</b>
                    {when && <StatusBadge label={when.label} tone={when.late ? "red" : "amber"} />}
                  </div>
                  {canWrite && contract.nextPreventive && (
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busyId !== null}
                      aria-busy={busy}
                      onClick={() => void generate(contract.id, contract.nextPreventive!)}
                    >
                      {busy ? (
                        <Loader2 size={16} className="spin" aria-hidden />
                      ) : (
                        <ClipboardPlus size={16} aria-hidden />
                      )}{" "}
                      {busy ? "Gerando…" : "Gerar OS"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="panel os-list-panel">
        <div className="os-tabs" role="tablist" aria-label="Filtrar por situação">
          {CONTRACT_TABS.map((t) => (
            <button
              key={t.value || "all"}
              role="tab"
              aria-selected={situation === t.value}
              className={situation === t.value ? "selected" : ""}
              onClick={() => {
                setSituation(t.value);
                setPage(1);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="os-toolbar cad-filters">
          <label className="searchbox os-search">
            <Search size={17} aria-hidden />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar por código, título ou cliente"
              aria-label="Buscar"
            />
          </label>
        </div>

        {list.error ? (
          <div className="cad-state" role="alert">
            <b>Não foi possível carregar os contratos.</b>
            <p>{list.error.message}</p>
            <button type="button" className="btn-secondary" onClick={list.reload}>
              <RefreshCw size={15} /> Tentar de novo
            </button>
          </div>
        ) : !list.data ? (
          <div className="cad-state" role="status">
            <Loader2 size={22} className="spin" />
            <span>Carregando contratos…</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="os-empty" role="status">
            <FileSignature size={26} />
            {search || situation ? (
              <>
                <b>Nenhum contrato encontrado</b>
                <span>Tente outra busca ou outra aba.</span>
              </>
            ) : (
              <>
                <b>Nenhum contrato ainda</b>
                <span>Cadastre um contrato para programar as preventivas do cliente.</span>
                {canWrite && (
                  <Link className="btn-primary" href="/contratos/novo">
                    <Plus size={16} /> Criar contrato
                  </Link>
                )}
              </>
            )}
          </div>
        ) : (
          <div
            className={list.loading ? "cad-loading-overlay" : undefined}
            aria-busy={list.loading}
          >
            <div className="os-table-scroll">
              <table className="clients-table cad-table ct-table">
                <thead>
                  <tr>
                    <th>CÓDIGO</th>
                    <th>CLIENTE</th>
                    <th>TÍTULO</th>
                    <th>VIGÊNCIA</th>
                    <th>SITUAÇÃO</th>
                    <th className="num">VALOR MENSAL</th>
                    <th>PRÓXIMA PREVENTIVA</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link className="eq-code" href={`/contratos/${encodeURIComponent(c.id)}`}>
                          {c.code}
                        </Link>
                      </td>
                      <td>
                        {c.customer.name}
                        {c.customer.archivedAt && (
                          <span className="os-archived-tag">arquivado</span>
                        )}
                      </td>
                      <td>
                        <Link
                          className="eq-row-name"
                          href={`/contratos/${encodeURIComponent(c.id)}`}
                        >
                          <b>{c.title}</b>
                        </Link>
                        <small>
                          {FREQUENCY_LABELS[c.frequency]} · {c.service.name}
                        </small>
                      </td>
                      <td className="ct-nowrap">{formatPeriodRange(c.startDate, c.endDate)}</td>
                      <td>
                        <StatusBadge
                          label={CONTRACT_SITUATION_LABELS[c.situation]}
                          tone={CONTRACT_SITUATION_TONES[c.situation]}
                        />
                      </td>
                      <td className="num os-money">{formatMoney(c.monthlyCents)}</td>
                      <td className={c.nextPreventive ? "ct-nowrap" : "muted"}>
                        {c.nextPreventive ? formatDayShort(c.nextPreventive) : "—"}
                        {c.preventiveDue && <span className="ct-due-dot">a gerar</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              shown={rows.length}
              total={list.data.meta.total}
              page={list.data.meta.page}
              totalPages={list.data.meta.totalPages}
              noun="contratos"
              onPage={setPage}
            />
          </div>
        )}
      </section>
      <ToastViewport toasts={toasts.toasts} onDismiss={toasts.dismiss} />
    </div>
  );
}
