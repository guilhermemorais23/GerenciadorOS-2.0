"use client";

/**
 * Janelas do Financeiro (Fase H), usadas na tela do Financeiro e no bloco "Pagamento" da OS:
 * - Dar baixa: a forma em botões grandes (um toque), a data já com hoje e uma observação
 *   opcional. No celular são dois toques: a forma e "Confirmar baixa".
 * - Desfazer a baixa: confirmação curta.
 * - Nova cobrança avulsa: cliente, descrição, valor e vencimento.
 * Quem decide se pode é o servidor (finance:write); a tela só esconde os botões.
 */
import { useState } from "react";
import { CustomerPicker } from "@/components/customer-picker";
import { SimpleDialog } from "@/components/simple-dialog";
import { ApiError } from "@/lib/api";
import { formatMoney, moneyInput, parseMoneyToCents } from "@/lib/format";
import {
  addDaysKey,
  financeApi,
  installmentText,
  LIMITS,
  todayKey,
  type Receivable,
} from "@/lib/financeiro";
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/relatorio";

function errorText(err: unknown) {
  return err instanceof ApiError ? err.message : "Não foi possível salvar. Tente de novo.";
}

/** Título curto da cobrança: "OS-00012 · Parcela 2/3 · Mariana". */
function rowTitle(row: Receivable) {
  return `${row.description} · ${row.customer.name}`;
}

export function SettleDialog({
  row,
  onClose,
  onDone,
}: {
  row: Receivable;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const today = todayKey();
  const [method, setMethod] = useState<PaymentMethod | "">(row.paymentMethod ?? "");
  const [paidAt, setPaidAt] = useState(today);
  const [notes, setNotes] = useState(row.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    if (!method) {
      setError("Escolha a forma de pagamento.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await financeApi.settle(row.id, {
        paymentMethod: method,
        paidAt,
        notes: notes.trim() || null,
      });
      onDone(`Baixa dada: ${row.description} (${formatMoney(row.amountCents)}).`);
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  const part = installmentText(row);
  return (
    <SimpleDialog
      id="fin-settle"
      title="Dar baixa"
      description={`${rowTitle(row)}${part ? ` · ${part}` : ""} · ${formatMoney(row.amountCents)}`}
      busy={saving}
      onClose={onClose}
    >
      <fieldset className="fin-methods">
        <legend>Forma de pagamento</legend>
        <div role="radiogroup" aria-label="Forma de pagamento">
          {PAYMENT_METHODS.map((m) => (
            <label key={m} className={method === m ? "selected" : ""}>
              <input
                type="radio"
                name="fin-settle-method"
                value={m}
                checked={method === m}
                onChange={() => {
                  setMethod(m);
                  setError("");
                }}
              />
              {PAYMENT_METHOD_LABELS[m]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="fin-settle-grid">
        <label className="simple-dialog-field">
          Data do pagamento
          <input
            type="date"
            className="form-input"
            max={today}
            value={paidAt}
            onChange={(e) => setPaidAt(e.target.value || today)}
          />
        </label>
        <label className="simple-dialog-field">
          Observação (opcional)
          <input
            className="form-input"
            maxLength={LIMITS.notes}
            value={notes}
            placeholder="Ex.: pago na loja"
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
      </div>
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
          {saving ? "Salvando…" : "Confirmar baixa"}
        </button>
      </div>
    </SimpleDialog>
  );
}

export function UndoSettleDialog({
  row,
  onClose,
  onDone,
}: {
  row: Receivable;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await financeApi.unsettle(row.id);
      onDone(`Baixa desfeita: ${row.description} voltou para em aberto.`);
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <SimpleDialog
      id="fin-undo"
      title="Desfazer a baixa?"
      description={`${rowTitle(row)} · ${formatMoney(row.amountCents)}`}
      busy={saving}
      onClose={onClose}
    >
      <p className="simple-dialog-text">
        A cobrança volta para em aberto. Use só se a baixa foi dada por engano.
      </p>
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
          {saving ? "Salvando…" : "Desfazer baixa"}
        </button>
      </div>
    </SimpleDialog>
  );
}

export function NewReceivableDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const customerId = customer?.id ?? "";
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState(() => addDaysKey(todayKey(), 7));
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  async function save() {
    const found: Record<string, string> = {};
    const cents = parseMoneyToCents(amount);
    if (!customerId) found.customerId = "Escolha o cliente.";
    if (description.trim().length < 2) found.description = "Descreva a cobrança.";
    if (cents === null || cents <= 0) found.amountCents = "Informe o valor.";
    if (!dueDate) found.dueDate = "Escolha o vencimento.";
    setErrors(found);
    if (Object.keys(found).length > 0 || cents === null) return;
    setSaving(true);
    setError("");
    try {
      await financeApi.create({
        customerId,
        description: description.trim(),
        amountCents: cents,
        dueDate,
        notes: notes.trim() || null,
      });
      onDone(`Cobrança avulsa lançada (${formatMoney(cents)}).`);
    } catch (err) {
      const details = err instanceof ApiError ? err.details : null;
      if (Array.isArray(details)) {
        const fields: Record<string, string> = {};
        for (const d of details as { path?: string; message?: string }[]) {
          if (d.path && d.message) fields[d.path] = d.message;
        }
        setErrors(fields);
      }
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <SimpleDialog
      id="fin-new"
      title="Nova cobrança avulsa"
      description="Algo que não veio de OS nem de contrato (venda de peça, visita...)."
      busy={saving}
      onClose={onClose}
    >
      <div className="fin-new-form">
        <CustomerPicker
          id="fin-new-customer"
          label={customer?.name ?? ""}
          hint=""
          value={customerId}
          error={errors.customerId}
          onChange={(next) => setCustomer(next ? { id: next.id, name: next.name } : null)}
        />
        <label className="simple-dialog-field">
          Descrição *
          <input
            className="form-input"
            maxLength={LIMITS.description}
            value={description}
            placeholder="Ex.: Venda de filtro"
            onChange={(e) => setDescription(e.target.value)}
          />
          {errors.description && <small className="cad-field-error">{errors.description}</small>}
        </label>
        <div className="fin-settle-grid">
          <label className="simple-dialog-field">
            Valor *
            <input
              className="form-input"
              inputMode="decimal"
              value={amount}
              placeholder="0,00"
              onChange={(e) => setAmount(moneyInput(e.target.value))}
            />
            {errors.amountCents && <small className="cad-field-error">{errors.amountCents}</small>}
          </label>
          <label className="simple-dialog-field">
            Vencimento *
            <input
              type="date"
              className="form-input"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
            {errors.dueDate && <small className="cad-field-error">{errors.dueDate}</small>}
          </label>
        </div>
        <label className="simple-dialog-field">
          Observação (opcional)
          <input
            className="form-input"
            maxLength={LIMITS.notes}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
      </div>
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
          {saving ? "Salvando…" : "Lançar cobrança"}
        </button>
      </div>
    </SimpleDialog>
  );
}
