"use client";

/**
 * /financeiro — o que a empresa tem a receber e o que já recebeu, vindo das OS (Fase F).
 * - "A receber": OS aprovadas (ou antigas sem orçamento), não canceladas e ainda não pagas.
 * - "Recebidos": OS marcadas como pagas.
 * - A gestão marca como pago (com a forma de pagamento) ou desfaz. O técnico não vê esta
 *   tela (o menu esconde e o servidor recusa).
 * Em lista de cartões: no celular (390 px) cada OS é um bloco fácil de ler e tocar.
 */
import Link from "next/link";
import { useState } from "react";
import {
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Loader2,
  RefreshCw,
  Search,
  Undo2,
  Wallet,
} from "lucide-react";
import { PageHeader, StatusBadge } from "@/components/ui";
import { Pagination } from "@/components/cadastros";
import { SimpleDialog } from "@/components/simple-dialog";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import {
  FINANCE_TABS,
  financeApi,
  financePath,
  financeSituation,
  receivedShare,
  type FinanceList,
  type FinanceRow,
  type FinanceView,
} from "@/lib/financeiro";
import { formatDateTime } from "@/lib/ordens";
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/relatorio";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

export default function FinancePage() {
  const { can } = useAuth();
  const [view, setView] = useState<FinanceView>("receivable");
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [page, setPage] = useState(1);
  // OS escolhida para marcar como paga (ou desfazer).
  const [paying, setPaying] = useState<FinanceRow | null>(null);
  const [notice, setNotice] = useState("");

  const list = useApiQuery<FinanceList>(financePath({ view, page, search }));
  const data = list.data;
  const rows = data?.data ?? [];
  const totals = data?.totals;
  const canMarkPaid = Boolean(data?.permissions.canMarkPaid);

  const changeView = (next: FinanceView) => {
    setView(next);
    setPage(1);
    setNotice("");
  };

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="FINANCEIRO"
        title="Financeiro"
        description="O que entra das ordens de serviço: a receber e já recebido."
        actions={
          can("quotes:read") && (
            <Link className="btn-secondary" href="/orcamentos">
              Ver orçamentos
            </Link>
          )
        }
      />

      <div className="fin-totals" aria-busy={!totals}>
        <div>
          <span className="fin-total-icon amber">
            <Clock3 size={18} aria-hidden />
          </span>
          <small>A receber</small>
          <b className="os-money">{totals ? formatMoney(totals.receivable.totalCents) : "–"}</b>
          <span>
            {totals
              ? `${totals.receivable.count} OS ${totals.receivable.count === 1 ? "aprovada" : "aprovadas"}`
              : ""}
          </span>
        </div>
        <div>
          <span className="fin-total-icon green">
            <Wallet size={18} aria-hidden />
          </span>
          <small>Recebidos</small>
          <b className="os-money stat-green">
            {totals ? formatMoney(totals.received.totalCents) : "–"}
          </b>
          <span>
            {totals
              ? `${totals.received.count} OS ${totals.received.count === 1 ? "paga" : "pagas"}`
              : ""}
          </span>
        </div>
        <div>
          <span className="fin-total-icon blue">
            <CircleDollarSign size={18} aria-hidden />
          </span>
          <small>Já recebido do total</small>
          <b>{totals ? `${receivedShare(totals)}%` : "–"}</b>
          {totals && (
            <span className="fin-bar" aria-hidden>
              <i style={{ width: `${receivedShare(totals)}%` }} />
            </span>
          )}
        </div>
      </div>

      <section className="panel os-list-panel">
        <div className="os-tabs" role="tablist" aria-label="A receber ou recebidos">
          {FINANCE_TABS.map((t) => (
            <button
              key={t.value}
              role="tab"
              aria-selected={view === t.value}
              className={view === t.value ? "selected" : ""}
              onClick={() => changeView(t.value)}
            >
              {t.label}
              {totals && <span>{totals[t.value].count}</span>}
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
              placeholder="Buscar por cliente, nº da OS ou do orçamento"
              aria-label="Buscar"
            />
          </label>
        </div>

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
            {search ? (
              <>
                <b>Nada encontrado</b>
                <span>Tente outra busca.</span>
              </>
            ) : view === "receivable" ? (
              <>
                <b>Nada a receber</b>
                <span>As OS aprovadas e ainda não pagas aparecem aqui.</span>
              </>
            ) : (
              <>
                <b>Nenhum recebimento ainda</b>
                <span>Quando uma OS for marcada como paga, ela aparece aqui.</span>
              </>
            )}
          </div>
        ) : (
          <div
            className={list.loading ? "cad-loading-overlay" : undefined}
            aria-busy={list.loading}
          >
            <ul className="fin-list">
              {rows.map((row) => {
                const situation = financeSituation(row);
                return (
                  <li key={row.id} className="fin-row">
                    <div className="fin-row-main">
                      <b>{row.customer.name}</b>
                      <span className="fin-row-refs">
                        <Link href={`/os/${encodeURIComponent(row.id)}`}>{row.code}</Link>
                        {row.quote && (
                          <>
                            {" · "}
                            {can("quotes:read") ? (
                              <Link href={`/orcamentos/${encodeURIComponent(row.quote.id)}`}>
                                {row.quote.code}
                              </Link>
                            ) : (
                              row.quote.code
                            )}
                          </>
                        )}
                        {" · "}
                        {row.title}
                      </span>
                    </div>
                    <div className="fin-row-status">
                      <StatusBadge label={situation.label} tone={situation.tone} />
                      <small>
                        {row.paymentStatus === "PAID"
                          ? `${row.paymentMethod ? PAYMENT_METHOD_LABELS[row.paymentMethod] : "Forma não informada"}${
                              row.paidAt ? ` · ${formatDateTime(row.paidAt)}` : ""
                            }`
                          : row.completedAt
                            ? `Concluída ${formatDateTime(row.completedAt)}`
                            : "Serviço ainda não concluído"}
                      </small>
                    </div>
                    <b className="fin-row-value os-money">{formatMoney(row.totalCents)}</b>
                    {canMarkPaid && (
                      <button
                        type="button"
                        className={row.paymentStatus === "PAID" ? "btn-secondary" : "btn-primary"}
                        onClick={() => {
                          setNotice("");
                          setPaying(row);
                        }}
                      >
                        {row.paymentStatus === "PAID" ? (
                          <>
                            <Undo2 size={15} aria-hidden /> Desfazer
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={15} aria-hidden /> Marcar como pago
                          </>
                        )}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pagination
              shown={rows.length}
              total={data.meta.total}
              page={data.meta.page}
              totalPages={data.meta.totalPages}
              noun="ordens"
              onPage={setPage}
            />
          </div>
        )}
      </section>

      {paying && (
        <PaymentDialog
          row={paying}
          onClose={() => setPaying(null)}
          onDone={(message) => {
            setPaying(null);
            setNotice(message);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

/** Confirma o pagamento (com a forma) ou o desfaz. Quem decide se pode é o servidor. */
function PaymentDialog({
  row,
  onClose,
  onDone,
}: {
  row: FinanceRow;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const undo = row.paymentStatus === "PAID";
  const [method, setMethod] = useState<"" | PaymentMethod>(row.paymentMethod ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await financeApi.setPayment(row.id, {
        paid: !undo,
        ...(undo ? {} : { paymentMethod: method || null }),
      });
      onDone(
        undo
          ? `${row.code} voltou para "A receber".`
          : `${row.code} marcada como paga (${formatMoney(row.totalCents)}).`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar. Tente de novo.");
      setSaving(false);
    }
  }

  return (
    <SimpleDialog
      id="fin-pay"
      title={undo ? "Desfazer pagamento?" : "Marcar como pago"}
      description={`${row.code} · ${row.customer.name} · ${formatMoney(row.totalCents)}`}
      busy={saving}
      onClose={onClose}
    >
      {undo ? (
        <p className="simple-dialog-text">
          A OS volta para &quot;A receber&quot;. Use só se o pagamento foi marcado por engano.
        </p>
      ) : (
        <label className="simple-dialog-field">
          Forma de pagamento (opcional)
          <select
            className="form-input"
            value={method}
            onChange={(e) => setMethod(e.target.value as "" | PaymentMethod)}
          >
            <option value="">Não informar</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && (
        <div className="cad-notice danger" role="alert">
          {error}
        </div>
      )}
      <div className="pdf-dialog-actions">
        <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={saving}
          onClick={() => void confirm()}
        >
          {saving ? "Salvando…" : undo ? "Desfazer pagamento" : "Confirmar pagamento"}
        </button>
      </div>
    </SimpleDialog>
  );
}
