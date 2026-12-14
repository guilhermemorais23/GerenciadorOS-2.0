"use client";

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
  OptionWithOther,
  ReadOnlyNotice,
  fieldAria,
} from "@/components/cadastros";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  LIMITS,
  TECHNICIAN_SPECIALTIES,
  TECHNICIAN_SPECIALTIES_PATH,
  fieldErrorsFromApi,
  mergeOptions,
  techniciansApi,
  validateTechnician,
  type FieldErrors,
  type Technician,
  type TechnicianInput,
} from "@/lib/cadastros";
import { formatPhone, maskPhone, onlyDigits } from "@/lib/format";
import { useApiQuery } from "@/lib/use-api";
import { TechnicianAccessCard } from "./technician-access";

const LIST_HREF = "/tecnicos";
/** Campos que têm lugar para mostrar erro embaixo. */
const SHOWN_FIELDS = ["name", "phone", "email", "specialty", "city", "notes"];

/**
 * Tela de cadastro de técnico, usada em /tecnicos/novo (sem id) e /tecnicos/[id] (edição).
 * Cuida da permissão e do carregamento; o formulário em si fica em TechnicianForm.
 */
export function TechnicianFormPage({ id }: { id?: string }) {
  const { can } = useAuth();
  const canWrite = can("technicians:write");
  const query = useApiQuery<Technician>(id && canWrite ? techniciansApi.itemPath(id) : null);
  // Especialidades que a empresa já usa entram no select junto com as prontas.
  const used = useApiQuery<{ data: string[] }>(canWrite ? TECHNICIAN_SPECIALTIES_PATH : null);
  const editing = Boolean(id);

  let body;
  if (!canWrite) body = <ReadOnlyNotice listHref={LIST_HREF} noun="técnicos" />;
  else if (editing && (query.loading || query.error || !query.data)) {
    body = <LoadState error={query.error} onRetry={query.reload} listHref={LIST_HREF} />;
  } else {
    body = (
      <TechnicianForm
        key={query.data?.id ?? "novo"}
        initial={editing ? query.data : undefined}
        specialties={mergeOptions(TECHNICIAN_SPECIALTIES, used.data?.data ?? [])}
      />
    );
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CADASTRO"
        title={editing ? "Editar técnico" : "Novo técnico"}
        description="Nome e telefone são obrigatórios."
      />
      {body}
    </div>
  );
}

function initialValues(technician?: Technician): TechnicianInput {
  return {
    name: technician?.name ?? "",
    phone: formatPhone(technician?.phone),
    email: technician?.email ?? "",
    specialty: technician?.specialty ?? "",
    city: technician?.city ?? "",
    notes: technician?.notes ?? "",
  };
}

function TechnicianForm({ initial, specialties }: { initial?: Technician; specialties: string[] }) {
  const router = useRouter();
  const { can } = useAuth();
  const canInvite = can("users:manage");
  const [values, setValues] = useState<TechnicianInput>(() => initialValues(initial));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);

  /** Atualiza um campo e apaga o erro dele (a pessoa já está corrigindo). */
  function update<K extends keyof TechnicianInput>(field: K, value: TechnicianInput[K]) {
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
    const found = validateTechnician(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const body: TechnicianInput = {
      name: values.name.trim(),
      phone: onlyDigits(values.phone),
      email: values.email.trim(),
      specialty: values.specialty.trim(),
      city: values.city.trim(),
      notes: values.notes.trim(),
    };
    setSaving(true);
    try {
      if (initial) await techniciansApi.update(initial.id, body);
      const created = initial ? null : await techniciansApi.create(body);
      // Quem pode convidar vai direto para a edição do técnico novo, onde o convite aparece.
      router.push(created && canInvite ? `${LIST_HREF}/${created.id}` : LIST_HREF);
    } catch (err) {
      setSaving(false);
      const fromServer = fieldErrorsFromApi(err);
      const message = err instanceof ApiError ? err.message : "Não foi possível salvar.";
      setErrors(fromServer);
      // Sem campo para mostrar (ou erro que não é de validação): mensagem geral.
      if (
        Object.keys(fromServer).length === 0 ||
        Object.keys(fromServer).some((key) => !SHOWN_FIELDS.includes(key))
      ) {
        setFormError(message);
      }
    }
  }

  async function toggleArchive() {
    if (!initial) return;
    setArchiving(true);
    setFormError("");
    try {
      if (initial.archivedAt) await techniciansApi.unarchive(initial.id);
      else await techniciansApi.archive(initial.id);
      router.push(LIST_HREF);
    } catch (err) {
      setArchiving(false);
      setFormError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
    }
  }

  return (
    <>
      <form className="panel new-client-panel cad-form" onSubmit={handleSubmit} noValidate>
        {initial?.archivedAt && (
          <div className="cad-notice info">
            Este técnico está arquivado: não aparece na lista nem em &quot;atribuir OS&quot;.
          </div>
        )}
        <div className="client-form-grid">
          <Field id="technician-name" label="Nome completo *" error={errors.name} wide>
            <input
              {...fieldAria("technician-name", errors.name)}
              className="form-input"
              maxLength={LIMITS.name}
              autoComplete="off"
              value={values.name}
              onChange={(e) => update("name", e.target.value)}
            />
          </Field>
          <Field id="technician-phone" label="Telefone / WhatsApp *" error={errors.phone}>
            <input
              {...fieldAria("technician-phone", errors.phone)}
              className="form-input"
              type="tel"
              inputMode="tel"
              placeholder="(00) 00000-0000"
              value={values.phone}
              onChange={(e) => update("phone", maskPhone(e.target.value))}
            />
          </Field>
          <Field id="technician-email" label="E-mail" error={errors.email}>
            <input
              {...fieldAria("technician-email", errors.email)}
              className="form-input"
              type="email"
              inputMode="email"
              placeholder="tecnico@email.com"
              maxLength={LIMITS.email}
              value={values.email}
              onChange={(e) => update("email", e.target.value)}
            />
          </Field>
          <OptionWithOther
            id="technician-specialty"
            label="Especialidade principal"
            options={specialties}
            value={values.specialty}
            onChange={(value) => update("specialty", value)}
            error={errors.specialty}
            emptyLabel="Não informada"
            maxLength={LIMITS.specialty}
          />
          <Field id="technician-city" label="Cidade / região de atendimento" error={errors.city}>
            <input
              {...fieldAria("technician-city", errors.city)}
              className="form-input"
              placeholder="Ex.: Zona Sul de São Paulo"
              maxLength={LIMITS.city}
              value={values.city}
              onChange={(e) => update("city", e.target.value)}
            />
          </Field>
          <Field id="technician-notes" label="Observações" error={errors.notes} wide>
            <textarea
              {...fieldAria("technician-notes", errors.notes)}
              className="form-input"
              rows={3}
              placeholder="Certificações, ferramentas que possui, dias de folga…"
              maxLength={LIMITS.notes}
              value={values.notes}
              onChange={(e) => update("notes", e.target.value)}
            />
          </Field>
        </div>

        {formError && <FormError message={formError} />}

        <div className="new-os-actions">
          <Link className="btn-secondary" href={LIST_HREF}>
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={saving}>
            <Save size={16} /> {saving ? "Salvando…" : "Salvar técnico"}
          </button>
        </div>
      </form>

      {canInvite && !initial && (
        <p className="cad-field-hint">
          O convite para o técnico entrar no aplicativo aparece depois de salvar o cadastro.
        </p>
      )}
      {canInvite && initial && !initial.archivedAt && <TechnicianAccessCard technician={initial} />}

      {initial && (
        <ArchiveZone
          archived={initial.archivedAt !== null}
          noun="técnico"
          description='Arquivar tira o técnico da lista e de "atribuir OS". As OS que ele já fez continuam com o nome dele.'
          busy={archiving}
          onConfirm={() => void toggleArchive()}
        />
      )}
    </>
  );
}
