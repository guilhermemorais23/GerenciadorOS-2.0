"use client";

/**
 * Bloco "Pagamento" do detalhe da OS (Fase H): a condição de pagamento, as parcelas com a
 * situação de cada uma e os botões "Dar baixa" e "Desfazer". "Trocar condição" aparece
 * enquanto nenhuma parcela foi paga. Só para quem vê o Financeiro (o técnico não vê valores
 * a receber); quem decide se pode mexer é o servidor (finance:write).
 */
import { useState } from "react";
import { CheckCircle2, Loader2, Repeat, Undo2, Wallet } from "lucide-react";
import { Panel, StatusBadge } from "@/components/ui";
import { SettleDialog, UndoSettleDialog } from "@/components/finance-dialogs";
import { PaymentTermsPicker } from "@/components/payment-terms";
import { SimpleDialog } from "@/components/simple-dialog";
import { ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import {
  draftFromTerms,
  dueText,
  financeApi,
  installmentText,
  rowDescription,
  SITUATION_BADGES,
  termsFromDraft,
  todayKey,
  type Receivable,
  type WorkOrderBilling,
} from "@/lib/financeiro";
import { PAYMENT_METHOD_LABELS } from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";

export function BillingPanel({
  orderId,
  totalCents,
  onChanged,
}: {
  orderId: string;
  totalCents: number;
  /** Baixa ou troca de condição: o detalhe da OS recarrega (situação do pagamento). */
  onChanged: () => void;
}) {
  const query = useApiQuery<WorkOrderBilling>(financeApi.workOrderPath(orderId));
  const [settling, setSettling] = useState<Receivable | null>(null);
  const [undoing, setUndoing] = useState<Receivable | null>(null);
  const [changing, setChanging] = useState(false);
  const [notice, setNotice] = useState("");
  const billing = query.data;
  const today = todayKey();

  const done = (message: string) => {
    setSettling(null);
    setUndoing(null);
    setChanging(false);
    setNotice(message);
    query.reload();
    onChanged();
  };

  return (
    <Panel>
      <div className="detail-panel-title">
        <h2>Pagamento</h2>
        {/* Sem valor não há o que dividir: a condição só muda depois que entram itens. */}
        {billing?.permissions.canEditTerms && totalCents > 0 && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setNotice("");
              setChanging(true);
            }}
          >
            <Repeat size={15} aria-hidden /> Trocar condição
          </button>
        )}
      </div>
      {query.error ? (
        <div className="cad-notice danger" role="alert">
          {query.error.message}
        </div>
      ) : !billing ? (
        <div className="detail-empty" role="status">
          <Loader2 size={18} className="spin" /> Carregando…
        </div>
      ) : (
        <>
          <div className="billing-terms">
            <span>
              Condição: <b>{billing.termsLabel}</b>
            </span>
          </div>
          {notice && (
            <div className="cad-notice info" role="status">
              {notice}
            </div>
          )}
          {billing.receivables.length === 0 ? (
            <div className="detail-empty">
              <Wallet size={18} /> Sem cobrança: a OS ainda não tem valor ou o orçamento não foi
              aprovado.
            </div>
          ) : (
            <ul className="fin-list">
              {billing.receivables.map((row) => {
                const badge = SITUATION_BADGES[row.situation];
                const part = installmentText(row);
                return (
                  <li
                    key={row.id}
                    className={`fin-row ${row.situation === "OVERDUE" ? "fin-row-overdue" : ""}`}
                  >
                    <div className="fin-row-main">
                      <b>{part || "Parcela única"}</b>
                      {rowDescription(row) && (
                        <span className="fin-row-refs">{rowDescription(row)}</span>
                      )}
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
                    <b className="fin-row-value os-money">{formatMoney(row.amountCents)}</b>
                    {billing.permissions.canWrite &&
                      (row.status === "PAID" ? (
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => {
                            setNotice("");
                            setUndoing(row);
                          }}
                        >
                          <Undo2 size={15} aria-hidden /> Desfazer
                        </button>
                      ) : row.status === "OPEN" ? (
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={() => {
                            setNotice("");
                            setSettling(row);
                          }}
                        >
                          <CheckCircle2 size={15} aria-hidden /> Dar baixa
                        </button>
                      ) : null)}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {settling && <SettleDialog row={settling} onClose={() => setSettling(null)} onDone={done} />}
      {undoing && <UndoSettleDialog row={undoing} onClose={() => setUndoing(null)} onDone={done} />}
      {changing && billing && (
        <ChangeTermsDialog
          orderId={orderId}
          totalCents={totalCents}
          billing={billing}
          onClose={() => setChanging(false)}
          onDone={done}
        />
      )}
    </Panel>
  );
}

/** Trocar a condição (sem parcela paga): as parcelas em aberto são refeitas. */
function ChangeTermsDialog({
  orderId,
  totalCents,
  billing,
  onClose,
  onDone,
}: {
  orderId: string;
  totalCents: number;
  billing: WorkOrderBilling;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [draft, setDraft] = useState(() => draftFromTerms(billing.terms));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const parsed = termsFromDraft(draft, totalCents);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const saved = await financeApi.setTerms(orderId, parsed.terms);
      onDone(`Condição trocada: ${saved.termsLabel}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar. Tente de novo.");
      setSaving(false);
    }
  }

  return (
    <SimpleDialog
      id="os-terms"
      title="Trocar a condição de pagamento"
      description={`Total da OS: ${formatMoney(totalCents)}. As parcelas em aberto são refeitas.`}
      busy={saving}
      onClose={onClose}
    >
      <PaymentTermsPicker
        id="os-terms-picker"
        draft={draft}
        totalCents={totalCents}
        disabled={saving}
        onChange={(next) => {
          setDraft(next);
          setError("");
        }}
      />
      {error && (
        <div className="cad-notice danger" role="alert">
          {error}
        </div>
      )}
      <div className="pdf-dialog-actions">
        <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>
          Cancelar
        </button>
        <button type="button" className="btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? "Salvando…" : "Salvar condição"}
        </button>
      </div>
    </SimpleDialog>
  );
}
