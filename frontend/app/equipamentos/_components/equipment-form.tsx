"use client";

/**
 * Formulário do equipamento, usado em /equipamentos/novo (sem id) e
 * /equipamentos/[id]/editar. Cuida da permissão e do carregamento; o formulário em si fica
 * em EquipmentForm. Em "novo", ?customerId= na URL já traz o cliente escolhido (atalho do
 * seletor de equipamentos da OS e do orçamento).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Save } from "lucide-react";
import { PageHeader } from "@/components/ui";
import {
  ArchiveZone,
  Field,
  FormError,
  LoadState,
  ReadOnlyNotice,
  fieldAria,
} from "@/components/cadastros";
import { CustomerPicker } from "@/components/customer-picker";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { customersApi, fieldErrorsFromApi, type Customer, type FieldErrors } from "@/lib/cadastros";
import {
  EQUIPMENT_LIMITS,
  EQUIPMENT_NAME_SUGGESTIONS,
  EQUIPMENT_SITUATIONS,
  EQUIPMENT_SITUATION_LABELS,
  equipmentApi,
  equipmentFormValues,
  validateEquipment,
  type EquipmentDetail,
  type EquipmentFormValues,
  type EquipmentSituation,
} from "@/lib/equipamentos";
import { useApiQuery } from "@/lib/use-api";

const LIST_HREF = "/equipamentos";
/** Campos que têm lugar para mostrar erro embaixo (nomes da API). */
const SHOWN_FIELDS = [
  "customerId",
  "name",
  "brand",
  "model",
  "serialNumber",
  "location",
  "installedOn",
  "warrantyUntil",
  "status",
  "notes",
];

export function EquipmentFormPage({ id, customerId }: { id?: string; customerId?: string }) {
  const { can } = useAuth();
  const canWrite = can("equipment:write");
  const editing = Boolean(id);
  const query = useApiQuery<EquipmentDetail>(id && canWrite ? equipmentApi.itemPath(id) : null);
  // Cliente vindo da URL (?customerId=): busca o nome para mostrar no campo.
  const presetId = !editing && canWrite ? (customerId ?? "") : "";
  const preset = useApiQuery<Customer>(presetId ? customersApi.itemPath(presetId) : null);
  const presetReady = !presetId || preset.data !== undefined || preset.error !== undefined;

  let body;
  if (!canWrite) body = <ReadOnlyNotice listHref={LIST_HREF} noun="equipamentos" />;
  else if (editing && (query.loading || query.error || !query.data)) {
    body = <LoadState error={query.error} onRetry={query.reload} listHref={LIST_HREF} />;
  } else if (!presetReady) {
    body = <LoadState error={undefined} onRetry={preset.reload} listHref={LIST_HREF} />;
  } else {
    // Cliente da URL só vale se existir e estiver ativo; senão a pessoa escolhe.
    const presetCustomer =
      preset.data && preset.data.id === presetId && !preset.data.archivedAt ? preset.data : null;
    body = (
      <EquipmentForm
        key={query.data?.id ?? `novo-${presetCustomer?.id ?? ""}`}
        initial={editing ? query.data : undefined}
        presetCustomer={presetCustomer}
      />
    );
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={editing && query.data ? `EDITAR · ${query.data.code}` : "CADASTRO"}
        title={editing ? "Editar equipamento" : "Novo equipamento"}
        description="Cliente e nome são obrigatórios. O resto ajuda o técnico a achar o aparelho."
      />
      {body}
    </div>
  );
}

function EquipmentForm({
  initial,
  presetCustomer,
}: {
  initial?: EquipmentDetail;
  presetCustomer: Customer | null;
}) {
  const router = useRouter();
  const [values, setValues] = useState<EquipmentFormValues>(() =>
    equipmentFormValues(initial, presetCustomer?.id),
  );
  const [customerLabel, setCustomerLabel] = useState(
    initial?.customer.name ?? presetCustomer?.name ?? "",
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);

  /** Atualiza um campo e apaga o erro dele. */
  function update<K extends keyof EquipmentFormValues>(field: K, value: EquipmentFormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    const result = validateEquipment(values);
    if (!result.ok) {
      setErrors(result.errors);
      setFormError("Confira os campos destacados.");
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const saved = initial
        ? await equipmentApi.update(initial.id, result.input)
        : await equipmentApi.create(result.input);
      router.push(`${LIST_HREF}/${encodeURIComponent(saved.id)}`);
    } catch (err) {
      setSaving(false);
      // 409 EQUIPMENT_IN_USE: trocar o cliente de um equipamento que já tem histórico.
      if (err instanceof ApiError && err.code === "EQUIPMENT_IN_USE") {
        setErrors({ customerId: err.message });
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

  async function toggleArchive() {
    if (!initial) return;
    setArchiving(true);
    setFormError("");
    try {
      if (initial.archivedAt) await equipmentApi.unarchive(initial.id);
      else await equipmentApi.archive(initial.id);
      router.push(`${LIST_HREF}/${encodeURIComponent(initial.id)}`);
    } catch (err) {
      setArchiving(false);
      setFormError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
    }
  }

  const backHref = initial ? `${LIST_HREF}/${encodeURIComponent(initial.id)}` : LIST_HREF;

  return (
    <>
      <form className="panel new-client-panel cad-form" onSubmit={handleSubmit} noValidate>
        {initial?.archivedAt && (
          <div className="cad-notice info">
            Este equipamento está arquivado: não aparece para marcar em OS, orçamento ou contrato.
          </div>
        )}
        <div className="client-form-grid">
          <div className="eq-form-wide">
            <CustomerPicker
              id="equipment-customer"
              value={values.customerId}
              label={customerLabel}
              archived={
                initial?.customer.id === values.customerId && !!initial?.customer.archivedAt
              }
              error={errors.customerId}
              onChange={(customer) => {
                update("customerId", customer?.id ?? "");
                setCustomerLabel(customer?.name ?? "");
              }}
            />
          </div>
          <Field
            id="equipment-name"
            label="Equipamento *"
            error={errors.name}
            hint="Nome ou tipo. Ex.: Split Hi Wall 12.000 BTUs."
            wide
          >
            <input
              {...fieldAria("equipment-name", errors.name, "hint")}
              className="form-input"
              list="equipment-name-suggestions"
              maxLength={EQUIPMENT_LIMITS.name}
              autoComplete="off"
              placeholder="Ex.: Split Hi Wall 12.000 BTUs"
              value={values.name}
              onChange={(e) => update("name", e.target.value)}
            />
            <datalist id="equipment-name-suggestions">
              {EQUIPMENT_NAME_SUGGESTIONS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </Field>
          <Field id="equipment-brand" label="Marca" error={errors.brand}>
            <input
              {...fieldAria("equipment-brand", errors.brand)}
              className="form-input"
              maxLength={EQUIPMENT_LIMITS.brand}
              placeholder="Ex.: LG"
              value={values.brand}
              onChange={(e) => update("brand", e.target.value)}
            />
          </Field>
          <Field id="equipment-model" label="Modelo" error={errors.model}>
            <input
              {...fieldAria("equipment-model", errors.model)}
              className="form-input"
              maxLength={EQUIPMENT_LIMITS.model}
              placeholder="Ex.: Dual Inverter Voice"
              value={values.model}
              onChange={(e) => update("model", e.target.value)}
            />
          </Field>
          <Field id="equipment-serial" label="Número de série" error={errors.serialNumber}>
            <input
              {...fieldAria("equipment-serial", errors.serialNumber)}
              className="form-input"
              maxLength={EQUIPMENT_LIMITS.serialNumber}
              autoCapitalize="characters"
              autoComplete="off"
              value={values.serialNumber}
              onChange={(e) => update("serialNumber", e.target.value)}
            />
          </Field>
          <Field
            id="equipment-location"
            label="Local"
            error={errors.location}
            hint="Onde fica no cliente. Ex.: Sala de reunião, 2º andar."
          >
            <input
              {...fieldAria("equipment-location", errors.location, "hint")}
              className="form-input"
              maxLength={EQUIPMENT_LIMITS.location}
              value={values.location}
              onChange={(e) => update("location", e.target.value)}
            />
          </Field>
          <Field id="equipment-installed" label="Instalação" error={errors.installedOn}>
            <input
              {...fieldAria("equipment-installed", errors.installedOn)}
              type="date"
              className="form-input"
              min="2000-01-01"
              max="2100-12-31"
              value={values.installedOn}
              onChange={(e) => update("installedOn", e.target.value)}
            />
          </Field>
          <Field
            id="equipment-warranty"
            label="Garantia até"
            error={errors.warrantyUntil}
            hint="Não pode ser antes da instalação."
          >
            <input
              {...fieldAria("equipment-warranty", errors.warrantyUntil, "hint")}
              type="date"
              className="form-input"
              min={values.installedOn || "2000-01-01"}
              max="2100-12-31"
              value={values.warrantyUntil}
              onChange={(e) => update("warrantyUntil", e.target.value)}
            />
          </Field>
          <Field id="equipment-status" label="Situação" error={errors.status}>
            <select
              {...fieldAria("equipment-status", errors.status)}
              className="form-input"
              value={values.status}
              onChange={(e) => update("status", e.target.value as EquipmentSituation)}
            >
              {EQUIPMENT_SITUATIONS.map((situation) => (
                <option key={situation} value={situation}>
                  {EQUIPMENT_SITUATION_LABELS[situation]}
                </option>
              ))}
            </select>
          </Field>
          <Field id="equipment-notes" label="Observações" error={errors.notes} wide>
            <textarea
              {...fieldAria("equipment-notes", errors.notes)}
              className="form-input"
              rows={3}
              placeholder="Gás, tensão, acesso, cuidados…"
              maxLength={EQUIPMENT_LIMITS.notes}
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
            <Save size={16} /> {saving ? "Salvando…" : "Salvar equipamento"}
          </button>
        </div>
      </form>

      {initial && (
        <ArchiveZone
          archived={initial.archivedAt !== null}
          noun="equipamento"
          description="Arquivar tira o equipamento da lista na hora de marcar numa OS, orçamento ou contrato. O histórico continua."
          busy={archiving}
          onConfirm={() => void toggleArchive()}
        />
      )}
    </>
  );
}
