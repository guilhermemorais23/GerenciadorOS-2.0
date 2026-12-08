"use client";

/**
 * /chamados — caixa de entrada dos chamados (Fase G, etapa 5).
 * Abas por situação com contadores (counts da API, com a mesma busca), busca e a lista na
 * ordem da API: em aberto = Urgente primeiro e depois o mais antigo; convertidos/cancelados =
 * mais recentes. Cada linha mostra o que a pessoa precisa para decidir rápido: código, quem
 * pediu e telefone, começo da descrição, urgência, canal, equipamento e há quanto tempo o
 * chamado Novo está parado.
 */
import Link from "next/link";
import { useState } from "react";
import {
  ClipboardList,
  FileText,
  Headset,
  Loader2,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Wrench,
} from "lucide-react";
import { PageHeader } from "@/components/ui";
import { Pagination } from "@/components/cadastros";
import { useAuth } from "@/lib/auth";
import {
  CHANNEL_LABELS,
  TICKET_TABS,
  descriptionPreview,
  equipmentLabel,
  requesterPhone,
  ticketListPath,
  type TicketList,
  type TicketStatus,
} from "@/lib/chamados";
import { formatDateTime } from "@/lib/ordens";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";
import { UrgencyBadge, WaitingBadge, useNow } from "./_components/ticket-bits";

/** Texto da lista vazia em cada aba (sem busca). */
const EMPTY_TEXT: Record<TicketStatus, string> = {
  NEW: "Nenhum chamado novo. Tudo em dia!",
  ANALYZING: "Nenhum chamado em análise.",
  CONVERTED: "Nenhum chamado convertido ainda.",
  CANCELED: "Nenhum chamado cancelado.",
};

export default function TicketsPage() {
  const { can } = useAuth();
  const canCreate = can("tickets:write");
  const now = useNow();

  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [status, setStatus] = useState<TicketStatus>("NEW");
  const [page, setPage] = useState(1);

  const list = useApiQuery<TicketList>(ticketListPath({ page, search, status }));
  const rows = list.data?.data ?? [];
  const counts = list.data?.counts;

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="ATENDIMENTO"
        title="Chamados"
        description="Pedidos que chegaram por telefone, WhatsApp ou balcão. Registre e decida depois."
        actions={
          canCreate && (
            <Link className="btn-primary" href="/chamados/novo">
              <Plus size={16} /> Novo chamado
            </Link>
          )
        }
      />
      <section className="panel os-list-panel">
        <div className="os-tabs" role="tablist" aria-label="Filtrar por situação">
          {TICKET_TABS.map((t) => (
            <button
              key={t.value}
              role="tab"
              aria-selected={status === t.value}
              className={status === t.value ? "selected" : ""}
              onClick={() => {
                setStatus(t.value);
                setPage(1);
              }}
            >
              {t.label}
              {counts && <span>{counts[t.value] ?? 0}</span>}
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
              placeholder="Buscar por código, nome, telefone ou descrição"
              aria-label="Buscar chamados"
            />
          </label>
        </div>

        {list.error ? (
          <div className="cad-state" role="alert">
            <b>Não foi possível carregar os chamados.</b>
            <p>{list.error.message}</p>
            <button type="button" className="btn-secondary" onClick={list.reload}>
              <RefreshCw size={15} /> Tentar de novo
            </button>
          </div>
        ) : !list.data ? (
          <div className="cad-state" role="status">
            <Loader2 size={22} className="spin" />
            <span>Carregando chamados…</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="os-empty" role="status">
            <Headset size={26} />
            {search ? (
              <>
                <b>Nenhum chamado encontrado</b>
                <span>Tente outra busca ou outra aba.</span>
              </>
            ) : (
              <>
                <b>{EMPTY_TEXT[status]}</b>
                {status === "NEW" && canCreate && (
                  <Link className="btn-primary" href="/chamados/novo">
                    <Plus size={16} /> Registrar chamado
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
            <ul className="ticket-list">
              {rows.map((t) => {
                const phone = requesterPhone(t);
                return (
                  <li
                    key={t.id}
                    className={`ticket-row ${t.urgency === "URGENT" && (t.status === "NEW" || t.status === "ANALYZING") ? "urgent" : ""}`}
                  >
                    <Link
                      className="ticket-row-link"
                      href={`/chamados/${encodeURIComponent(t.id)}`}
                    >
                      <span className="ticket-row-top">
                        <b className="ticket-code">{t.code}</b>
                        <b className="ticket-requester">{t.requesterName}</b>
                        {!t.customerId && <span className="os-archived-tag">sem cadastro</span>}
                        {phone && (
                          <span className="ticket-phone">
                            <Phone size={12} aria-hidden /> {phone}
                          </span>
                        )}
                      </span>
                      <span className="ticket-desc">{descriptionPreview(t.description)}</span>
                      <span className="ticket-meta">
                        <UrgencyBadge urgency={t.urgency} />
                        {t.status === "NEW" && <WaitingBadge now={now} createdAt={t.createdAt} />}
                        <span>{CHANNEL_LABELS[t.channel]}</span>
                        {t.equipment && (
                          <span>
                            <Wrench size={12} aria-hidden /> {equipmentLabel(t.equipment)}
                          </span>
                        )}
                        {t.quote && (
                          <span>
                            <FileText size={12} aria-hidden /> {t.quote.code}
                          </span>
                        )}
                        {t.workOrder && (
                          <span>
                            <ClipboardList size={12} aria-hidden /> {t.workOrder.code}
                          </span>
                        )}
                        <span className="ticket-date">{formatDateTime(t.createdAt)}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <Pagination
              shown={rows.length}
              total={list.data.meta.total}
              page={list.data.meta.page}
              totalPages={list.data.meta.totalPages}
              noun="chamados"
              onPage={setPage}
            />
          </div>
        )}
      </section>
    </div>
  );
}
