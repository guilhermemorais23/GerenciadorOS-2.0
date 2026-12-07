"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, ClipboardCheck, Save } from "lucide-react";
import { Panel } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { orderFieldErrors, ordersApi, type WorkOrderDetail } from "@/lib/ordens";
import {
  COMPLETION_TEXT_MAX,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  completionPayload,
  completionValuesFrom,
  formatOrderWarranty,
  reportPaths,
  validateCompletion,
  warrantyTermsPreview,
  type CompletionValues,
  type PaymentStatus,
  type ReportSettings,
} from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";

/** Atalhos de garantia (toque único no celular). */
const WARRANTY_SHORTCUTS = [30, 90, 180, 365];

/** Situação do pagamento: "" = não informado. */
const PAYMENT_STATUS_OPTIONS: { value: "" | PaymentStatus; label: string }[] = [
  { value: "", label: "Não informado" },
  { value: "PAID", label: PAYMENT_STATUS_LABELS.PAID },
  { value: "PENDING", label: PAYMENT_STATUS_LABELS.PENDING },
];

/** Texto do pagamento para leitura: "Pix · Pago", "A receber" ou "Não informado". */
function paymentText(order: WorkOrderDetail): string {
  const parts = [
    order.paymentMethod ? PAYMENT_METHOD_LABELS[order.paymentMethod] : "",
    order.paymentStatus ? PAYMENT_STATUS_LABELS[order.paymentStatus] : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Não informado";
}

/**
 * Bloco "Relatório de conclusão" do detalhe da OS (o que vai no PDF entregue ao cliente).
 * Editável direto na tela, sem trocar de página (mais simples para o técnico no celular):
 * - técnico: serviço realizado e observações;
 * - gestão: também forma/situação do pagamento e a garantia ("Este serviço tem garantia?"
 *   Sim/Não; com Sim, os dias e um trecho do texto padrão da empresa).
 * Depois de concluída (ou para quem só consulta), mostra os valores só para leitura.
 */
export function CompletionReport({
  order,
  onSaved,
}: {
  order: WorkOrderDetail;
  /** Salvou (ou a OS mudou no servidor): o detalhe recarrega. */
  onSaved: () => void;
}) {
  if (!order.permissions.canEdit) {
    return (
      <Panel>
        <PanelTitle />
        <dl className="pdf-readonly">
          <div>
            <dt>Serviço realizado</dt>
            <dd>{order.workPerformed || "Não preenchido."}</dd>
          </div>
          <div>
            <dt>Observações</dt>
            <dd>{order.technicianNotes || "Nenhuma."}</dd>
          </div>
          <div className="pdf-readonly-row">
            <div>
              <dt>Pagamento</dt>
              <dd>{paymentText(order)}</dd>
            </div>
            <div>
              <dt>Garantia</dt>
              <dd>{formatOrderWarranty(order)}</dd>
            </div>
          </div>
        </dl>
      </Panel>
    );
  }
  return <CompletionForm order={order} onSaved={onSaved} />;
}

function PanelTitle() {
  return (
    <div className="detail-panel-title">
      <h2>
        <ClipboardCheck size={16} aria-hidden /> Relatório de conclusão
      </h2>
      <span className="detail-muted">Vai no PDF entregue ao cliente</span>
    </div>
  );
}

function CompletionForm({ order, onSaved }: { order: WorkOrderDetail; onSaved: () => void }) {
  const canManage = order.permissions.canEditAll;
  const { can } = useAuth();
  // Texto padrão da garantia: só quem mexe nas configurações (dono e administrador) lê a
  // rota; para o gestor a tela só explica que o texto da empresa entra no PDF.
  const settings = useApiQuery<ReportSettings>(
    canManage && can("settings:manage") ? reportPaths.settings : null,
  );
  const termsPreview = warrantyTermsPreview(settings.data?.warrantyTerms);
  // "initial" = o que está salvo; muda depois de salvar, para o botão voltar a ficar inativo.
  const [initial, setInitial] = useState<CompletionValues>(() => completionValuesFrom(order));
  const [values, setValues] = useState<CompletionValues>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const payload = completionPayload(values, initial, { canManage });
  const dirty = Object.keys(payload).length > 0;

  const set = <K extends keyof CompletionValues>(key: K, value: CompletionValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
    setSavedOk(false);
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    const problems = validateCompletion(values);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    if (!dirty) return;
    setSaving(true);
    setFormError("");
    try {
      const updated = await ordersApi.update(order.id, payload);
      const next = completionValuesFrom(updated);
      setInitial(next);
      setValues(next);
      setSavedOk(true);
      onSaved();
    } catch (err) {
      const fields = orderFieldErrors(err);
      if (Object.keys(fields).length > 0) setErrors(fields);
      setFormError(
        err instanceof ApiError ? err.message : "Não foi possível salvar. Tente de novo.",
      );
      // OS concluída/cancelada por outra pessoa: recarrega para mostrar o estado atual.
      if (err instanceof ApiError && err.status === 409) onSaved();
    } finally {
      setSaving(false);
    }
  }

  const counter = (text: string) => `${text.trim().length}/${COMPLETION_TEXT_MAX}`;

  return (
    <Panel>
      <PanelTitle />
      <form className="pdf-form" onSubmit={(e) => void save(e)} noValidate>
        <label className="pdf-field" htmlFor="os-work-performed">
          <span>Serviço realizado</span>
          <textarea
            id="os-work-performed"
            className="form-input form-textarea"
            placeholder="O que foi feito no atendimento (ex.: limpeza completa, troca do capacitor)…"
            maxLength={COMPLETION_TEXT_MAX * 2}
            value={values.workPerformed}
            aria-invalid={errors.workPerformed ? true : undefined}
            aria-describedby="os-work-performed-help"
            onChange={(e) => set("workPerformed", e.target.value)}
          />
          <small
            id="os-work-performed-help"
            className={errors.workPerformed ? "cad-field-error" : "cad-field-hint"}
          >
            {errors.workPerformed || counter(values.workPerformed)}
          </small>
        </label>
        <label className="pdf-field" htmlFor="os-technician-notes">
          <span>Observações</span>
          <textarea
            id="os-technician-notes"
            className="form-input form-textarea"
            placeholder="Recomendações ao cliente, peças para trocar no futuro…"
            maxLength={COMPLETION_TEXT_MAX * 2}
            value={values.technicianNotes}
            aria-invalid={errors.technicianNotes ? true : undefined}
            aria-describedby="os-technician-notes-help"
            onChange={(e) => set("technicianNotes", e.target.value)}
          />
          <small
            id="os-technician-notes-help"
            className={errors.technicianNotes ? "cad-field-error" : "cad-field-hint"}
          >
            {errors.technicianNotes || counter(values.technicianNotes)}
          </small>
        </label>

        {canManage ? (
          <div className="pdf-form-grid">
            <label className="pdf-field" htmlFor="os-payment-method">
              <span>Forma de pagamento</span>
              <select
                id="os-payment-method"
                className="form-input"
                value={values.paymentMethod}
                onChange={(e) =>
                  set("paymentMethod", e.target.value as CompletionValues["paymentMethod"])
                }
              >
                <option value="">Não informada</option>
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {PAYMENT_METHOD_LABELS[method]}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="pdf-field pdf-choice">
              <legend>Situação do pagamento</legend>
              <div className="pdf-choice-row">
                {PAYMENT_STATUS_OPTIONS.map((option) => (
                  <label
                    key={option.value || "none"}
                    className={values.paymentStatus === option.value ? "selected" : ""}
                  >
                    <input
                      type="radio"
                      name="os-payment-status"
                      value={option.value}
                      checked={values.paymentStatus === option.value}
                      onChange={() => set("paymentStatus", option.value)}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="pdf-field pdf-field-wide pdf-choice">
              <legend>Este serviço tem garantia?</legend>
              <div className="pdf-choice-row">
                {[true, false].map((enabled) => (
                  <label
                    key={String(enabled)}
                    className={values.warrantyEnabled === enabled ? "selected" : ""}
                  >
                    <input
                      type="radio"
                      name="os-warranty-enabled"
                      checked={values.warrantyEnabled === enabled}
                      onChange={() => {
                        set("warrantyEnabled", enabled);
                        // "Não" esconde os dias: o erro deles também some.
                        setErrors((e) => ({ ...e, warrantyDays: "" }));
                      }}
                    />
                    {enabled ? "Sim" : "Não"}
                  </label>
                ))}
              </div>
              {!values.warrantyEnabled && (
                <small className="cad-field-hint">
                  Sem garantia: o bloco de garantia não sai no PDF.
                </small>
              )}
            </fieldset>
            {values.warrantyEnabled && (
              <div className="pdf-field pdf-field-wide">
                <label htmlFor="os-warranty">Prazo da garantia *</label>
                <div className="pdf-warranty">
                  <div className="form-input cad-affix pdf-warranty-input">
                    <input
                      id="os-warranty"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      placeholder="Ex.: 90"
                      value={values.warrantyDays}
                      aria-invalid={errors.warrantyDays ? true : undefined}
                      aria-describedby="os-warranty-help"
                      onChange={(e) => set("warrantyDays", e.target.value.replace(/\D/g, ""))}
                    />
                    <span>dias</span>
                  </div>
                  <div className="pdf-shortcuts" role="group" aria-label="Atalhos de garantia">
                    {WARRANTY_SHORTCUTS.map((days) => (
                      <button
                        key={days}
                        type="button"
                        className={values.warrantyDays === String(days) ? "selected" : ""}
                        aria-pressed={values.warrantyDays === String(days)}
                        onClick={() => set("warrantyDays", String(days))}
                      >
                        {days} dias
                      </button>
                    ))}
                  </div>
                </div>
                <small
                  id="os-warranty-help"
                  className={errors.warrantyDays ? "cad-field-error" : "cad-field-hint"}
                >
                  {errors.warrantyDays || "De 1 a 3650 dias (10 anos)."}
                </small>
                {/* Texto padrão da empresa: trecho, quando a tela consegue ler; senão o aviso. */}
                <p className="pdf-warranty-terms">
                  {termsPreview ? (
                    <>
                      Entra no PDF junto com o prazo: <q>{termsPreview}</q>
                    </>
                  ) : (
                    "O texto padrão da garantia da empresa (Configurações › Relatório PDF) entra no PDF junto com o prazo."
                  )}
                </p>
              </div>
            )}
          </div>
        ) : (
          // Técnico vê, mas não muda pagamento e garantia (o servidor recusaria).
          <p className="pdf-muted-line">
            Pagamento: <b>{paymentText(order)}</b> · Garantia: <b>{formatOrderWarranty(order)}</b>{" "}
            <span>(a gestão preenche)</span>
          </p>
        )}

        {formError && (
          <div className="cad-notice danger" role="alert">
            {formError}
          </div>
        )}
        <div className="pdf-form-actions">
          {savedOk && !dirty && (
            <span className="pdf-saved" role="status">
              <CheckCircle2 size={15} aria-hidden /> Salvo
            </span>
          )}
          <button type="submit" className="btn-primary" disabled={!dirty || saving}>
            <Save size={16} aria-hidden /> {saving ? "Salvando…" : "Salvar relatório"}
          </button>
        </div>
      </form>
    </Panel>
  );
}
