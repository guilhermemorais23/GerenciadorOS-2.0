"use client";

/**
 * Formulário do contrato, usado em /contratos/novo (sem id) e /contratos/[id]/editar.
 * - Cliente rápido (CustomerPicker); ?customerId= na URL já traz o cliente.
 * - Equipamentos cobertos: o mesmo seletor da OS e do orçamento (trocar de cliente limpa).
 * - Vigência com início e fim (até 10 anos), valor mensal em R$, periodicidade e o serviço
 *   padrão das preventivas (só serviços ativos; na edição, o arquivado já usado aparece).
 * - Prévia do total (meses x valor mensal) — o servidor recalcula.
 * - Mensalidade (Fase H): dia do vencimento e "lançar no Financeiro sozinho" (padrão: sim).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Lock, Save } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { Field, FormError, LoadState, fieldAria } from "@/components/cadastros";
import { CustomerPicker } from "@/components/customer-picker";
import { EquipmentPicker } from "@/components/equipamentos";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  customersApi,
  fieldErrorsFromApi,
  servicesApi,
  type Customer,
  type FieldErrors,
  type Paginated,
  type Service,
} from "@/lib/cadastros";
import {
  CONTRACT_FREQUENCIES,
  CONTRACT_LIMITS,
  CONTRACT_TITLE_SUGGESTIONS,
  FREQUENCY_LABELS,
  contractFormValues,
  contractMonths,
  contractPath,
  contractsApi,
  formatMonths,
  periodErrors,
  validateContract,
  type ContractDetail,
  type ContractFormValues,
  type ContractFrequency,
} from "@/lib/contratos";
import {
  equipmentIdsError,
  equipmentIdsPayload,
  selectionAfterCustomerChange,
} from "@/lib/equipamentos";
import { formatMoney, moneyInput, onlyDigits, parseMoneyToCents } from "@/lib/format";
import { useApiQuery } from "@/lib/use-api";

const LIST_HREF = "/contratos";
/** Campos com lugar para mostrar o erro embaixo (nomes da API). */
const SHOWN_FIELDS = [
  "customerId",
  "title",
  "startDate",
  "endDate",
  "monthlyCents",
  "frequency",
  "serviceId",
  "notes",
  "equipmentIds",
  "billingDay",
];

export function ContractFormPage({ id, customerId }: { id?: string; customerId?: string }) {
  const { can } = useAuth();
  const canWrite = can("contracts:write");
  const editing = Boolean(id);
  const query = useApiQuery<ContractDetail>(id && canWrite ? contractPath(id) : null);
  const presetId = !editing && canWrite ? (customerId ?? "") : "";
  const preset = useApiQuery<Customer>(presetId ? customersApi.itemPath(presetId) : null);
  const presetReady = !presetId || preset.data !== undefined || preset.error !== undefined;
  const contract = query.data && query.data.id === id ? query.data : undefined;

  let body;
  if (!canWrite) {
    body = (
      <div className="access-denied">
        <Lock size={26} />
        <h1>Somente consulta</h1>
        <p>Seu perfil pode ver os contratos, mas não cadastrar nem alterar.</p>
        <Link className="btn-secondary" href={LIST_HREF}>
          Voltar para a lista
        </Link>
      </div>
    );
  } else if (editing && !contract) {
    body = <LoadState error={query.error} onRetry={query.reload} listHref={LIST_HREF} />;
  } else if (contract && !contract.permissions.canEdit) {
    body = (
      <section className="panel cad-state" role="alert">
        <b>Este contrato não pode mais ser alterado (cancelado).</b>
        <Link className="btn-secondary" href={`${LIST_HREF}/${encodeURIComponent(contract.id)}`}>
          Voltar para o contrato
        </Link>
      </section>
    );
  } else if (!presetReady) {
    body = <LoadState error={undefined} onRetry={preset.reload} listHref={LIST_HREF} />;
  } else {
    const presetCustomer =
      preset.data && preset.data.id === presetId && !preset.data.archivedAt ? preset.data : null;
    body = (
      <ContractForm
        key={contract?.id ?? `novo-${presetCustomer?.id ?? ""}`}
        initial={contract}
        presetCustomer={presetCustomer}
      />
    );
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={contract ? `EDITAR · ${contract.code}` : "NOVO CONTRATO"}
        title={editing ? "Editar contrato" : "Novo contrato"}
        description="Vigência, valor mensal e a periodicidade das preventivas."
      />
      {body}
    </div>
  );
}

function ContractForm({
  initial,
  presetCustomer,
}: {
  initial?: ContractDetail;
  presetCustomer: Customer | null;
}) {
  const router = useRouter();
  const [values, setValues] = useState<ContractFormValues>(() => {
    const base = contractFormValues(initial);
    return presetCustomer && !initial ? { ...base, customerId: presetCustomer.id } : base;
  });
  const [customerLabel, setCustomerLabel] = useState(
    initial?.customer.name ?? presetCustomer?.name ?? "",
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  // Serviços ativos para o "serviço padrão" das preventivas.
  const services = useApiQuery<Paginated<Service>>(
    servicesApi.listPath({ page: 1, pageSize: 100 }),
  );
  const activeServices = services.data?.data ?? [];
  const savedService =
    initial && !activeServices.some((s) => s.id === initial.service.id) ? initial.service : null;

  /** Muda um campo e apaga o erro dele (`errorKey` = nome na API, quando diferente). */
  function update<K extends keyof ContractFormValues>(
    field: K,
    value: ContractFormValues[K],
    errorKey: string = field,
  ) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[errorKey]) return current;
      const next = { ...current };
      delete next[errorKey];
      return next;
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    const result = validateContract(values);
    if (!result.ok) {
      setErrors(result.errors);
      setFormError("Confira os campos destacados.");
      return;
    }
    setErrors({});
    setSaving(true);
    // Equipamentos: na edição, a lista inteira só vai se mudou (ou se o cliente mudou).
    const { equipmentIds, ...rest } = result.input;
    const equipment = equipmentIdsPayload({
      editing: Boolean(initial),
      saved: initial?.equipment.map((e) => e.id) ?? [],
      current: equipmentIds ?? [],
      customerChanged: Boolean(initial && initial.customer.id !== values.customerId),
    });
    const body = { ...rest, ...(equipment ? { equipmentIds: equipment } : {}) };
    try {
      const saved = initial
        ? await contractsApi.update(initial.id, body)
        : await contractsApi.create(body);
      router.push(`${LIST_HREF}/${encodeURIComponent(saved.id)}`);
    } catch (err) {
      setSaving(false);
      // 409: trocar o cliente com preventiva já gerada (CONTRACT_IN_USE) ou cancelado.
      if (err instanceof ApiError && err.code === "CONTRACT_IN_USE") {
        setErrors({ customerId: err.message });
        setFormError("Confira os campos destacados.");
        return;
      }
      const fromServer = fieldErrorsFromApi(err);
      setErrors(fromServer);
      const keys = Object.keys(fromServer);
      if (keys.length === 0 || keys.some((key) => !SHOWN_FIELDS.includes(key))) {
        setFormError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
      } else {
        setFormError("Confira os campos destacados.");
      }
    }
  }

  // Prévia do total: só quando as datas e o valor estão certos.
  const cents = values.monthly.trim() ? parseMoneyToCents(values.monthly) : null;
  const periodOk =
    values.startDate !== "" &&
    values.endDate !== "" &&
    Object.keys(periodErrors(values.startDate, values.endDate)).length === 0;
  const months = periodOk ? contractMonths(values.startDate, values.endDate) : 0;
  const backHref = initial ? `${LIST_HREF}/${encodeURIComponent(initial.id)}` : LIST_HREF;

  return (
    <form className="panel new-client-panel cad-form" onSubmit={handleSubmit} noValidate>
      <div className="client-form-grid">
        <div className="eq-form-wide">
          <CustomerPicker
            id="contract-customer"
            value={values.customerId}
            label={customerLabel}
            archived={initial?.customer.id === values.customerId && initial.customer.archived}
            error={errors.customerId}
            onChange={(customer) => {
              const nextId = customer?.id ?? "";
              // Equipamento é do cliente: trocar de cliente desmarca todos.
              update(
                "equipmentIds",
                selectionAfterCustomerChange(values.customerId, nextId, values.equipmentIds),
                "equipmentIds",
              );
              update("customerId", nextId);
              setCustomerLabel(customer?.name ?? "");
            }}
          />
        </div>
        <Field id="contract-title" label="Título *" error={errors.title} wide>
          <input
            {...fieldAria("contract-title", errors.title)}
            className="form-input"
            list="contract-title-suggestions"
            maxLength={CONTRACT_LIMITS.title}
            autoComplete="off"
            placeholder="Ex.: Manutenção preventiva"
            value={values.title}
            onChange={(e) => update("title", e.target.value)}
          />
          <datalist id="contract-title-suggestions">
            {CONTRACT_TITLE_SUGGESTIONS.map((title) => (
              <option key={title} value={title} />
            ))}
          </datalist>
        </Field>
        <div className="eq-form-wide">
          <EquipmentPicker
            id="contract-equipment"
            label="Equipamentos cobertos (opcional)"
            customerId={values.customerId}
            value={values.equipmentIds}
            linked={initial?.equipment}
            linkedCustomerId={initial?.customer.id}
            error={equipmentIdsError(errors)}
            onChange={(ids) => update("equipmentIds", ids, "equipmentIds")}
          />
        </div>
        <Field id="contract-start" label="Início da vigência *" error={errors.startDate}>
          <input
            {...fieldAria("contract-start", errors.startDate)}
            type="date"
            className="form-input"
            min="2000-01-01"
            max="2100-12-31"
            value={values.startDate}
            onChange={(e) => update("startDate", e.target.value)}
          />
        </Field>
        <Field
          id="contract-end"
          label="Fim da vigência *"
          error={errors.endDate}
          hint="Até 10 anos depois do início."
        >
          <input
            {...fieldAria("contract-end", errors.endDate, "hint")}
            type="date"
            className="form-input"
            min={values.startDate || "2000-01-01"}
            max="2100-12-31"
            value={values.endDate}
            onChange={(e) => update("endDate", e.target.value)}
          />
        </Field>
        <Field
          id="contract-monthly"
          label="Valor mensal (R$) *"
          error={errors.monthlyCents}
          hint={
            months > 0 && cents !== null
              ? `Total do contrato: ${formatMonths(months)} × ${formatMoney(cents)} = ${formatMoney(months * cents)}`
              : "Use 0,00 se a preventiva não for cobrada."
          }
        >
          <label className="form-input cad-affix">
            <span>R$</span>
            <input
              {...fieldAria("contract-monthly", errors.monthlyCents, "hint")}
              inputMode="decimal"
              placeholder="0,00"
              value={values.monthly}
              onChange={(e) => update("monthly", moneyInput(e.target.value), "monthlyCents")}
            />
          </label>
        </Field>
        <Field
          id="contract-billing-day"
          label="Dia do vencimento da mensalidade *"
          error={errors.billingDay}
          hint="De 1 a 28. Cada mês da vigência gera uma cobrança no Financeiro."
        >
          <input
            {...fieldAria("contract-billing-day", errors.billingDay, "hint")}
            className="form-input"
            inputMode="numeric"
            maxLength={2}
            placeholder="10"
            value={values.billingDay}
            onChange={(e) => update("billingDay", onlyDigits(e.target.value))}
          />
          <label className="ct-generate">
            <input
              type="checkbox"
              checked={values.generateMonthly}
              onChange={(e) => update("generateMonthly", e.target.checked)}
            />
            Gerar a mensalidade sozinho
          </label>
        </Field>
        <Field
          id="contract-frequency"
          label="Periodicidade das preventivas *"
          error={errors.frequency}
        >
          <select
            {...fieldAria("contract-frequency", errors.frequency)}
            className="form-input"
            value={values.frequency}
            onChange={(e) => update("frequency", e.target.value as ContractFrequency | "")}
          >
            <option value="">Escolha…</option>
            {CONTRACT_FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {FREQUENCY_LABELS[f]}
              </option>
            ))}
          </select>
        </Field>
        <Field
          id="contract-service"
          label="Serviço da preventiva *"
          error={errors.serviceId}
          hint="Entra como item da OS gerada (valor R$ 0,00: coberto pela mensalidade)."
          wide
        >
          <select
            {...fieldAria("contract-service", errors.serviceId, "hint")}
            className="form-input"
            value={values.serviceId}
            onChange={(e) => update("serviceId", e.target.value)}
          >
            <option value="">{services.data ? "Escolha…" : "Carregando serviços…"}</option>
            {savedService && (
              <option value={savedService.id}>
                {savedService.name}
                {savedService.archivedAt ? " (arquivado)" : ""}
              </option>
            )}
            {activeServices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id="contract-notes" label="Observações" error={errors.notes} wide>
          <textarea
            {...fieldAria("contract-notes", errors.notes)}
            className="form-input"
            rows={3}
            placeholder="Condições, horários de acesso, contato no local…"
            maxLength={CONTRACT_LIMITS.notes}
            value={values.notes}
            onChange={(e) => update("notes", e.target.value)}
          />
        </Field>
      </div>

      {formError && <FormError message={formError} />}

      <div className="new-os-actions">
        <Link className="btn-secondary" href={backHref}>
          Cancelar
        </Link>
        <button type="submit" className="btn-primary" disabled={saving}>
          <Save size={16} /> {saving ? "Salvando…" : "Salvar contrato"}
        </button>
      </div>
    </form>
  );
}
