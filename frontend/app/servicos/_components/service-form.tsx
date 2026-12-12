"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Save } from "lucide-react";
import { PageHeader } from "@/components/ui";
import {
  ArchiveZone,
  ConflictNotice,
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
  SERVICE_CATEGORIES,
  SERVICE_CATEGORIES_PATH,
  conflictFromApi,
  fieldErrorsFromApi,
  mergeOptions,
  servicesApi,
  validateService,
  type Conflict,
  type FieldErrors,
  type Service,
  type ServiceFormValues,
} from "@/lib/cadastros";
import { formatMoney, moneyInput, onlyDigits, splitDuration } from "@/lib/format";
import { useApiQuery } from "@/lib/use-api";

const LIST_HREF = "/servicos";
/** Campos que têm lugar para mostrar erro embaixo (nomes da API). */
const SHOWN_FIELDS = ["name", "category", "description", "estimatedMinutes", "basePriceCents"];

/**
 * Tela de cadastro de serviço, usada em /servicos/novo (sem id) e /servicos/[id] (edição).
 * Cuida da permissão e do carregamento; o formulário em si fica em ServiceForm.
 */
export function ServiceFormPage({ id }: { id?: string }) {
  const { can } = useAuth();
  const canWrite = can("services:write");
  const query = useApiQuery<Service>(id && canWrite ? servicesApi.itemPath(id) : null);
  // Categorias que a empresa já usa entram no select junto com as prontas.
  const used = useApiQuery<{ data: string[] }>(canWrite ? SERVICE_CATEGORIES_PATH : null);
  const editing = Boolean(id);

  let body;
  if (!canWrite) body = <ReadOnlyNotice listHref={LIST_HREF} noun="serviços" />;
  else if (editing && (query.loading || query.error || !query.data)) {
    body = <LoadState error={query.error} onRetry={query.reload} listHref={LIST_HREF} />;
  } else {
    body = (
      <ServiceForm
        key={query.data?.id ?? "novo"}
        initial={editing ? query.data : undefined}
        categories={mergeOptions(SERVICE_CATEGORIES, used.data?.data ?? [])}
      />
    );
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CADASTRO"
        title={editing ? "Editar serviço" : "Novo serviço"}
        description="Nome e categoria são obrigatórios."
      />
      {body}
    </div>
  );
}

/** Valores iniciais: duração em h + min e preço em texto "1.234,56" (sem o "R$"). */
function initialValues(service?: Service): ServiceFormValues {
  const duration =
    service?.estimatedMinutes != null ? splitDuration(service.estimatedMinutes) : null;
  return {
    name: service?.name ?? "",
    category: service?.category ?? "",
    description: service?.description ?? "",
    hours: duration ? String(duration.hours) : "",
    minutes: duration ? String(duration.minutes) : "",
    price: service ? formatMoney(service.basePriceCents).replace("R$ ", "") : "",
  };
}

function ServiceForm({ initial, categories }: { initial?: Service; categories: string[] }) {
  const router = useRouter();
  const [values, setValues] = useState<ServiceFormValues>(() => initialValues(initial));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);

  /**
   * Atualiza um campo e apaga o erro dele. `errorKey` é o nome do campo na API quando é
   * diferente (horas/minutos -> estimatedMinutes, preço -> basePriceCents).
   */
  function update(field: keyof ServiceFormValues, value: string, errorKey: string = field) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[errorKey]) return current;
      const next = { ...current };
      delete next[errorKey];
      return next;
    });
    if (field === "name") setConflict(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setConflict(null);
    setFormError("");
    const result = validateService(values);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      if (initial) await servicesApi.update(initial.id, result.input);
      else await servicesApi.create(result.input);
      router.push(LIST_HREF);
    } catch (err) {
      setSaving(false);
      const taken = conflictFromApi(err, "SERVICE_NAME_TAKEN");
      if (taken) {
        setConflict(taken);
        return;
      }
      const fromServer = fieldErrorsFromApi(err);
      setErrors(fromServer);
      // Sem campo para mostrar (ou erro que não é de validação): mensagem geral.
      if (
        Object.keys(fromServer).length === 0 ||
        Object.keys(fromServer).some((key) => !SHOWN_FIELDS.includes(key))
      ) {
        setFormError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
      }
    }
  }

  async function toggleArchive() {
    if (!initial) return;
    setArchiving(true);
    setFormError("");
    try {
      if (initial.archivedAt) await servicesApi.unarchive(initial.id);
      else await servicesApi.archive(initial.id);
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
            Este serviço está arquivado: não aparece na hora de abrir uma OS.
          </div>
        )}
        <div className="client-form-grid">
          <Field
            id="service-name"
            label="Nome do serviço *"
            error={errors.name}
            hint="Não pode repetir: cada serviço tem um nome único na sua empresa."
            wide
          >
            <input
              {...fieldAria("service-name", errors.name, "hint")}
              className="form-input"
              maxLength={LIMITS.name}
              autoComplete="off"
              value={values.name}
              onChange={(e) => update("name", e.target.value)}
            />
          </Field>
          <OptionWithOther
            id="service-category"
            label="Categoria *"
            options={categories}
            value={values.category}
            onChange={(value) => update("category", value)}
            error={errors.category}
            emptyLabel="Escolha…"
            maxLength={LIMITS.category}
          />
          <Field
            id="service-hours"
            label="Duração estimada"
            error={errors.estimatedMinutes}
            hint="Ajuda a montar a agenda. Deixe vazio se não souber."
          >
            <div className="cad-duration">
              <label className="form-input cad-affix">
                <input
                  {...fieldAria("service-hours", errors.estimatedMinutes, "hint")}
                  inputMode="numeric"
                  placeholder="0"
                  aria-label="Horas"
                  maxLength={3}
                  value={values.hours}
                  onChange={(e) => update("hours", onlyDigits(e.target.value), "estimatedMinutes")}
                />
                <span>h</span>
              </label>
              <label className="form-input cad-affix">
                <input
                  inputMode="numeric"
                  placeholder="0"
                  aria-label="Minutos"
                  maxLength={2}
                  aria-invalid={errors.estimatedMinutes ? true : undefined}
                  value={values.minutes}
                  onChange={(e) =>
                    update("minutes", onlyDigits(e.target.value), "estimatedMinutes")
                  }
                />
                <span>min</span>
              </label>
            </div>
          </Field>
          <Field
            id="service-price"
            label="Preço base (R$)"
            error={errors.basePriceCents}
            hint="Sugestão de valor; na OS dá para mudar. Vazio = R$ 0,00."
          >
            <label className="form-input cad-affix">
              <span>R$</span>
              <input
                {...fieldAria("service-price", errors.basePriceCents, "hint")}
                inputMode="decimal"
                placeholder="0,00"
                value={values.price}
                onChange={(e) => update("price", moneyInput(e.target.value), "basePriceCents")}
              />
            </label>
          </Field>
          <Field id="service-description" label="Descrição" error={errors.description} wide>
            <textarea
              {...fieldAria("service-description", errors.description)}
              className="form-input"
              rows={3}
              placeholder="O que está incluído neste serviço…"
              maxLength={LIMITS.description}
              value={values.description}
              onChange={(e) => update("description", e.target.value)}
            />
          </Field>
        </div>

        {initial && (
          <div className="cad-notice info">
            Mudar o preço aqui não altera OS que já foram abertas.
          </div>
        )}
        {conflict && (
          <ConflictNotice
            conflict={conflict}
            what="um serviço com este nome"
            href={`${LIST_HREF}/${encodeURIComponent(conflict.id)}`}
          />
        )}
        {formError && <FormError message={formError} />}

        <div className="new-os-actions">
          <Link className="btn-secondary" href={LIST_HREF}>
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={saving}>
            <Save size={16} /> {saving ? "Salvando…" : "Salvar serviço"}
          </button>
        </div>
      </form>

      {initial && (
        <ArchiveZone
          archived={initial.archivedAt !== null}
          noun="serviço"
          description="Arquivar tira o serviço da lista na hora de abrir uma OS. As OS antigas continuam com ele."
          busy={archiving}
          onConfirm={() => void toggleArchive()}
        />
      )}
    </>
  );
}
