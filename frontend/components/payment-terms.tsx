"use client";

/**
 * Escolha rápida da condição de pagamento (Fase H): Nova OS, aprovação do orçamento, "Virar
 * OS" do chamado e "Trocar condição" na OS. Um toque escolhe a condição; os campos já vêm
 * com o valor mais comum (entrada 50% com o restante na conclusão, 3 parcelas a partir de
 * 30 dias, faturado 30 dias), e atalhos de um toque trocam o número. A prévia mostra as
 * parcelas com o centavo que sobra na 1ª — quem cria de verdade é o servidor.
 */
import {
  CONDITION_OPTIONS,
  LIMITS,
  previewInstallments,
  termsFromDraft,
  type TermsDraft,
} from "@/lib/financeiro";
import { formatMoney, moneyInput, onlyDigits } from "@/lib/format";

const CARD_SHORTCUTS = [1, 2, 3, 6, 10, 12];
const COUNT_SHORTCUTS = [2, 3, 4, 6, 10, 12];
const DAYS_SHORTCUTS = [15, 30, 45, 60];
const PERCENT_SHORTCUTS = [30, 50];

export function PaymentTermsPicker({
  id,
  draft,
  totalCents,
  error,
  disabled = false,
  onChange,
}: {
  /** Id base dos campos (rótulos e erros apontam para ele). */
  id: string;
  draft: TermsDraft;
  /** Total previsto (centavos) para a prévia e a conferência. */
  totalCents: number;
  /** Erro vindo do servidor (campo paymentTerms). */
  error?: string;
  disabled?: boolean;
  onChange: (draft: TermsDraft) => void;
}) {
  const set = <K extends keyof TermsDraft>(key: K, value: TermsDraft[K]) =>
    onChange({ ...draft, [key]: value });
  const parsed = termsFromDraft(draft, totalCents);
  const preview = parsed.ok ? previewInstallments(parsed.terms, totalCents) : [];
  const message = error || (parsed.ok ? "" : parsed.message);

  return (
    <fieldset className="pt-picker" disabled={disabled} aria-describedby={`${id}-help`}>
      <legend>Condição de pagamento</legend>
      <div className="pt-options" role="radiogroup" aria-label="Condição de pagamento">
        {CONDITION_OPTIONS.map((option) => (
          <label key={option.value} className={draft.type === option.value ? "selected" : ""}>
            <input
              type="radio"
              name={`${id}-type`}
              value={option.value}
              checked={draft.type === option.value}
              onChange={() => set("type", option.value)}
            />
            <b>{option.label}</b>
            <small>{option.hint}</small>
          </label>
        ))}
      </div>

      {draft.type === "DOWN_PAYMENT" && (
        <div className="pt-fields">
          <div className="pt-field">
            <span id={`${id}-down-label`}>Entrada</span>
            <div className="pt-inline">
              <div className="pt-segment" role="group" aria-label="Entrada em">
                {(["percent", "value"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={draft.downMode === mode ? "selected" : ""}
                    aria-pressed={draft.downMode === mode}
                    onClick={() =>
                      onChange({
                        ...draft,
                        downMode: mode,
                        downValue: mode === "percent" ? "50" : "",
                      })
                    }
                  >
                    {mode === "percent" ? "%" : "R$"}
                  </button>
                ))}
              </div>
              <input
                className="form-input pt-short"
                inputMode="decimal"
                aria-labelledby={`${id}-down-label`}
                value={draft.downValue}
                placeholder={draft.downMode === "percent" ? "50" : "0,00"}
                onChange={(e) => set("downValue", moneyInput(e.target.value))}
              />
              {draft.downMode === "percent" &&
                PERCENT_SHORTCUTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`pt-chip ${draft.downValue === String(p) ? "selected" : ""}`}
                    onClick={() => set("downValue", String(p))}
                  >
                    {p}%
                  </button>
                ))}
            </div>
            <small>A entrada vence hoje.</small>
          </div>
          <div className="pt-field">
            <span id={`${id}-rest-label`}>Restante</span>
            <div className="pt-inline">
              <div className="pt-segment" role="group" aria-labelledby={`${id}-rest-label`}>
                <button
                  type="button"
                  className={draft.restOnCompletion ? "selected" : ""}
                  aria-pressed={draft.restOnCompletion}
                  onClick={() => set("restOnCompletion", true)}
                >
                  Na conclusão
                </button>
                <button
                  type="button"
                  className={!draft.restOnCompletion ? "selected" : ""}
                  aria-pressed={!draft.restOnCompletion}
                  onClick={() => set("restOnCompletion", false)}
                >
                  Numa data
                </button>
              </div>
              {!draft.restOnCompletion && (
                <input
                  type="date"
                  className="form-input pt-date"
                  aria-label="Data do restante"
                  value={draft.restDate}
                  onChange={(e) => set("restDate", e.target.value)}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {draft.type === "CARD" && (
        <div className="pt-fields">
          <div className="pt-field">
            <label htmlFor={`${id}-card`}>Em quantas vezes no cartão</label>
            <div className="pt-inline">
              <input
                id={`${id}-card`}
                className="form-input pt-short"
                inputMode="numeric"
                value={draft.cardInstallments}
                onChange={(e) => set("cardInstallments", onlyDigits(e.target.value))}
              />
              {CARD_SHORTCUTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`pt-chip ${draft.cardInstallments === String(n) ? "selected" : ""}`}
                  onClick={() => set("cardInstallments", String(n))}
                >
                  {n}x
                </button>
              ))}
            </div>
            <small>Só informativo: a maquininha recebe e a empresa dá 1 baixa.</small>
          </div>
        </div>
      )}

      {draft.type === "INSTALLMENTS" && (
        <div className="pt-fields">
          <div className="pt-field">
            <label htmlFor={`${id}-count`}>Parcelas</label>
            <div className="pt-inline">
              <input
                id={`${id}-count`}
                className="form-input pt-short"
                inputMode="numeric"
                value={draft.count}
                onChange={(e) => set("count", onlyDigits(e.target.value))}
              />
              {COUNT_SHORTCUTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`pt-chip ${draft.count === String(n) ? "selected" : ""}`}
                  onClick={() => set("count", String(n))}
                >
                  {n}x
                </button>
              ))}
            </div>
          </div>
          <div className="pt-field">
            <label htmlFor={`${id}-first`}>1º vencimento (as outras todo mês)</label>
            <input
              id={`${id}-first`}
              type="date"
              className="form-input pt-date"
              value={draft.firstDueDate}
              onChange={(e) => set("firstDueDate", e.target.value)}
            />
          </div>
        </div>
      )}

      {draft.type === "INVOICED" && (
        <div className="pt-fields">
          <div className="pt-field">
            <label htmlFor={`${id}-days`}>Dias após a conclusão</label>
            <div className="pt-inline">
              <input
                id={`${id}-days`}
                className="form-input pt-short"
                inputMode="numeric"
                maxLength={3}
                value={draft.days}
                onChange={(e) => set("days", onlyDigits(e.target.value))}
              />
              {DAYS_SHORTCUTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`pt-chip ${draft.days === String(n) ? "selected" : ""}`}
                  onClick={() => set("days", String(n))}
                >
                  {n} dias
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {preview.length > 0 && (
        <ul className="pt-preview" aria-label="Prévia das parcelas">
          {preview.map((row) => (
            <li key={row.label}>
              <span>{row.label}</span>
              <span>{row.due}</span>
              <b className="os-money">{formatMoney(row.amountCents)}</b>
            </li>
          ))}
        </ul>
      )}
      <small
        id={`${id}-help`}
        className={message ? "cad-field-error" : "cad-field-hint"}
        role={message ? "alert" : undefined}
      >
        {message ||
          (totalCents > 0
            ? `A soma das parcelas é sempre o total (${formatMoney(totalCents)}).`
            : `Sem valor ainda: as parcelas nascem quando a OS tiver itens (até ${LIMITS.maxInstallments}x).`)}
      </small>
    </fieldset>
  );
}
