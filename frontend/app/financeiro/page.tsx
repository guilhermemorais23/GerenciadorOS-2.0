"use client";

/**
 * /financeiro — cobranças da empresa (Fase H): parcelas das OS, mensalidades dos contratos e
 * cobranças avulsas.
 * - Cartões no topo: a receber no mês, vencido (em destaque), recebido no mês e previsto
 *   para os próximos 30 dias.
 * - Abas A vencer, Vencidas e Pagas, com filtros por período, cliente e origem, e busca.
 * - Cada linha: cliente, origem (link para a OS ou o contrato), parcela n/N, vencimento,
 *   valor e situação, com "Dar baixa" ou "Desfazer". "Nova cobrança avulsa" no topo.
 * - Celular (390 px): cada cobrança é um cartão; "Dar baixa" ocupa a largura toda e a
 *   janela de baixa resolve em dois toques (a forma e "Confirmar baixa").
 * O técnico não vê esta tela (o menu esconde e o servidor recusa).
 */
import Link from "next/link";
import { Suspense, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Undo2,
  Wallet,
} from "lucide-react";
import { PageHeader, StatusBadge } from "@/components/ui";
import { Pagination } from "@/components/cadastros";
import { CustomerPicker } from "@/components/customer-picker";
import { NewReceivableDialog, SettleDialog, UndoSettleDialog } from "@/components/finance-dialogs";
import { useAuth } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import {
  dueText,
  FINANCE_TABS,
  financePath,
  installmentText,
  rowDescription,
  originHref,
  SITUATION_BADGES,
  SOURCE_LABELS,
  tabFromQuery,
  type FinanceCard,
  type FinanceList,
  type FinanceTab,
  type Receivable,
  type ReceivableSource,
} from "@/lib/financeiro";
import { PAYMENT_METHOD_LABELS } from "@/lib/relatorio";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

export default function FinancePage() {
  return (
    // useSearchParams exige Suspense no Next.
    <Suspense>
      <FinanceFromQuery />
    </Suspense>
  );
}

/** ?aba=vencidas (aviso do sino) abre direto na aba; trocar a URL recomeça a tela. */
function FinanceFromQuery() {
  const params = useSearchParams();
  const tab = tabFromQuery(params.get("aba"));
  return <FinanceScreen key={tab} initialTab={tab} />;
}

function FinanceScreen({ initialTab }: { initialTab: FinanceTab }) {
  const { can } = useAuth();
  const [tab, setTab] = useState<FinanceTab>(initialTab);
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [source, setSource] = useState<ReceivableSource | "">("");
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const customerId = customer?.id ?? "";
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [settling, setSettling] = useState<Receivable | null>(null);
  const [undoing, setUndoing] = useState<Receivable | null>(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");

  const list = useApiQuery<FinanceList>(
    financePath({ tab, page, search, from, to, source, customerId }),
  );
  const data = list.data;
  const rows = data?.data ?? [];
  const cards = data?.cards;
  const canWrite = Boolean(data?.permissions.canWrite);
  const filtered = Boolean(search || from || to || source || customerId);
  const activeFilters = [from || to, source, customerId].filter(Boolean).length;

  const resetPage = () => {
    setPage(1);
    setNotice("");
  };
  const done = (message: string) => {
    setSettling(null);
    setUndoing(null);
    setCreating(false);
    setNotice(message);
    list.reload();
  };

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="FINANCEIRO"
        title="Financeiro"
        description="Cobranças das OS, mensalidades dos contratos e lançamentos avulsos."
        actions={
          canWrite && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setNotice("");
                setCreating(true);
              }}
            >
              <Plus size={16} aria-hidden /> Nova cobrança avulsa
            </button>
          )
        }
      />

      <div className="fin-totals fin-cards" aria-busy={!cards}>
        <SummaryCard
          icon={<Clock3 size={18} aria-hidden />}
          tone="amber"
          label="A receber no mês"
          card={cards?.receivableMonth}
        />
        <SummaryCard
          icon={<AlertTriangle size={18} aria-hidden />}
          tone="red"
          label="Vencido"
          card={cards?.overdue}
          highlight={Boolean(cards && cards.overdue.totalCents > 0)}
          onClick={() => {
            setTab("overdue");
            resetPage();
          }}
        />
        <SummaryCard
          icon={<Wallet size={18} aria-hidden />}
          tone="green"
          label="Recebido no mês"
          card={cards?.receivedMonth}
        />
        <SummaryCard
          icon={<CalendarClock size={18} aria-hidden />}
          tone="blue"
          label="Previsto 30 dias"
          card={cards?.forecast}
        />
      </div>

      <section className="panel os-list-panel fin-panel">
        <div className="os-tabs" role="tablist" aria-label="Situação das cobranças">
          {FINANCE_TABS.map((t) => (
            <button
              key={t.value}
              role="tab"
              aria-selected={tab === t.value}
              className={tab === t.value ? "selected" : ""}
              onClick={() => {
                setTab(t.value);
                resetPage();
              }}
            >
              {t.label}
              {t.value === "overdue" && cards && cards.overdue.count > 0 && (
                <span>{cards.overdue.count}</span>
              )}
            </button>
          ))}
        </div>
        <div className="os-toolbar cad-filters fin-toolbar">
          <label className="searchbox os-search">
            <Search size={17} aria-hidden />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                resetPage();
              }}
              placeholder="Buscar cliente, descrição, OS-12 ou CT-3"
              aria-label="Buscar"
            />
          </label>
          <button
            type="button"
            className="btn-secondary fin-filter-toggle"
            aria-expanded={showFilters}
            aria-controls="fin-filters"
            onClick={() => setShowFilters((v) => !v)}
          >
            <Filter size={15} aria-hidden /> Filtros
            {activeFilters > 0 && <span className="fin-filter-count">{activeFilters}</span>}
          </button>
        </div>
        {showFilters && (
          <div id="fin-filters" className="fin-filters">
            <label className="simple-dialog-field">
              {tab === "paid" ? "Pago de" : "Vence de"}
              <input
                type="date"
                className="form-input"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  resetPage();
                }}
              />
            </label>
            <label className="simple-dialog-field">
              até
              <input
                type="date"
                className="form-input"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  resetPage();
                }}
              />
            </label>
            <label className="simple-dialog-field">
              Origem
              <select
                className="form-input"
                value={source}
                onChange={(e) => {
                  setSource(e.target.value as ReceivableSource | "");
                  resetPage();
                }}
              >
                <option value="">Todas</option>
                {(Object.keys(SOURCE_LABELS) as ReceivableSource[]).map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <div className="fin-filter-customer">
              <CustomerPicker
                id="fin-filter-customer"
                label={customer?.name ?? ""}
                fieldLabel="Cliente"
                hint=""
                value={customerId}
                onChange={(next) => {
                  setCustomer(next ? { id: next.id, name: next.name } : null);
                  resetPage();
                }}
              />
            </div>
            {activeFilters > 0 && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setFrom("");
                  setTo("");
                  setSource("");
                  setCustomer(null);
                  resetPage();
                }}
              >
                Limpar filtros
              </button>
            )}
          </div>
        )}

        {notice && (
          <div className="cad-notice info" role="status">
            {notice}
          </div>
        )}

        {list.error ? (
          <div className="cad-state" role="alert">
            <b>Não foi possível carregar o financeiro.</b>
            <p>{list.error.message}</p>
            <button type="button" className="btn-secondary" onClick={list.reload}>
              <RefreshCw size={15} /> Tentar de novo
            </button>
          </div>
        ) : !data ? (
          <div className="cad-state" role="status">
            <Loader2 size={22} className="spin" />
            <span>Carregando…</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="os-empty" role="status">
            <Wallet size={26} />
            {filtered ? (
              <>
                <b>Nada encontrado</b>
                <span>Tente outra busca ou limpe os filtros.</span>
              </>
            ) : tab === "upcoming" ? (
              <>
                <b>Nada a vencer</b>
                <span>
                  As parcelas das OS, as mensalidades e as avulsas em aberto aparecem aqui.
                </span>
              </>
            ) : tab === "overdue" ? (
              <>
                <b>Nenhuma cobrança vencida</b>
                <span>Tudo em dia.</span>
              </>
            ) : (
              <>
                <b>Nenhuma baixa ainda</b>
                <span>Quando uma cobrança receber baixa, ela aparece aqui.</span>
              </>
            )}
          </div>
        ) : (
          <div
            className={list.loading ? "cad-loading-overlay" : undefined}
            aria-busy={list.loading}
          >
            <ul className="fin-list">
              {rows.map((row) => (
                <ReceivableRow
                  key={row.id}
                  row={row}
                  today={data.today}
                  canWrite={canWrite}
                  canSeeContracts={can("contracts:read")}
                  onSettle={() => {
                    setNotice("");
                    setSettling(row);
                  }}
                  onUndo={() => {
                    setNotice("");
                    setUndoing(row);
                  }}
                />
              ))}
            </ul>
            <Pagination
              shown={rows.length}
              total={data.meta.total}
              page={data.meta.page}
              totalPages={data.meta.totalPages}
              noun="cobranças"
              onPage={setPage}
            />
          </div>
        )}
      </section>

      {settling && <SettleDialog row={settling} onClose={() => setSettling(null)} onDone={done} />}
      {undoing && <UndoSettleDialog row={undoing} onClose={() => setUndoing(null)} onDone={done} />}
      {creating && <NewReceivableDialog onClose={() => setCreating(false)} onDone={done} />}
    </div>
  );
}

function SummaryCard({
  icon,
  tone,
  label,
  card,
  highlight = false,
  onClick,
}: {
  icon: ReactNode;
  tone: "amber" | "red" | "green" | "blue";
  label: string;
  card: FinanceCard | undefined;
  highlight?: boolean;
  onClick?: () => void;
}) {
  const note = card ? `${card.count} ${card.count === 1 ? "cobrança" : "cobranças"}` : "";
  const content = (
    <>
      <span className={`fin-total-icon ${tone}`}>{icon}</span>
      <small>{label}</small>
      <b className={`os-money ${tone === "green" ? "stat-green" : ""}`}>
        {card ? formatMoney(card.totalCents) : "–"}
      </b>
      <span>{note}</span>
    </>
  );
  const className = highlight ? "fin-card-alert" : undefined;
  return onClick ? (
    <button type="button" className={`fin-card-button ${className ?? ""}`} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

/** Uma cobrança: cliente, origem, parcela, vencimento, valor, situação e o botão. */
function ReceivableRow({
  row,
  today,
  canWrite,
  canSeeContracts,
  onSettle,
  onUndo,
}: {
  row: Receivable;
  today: string;
  canWrite: boolean;
  canSeeContracts: boolean;
  onSettle: () => void;
  onUndo: () => void;
}) {
  const badge = SITUATION_BADGES[row.situation];
  const href = originHref(row, canSeeContracts);
  const part = installmentText(row);
  const description = rowDescription(row);
  const originLabel = row.origin.code ?? SOURCE_LABELS[row.source];
  return (
    <li className={`fin-row ${row.situation === "OVERDUE" ? "fin-row-overdue" : ""}`}>
      <div className="fin-row-main">
        <b>{row.customer.name}</b>
        <span className="fin-row-refs">
          {href ? <Link href={href}>{originLabel}</Link> : originLabel}
          {part && ` · ${part}`}
          {description && ` · ${description}`}
        </span>
      </div>
      <div className="fin-row-status">
        <StatusBadge label={badge.label} tone={badge.tone} />
        <small>
          {dueText(row, today)}
          {row.status === "PAID" && row.paymentMethod
            ? ` · ${PAYMENT_METHOD_LABELS[row.paymentMethod]}`
            : ""}
        </small>
      </div>
      <b className={`fin-row-value os-money ${row.amountCents < 0 ? "stat-green" : ""}`}>
        {formatMoney(row.amountCents)}
      </b>
      {canWrite &&
        (row.status === "PAID" ? (
          <button type="button" className="btn-secondary" onClick={onUndo}>
            <Undo2 size={15} aria-hidden /> Desfazer
          </button>
        ) : row.status === "OPEN" ? (
          <button type="button" className="btn-primary" onClick={onSettle}>
            <CheckCircle2 size={15} aria-hidden /> Dar baixa
          </button>
        ) : null)}
    </li>
  );
}
