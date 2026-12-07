"use client";

/**
 * /orcamentos — lista de orçamentos (Fase F): busca, abas por situação (Rascunho, Aprovado,
 * Recusado) e o link da OS criada na aprovação. Em cartões: no celular cada orçamento é um
 * bloco fácil de tocar.
 */
import Link from "next/link";
import { useState } from "react";
import { FileText, Loader2, Plus, RefreshCw, Search } from "lucide-react";
import { PageHeader, StatusBadge } from "@/components/ui";
import { Pagination } from "@/components/cadastros";
import { useAuth } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import { formatDateTime } from "@/lib/ordens";
import {
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_TONES,
  QUOTE_TABS,
  canWriteQuotes,
  quoteListPath,
  quoteTabCount,
  type QuoteList,
  type QuoteStatus,
} from "@/lib/orcamentos";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

export default function QuotesPage() {
  const { state } = useAuth();
  const session = state.status === "authenticated" ? state.session : null;
  const canCreate = canWriteQuotes(session?.user.role, session?.permissions ?? []);

  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [status, setStatus] = useState<"" | QuoteStatus>("");
  const [page, setPage] = useState(1);

  const list = useApiQuery<QuoteList>(quoteListPath({ page, search, status }));
  // Contadores das abas: sem o filtro de situação (só com a busca).
  const counts = useApiQuery<QuoteList>(quoteListPath({ page: 1, pageSize: 1, search }));
  const rows = list.data?.data ?? [];

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="COMERCIAL"
        title="Orçamentos"
        description="Monte o orçamento, aprove com o cliente e a OS é criada sozinha."
        actions={
          canCreate && (
            <Link className="btn-primary" href="/orcamentos/novo">
              <Plus size={16} /> Novo orçamento
            </Link>
          )
        }
      />
      <section className="panel os-list-panel">
        <div className="os-tabs" role="tablist" aria-label="Filtrar por situação">
          {QUOTE_TABS.map((t) => (
            <button
              key={t.value || "all"}
              role="tab"
              aria-selected={status === t.value}
              className={status === t.value ? "selected" : ""}
              onClick={() => {
                setStatus(t.value);
                setPage(1);
              }}
            >
              {t.label}
              {counts.data && <span>{quoteTabCount(counts.data.counts, t.value)}</span>}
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
              placeholder="Buscar por nº do orçamento ou cliente"
              aria-label="Buscar"
            />
          </label>
        </div>

        {list.error ? (
          <div className="cad-state" role="alert">
            <b>Não foi possível carregar os orçamentos.</b>
            <p>{list.error.message}</p>
            <button type="button" className="btn-secondary" onClick={list.reload}>
              <RefreshCw size={15} /> Tentar de novo
            </button>
          </div>
        ) : !list.data ? (
          <div className="cad-state" role="status">
            <Loader2 size={22} className="spin" />
            <span>Carregando orçamentos…</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="os-empty" role="status">
            <FileText size={26} />
            {search || status ? (
              <>
                <b>Nenhum orçamento encontrado</b>
                <span>Tente outra busca ou outra aba.</span>
              </>
            ) : (
              <>
                <b>Nenhum orçamento ainda</b>
                <span>Crie o primeiro orçamento para enviar ao cliente.</span>
                {canCreate && (
                  <Link className="btn-primary" href="/orcamentos/novo">
                    <Plus size={16} /> Criar orçamento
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
            <ul className="fin-list">
              {rows.map((q) => (
                <li key={q.id} className="fin-row quote-row">
                  <div className="fin-row-main">
                    <Link
                      className="quote-row-link"
                      href={`/orcamentos/${encodeURIComponent(q.id)}`}
                    >
                      <b>{q.code}</b> · {q.customer.name}
                      {q.customer.archived && <span className="os-archived-tag">arquivado</span>}
                    </Link>
                    <span className="fin-row-refs">
                      {q.itemCount} {q.itemCount === 1 ? "item" : "itens"} · criado{" "}
                      {formatDateTime(q.createdAt)}
                      {q.workOrder && (
                        <>
                          {" · "}
                          <Link href={`/os/${encodeURIComponent(q.workOrder.id)}`}>
                            {q.workOrder.code}
                          </Link>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="fin-row-status">
                    <StatusBadge
                      label={QUOTE_STATUS_LABELS[q.status]}
                      tone={QUOTE_STATUS_TONES[q.status]}
                    />
                  </div>
                  <b className="fin-row-value os-money">{formatMoney(q.totalCents)}</b>
                </li>
              ))}
            </ul>
            <Pagination
              shown={rows.length}
              total={list.data.meta.total}
              page={list.data.meta.page}
              totalPages={list.data.meta.totalPages}
              noun="orçamentos"
              onPage={setPage}
            />
          </div>
        )}
      </section>
    </div>
  );
}
