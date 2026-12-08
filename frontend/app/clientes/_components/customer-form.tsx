"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Building2, Save, UserRound } from "lucide-react";
import { PageHeader } from "@/components/ui";
import {
  ArchiveZone,
  ConflictNotice,
  Field,
  FormError,
  LoadState,
  ReadOnlyNotice,
  fieldAria,
} from "@/components/cadastros";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  LIMITS,
  conflictFromApi,
  customersApi,
  fieldErrorsFromApi,
  validateCustomer,
  type Conflict,
  type Customer,
  type CustomerInput,
  type CustomerType,
  type FieldErrors,
} from "@/lib/cadastros";
import { formatPhone, maskDocument, maskPhone, onlyDigits } from "@/lib/format";
import { useApiQuery } from "@/lib/use-api";
import { customerReturnHref } from "@/lib/chamados";

/**
 * Vindo de outra tela (ex.: "Cadastrar cliente" no chamado avulso): nome e telefone já
 * preenchidos e, depois de salvar, volta para lá com o id do cliente criado.
 */
export type CustomerPrefill = { name: string; phone: string; returnTo: string | null };

const LIST_HREF = "/clientes";
/** Campos que têm lugar para mostrar erro embaixo. */
const SHOWN_FIELDS = ["name", "document", "phone", "email", "city", "address", "notes"];

/**
 * Tela de cadastro de cliente, usada em /clientes/novo (sem id) e /clientes/[id] (edição).
 * Cuida da permissão e do carregamento; o formulário em si fica em CustomerForm.
 */
export function CustomerFormPage({ id, prefill }: { id?: string; prefill?: CustomerPrefill }) {
  const { can } = useAuth();
  const canWrite = can("customers:write");
  // Na edição, busca o cliente (só se a pessoa puder editar).
  const query = useApiQuery<Customer>(id && canWrite ? customersApi.itemPath(id) : null);
  const editing = Boolean(id);

  let body;
  if (!canWrite) body = <ReadOnlyNotice listHref={LIST_HREF} noun="clientes" />;
  else if (editing && (query.loading || query.error || !query.data)) {
    body = <LoadState error={query.error} onRetry={query.reload} listHref={LIST_HREF} />;
  } else {
    // key: ao trocar de cliente o formulário começa de novo com os dados certos.
    body = (
      <CustomerForm
        key={query.data?.id ?? "novo"}
        initial={editing ? query.data : undefined}
        prefill={editing ? undefined : prefill}
      />
    );
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CADASTRO"
        title={editing ? "Editar cliente" : "Novo cliente"}
        description="Só o nome e o telefone são obrigatórios. O resto você completa depois."
      />
      {body}
    </div>
  );
}

/** Valores iniciais do formulário: vazio (novo) ou com máscara a partir do que o servidor guardou. */
function initialValues(customer?: Customer, prefill?: CustomerPrefill): CustomerInput {
  const type = customer?.type ?? "COMPANY";
  return {
    type,
    name: customer?.name ?? prefill?.name ?? "",
    phone: formatPhone(customer?.phone ?? prefill?.phone),
    document: maskDocument(type, customer?.document ?? ""),
    email: customer?.email ?? "",
    city: customer?.city ?? "",
    address: customer?.address ?? "",
    notes: customer?.notes ?? "",
  };
}

function CustomerForm({ initial, prefill }: { initial?: Customer; prefill?: CustomerPrefill }) {
  const router = useRouter();
  const [values, setValues] = useState<CustomerInput>(() => initialValues(initial, prefill));
  // Para onde o "Cancelar" e o "Salvar" levam (a tela de origem, quando veio de outra).
  const returnTo = prefill?.returnTo ?? null;
  const [errors, setErrors] = useState<FieldErrors>({});
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const isCompany = values.type === "COMPANY";

  /** Atualiza um campo e apaga o erro dele (a pessoa já está corrigindo). */
  function update<K extends keyof CustomerInput>(field: K, value: CustomerInput[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function changeType(type: CustomerType) {
    // Reaplica a máscara do novo tipo (CNPJ <-> CPF) no que já foi digitado.
    setValues((current) => ({ ...current, type, document: maskDocument(type, current.document) }));
    setErrors((current) => {
      const next = { ...current };
      delete next.document;
      return next;
    });
    setConflict(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setConflict(null);
    setFormError("");
    const found = validateCustomer(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    // O servidor guarda só dígitos; mandamos já sem máscara. Opcionais vazios vão como "".
    const body: CustomerInput = {
      type: values.type,
      name: values.name.trim(),
      phone: onlyDigits(values.phone),
      document: onlyDigits(values.document),
      email: values.email.trim(),
      city: values.city.trim(),
      address: values.address.trim(),
      notes: values.notes.trim(),
    };
    setSaving(true);
    try {
      if (initial) {
        await customersApi.update(initial.id, body);
        router.push(LIST_HREF);
      } else {
        const created = await customersApi.create(body);
        // Veio do chamado: volta para ele levando o id do cliente novo.
        router.push(returnTo ? customerReturnHref(returnTo, created.id) : LIST_HREF);
      }
    } catch (err) {
      setSaving(false);
      const fromServer = fieldErrorsFromApi(err);
      const taken = conflictFromApi(err, "CUSTOMER_DOCUMENT_TAKEN");
      if (taken) setConflict(taken);
      else if (Object.keys(fromServer).length > 0) {
        setErrors(fromServer);
        // Erro em campo que não aparece na tela (ex.: "type"): mostra a mensagem geral também.
        if (Object.keys(fromServer).some((key) => !SHOWN_FIELDS.includes(key))) {
          setFormError(err instanceof ApiError ? err.message : "Confira os dados.");
        }
      } else setFormError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    }
  }

  async function toggleArchive() {
    if (!initial) return;
    setArchiving(true);
    setFormError("");
    try {
      if (initial.archivedAt) await customersApi.unarchive(initial.id);
      else await customersApi.archive(initial.id);
      router.push(LIST_HREF);
    } catch (err) {
      setArchiving(false);
      setFormError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
    }
  }

  const documentLabel = isCompany ? "CNPJ" : "CPF";
  return (
    <>
      <form className="panel new-client-panel cad-form" onSubmit={handleSubmit} noValidate>
        {initial?.archivedAt && (
          <div className="cad-notice info">
            Este cliente está arquivado: não aparece nas listas nem ao abrir uma OS.
          </div>
        )}
        <div className="client-form-field">
          <span className="cad-label">Tipo de cliente</span>
          <div className="client-type-selector" role="group" aria-label="Tipo de cliente">
            <button
              type="button"
              className={isCompany ? "chosen" : ""}
              aria-pressed={isCompany}
              onClick={() => changeType("COMPANY")}
            >
              <Building2 size={17} /> Empresa (CNPJ)
            </button>
            <button
              type="button"
              className={!isCompany ? "chosen" : ""}
              aria-pressed={!isCompany}
              onClick={() => changeType("PERSON")}
            >
              <UserRound size={17} /> Pessoa (CPF)
            </button>
          </div>
        </div>

        <div className="client-form-grid">
          <Field
            id="customer-name"
            label={isCompany ? "Nome / razão social *" : "Nome completo *"}
            error={errors.name}
            wide
          >
            <input
              {...fieldAria("customer-name", errors.name)}
              className="form-input"
              value={values.name}
              maxLength={LIMITS.name}
              autoComplete="off"
              onChange={(e) => update("name", e.target.value)}
            />
          </Field>
          <Field id="customer-document" label={documentLabel} error={errors.document}>
            <input
              {...fieldAria("customer-document", errors.document)}
              className="form-input"
              inputMode="numeric"
              placeholder={isCompany ? "00.000.000/0000-00" : "000.000.000-00"}
              value={values.document}
              onChange={(e) => update("document", maskDocument(values.type, e.target.value))}
            />
          </Field>
          <Field id="customer-phone" label="Telefone / WhatsApp *" error={errors.phone}>
            <input
              {...fieldAria("customer-phone", errors.phone)}
              className="form-input"
              type="tel"
              inputMode="tel"
              placeholder="(00) 00000-0000"
              value={values.phone}
              onChange={(e) => update("phone", maskPhone(e.target.value))}
            />
          </Field>
          <Field
            id="customer-email"
            label="E-mail"
            error={errors.email}
            hint="Usado para enviar a OS ao cliente (em breve)."
          >
            <input
              {...fieldAria("customer-email", errors.email, "hint")}
              className="form-input"
              type="email"
              inputMode="email"
              placeholder="contato@empresa.com.br"
              maxLength={LIMITS.email}
              value={values.email}
              onChange={(e) => update("email", e.target.value)}
            />
          </Field>
          <Field id="customer-city" label="Cidade / UF" error={errors.city}>
            <input
              {...fieldAria("customer-city", errors.city)}
              className="form-input"
              placeholder="Ex.: São Paulo / SP"
              maxLength={LIMITS.city}
              value={values.city}
              onChange={(e) => update("city", e.target.value)}
            />
          </Field>
          <Field
            id="customer-address"
            label="Endereço"
            error={errors.address}
            hint="Aparece na OS para o técnico saber onde ir."
            wide
          >
            <input
              {...fieldAria("customer-address", errors.address, "hint")}
              className="form-input"
              placeholder="Rua, número, complemento e bairro"
              maxLength={LIMITS.address}
              value={values.address}
              onChange={(e) => update("address", e.target.value)}
            />
          </Field>
          <Field id="customer-notes" label="Observações" error={errors.notes} wide>
            <textarea
              {...fieldAria("customer-notes", errors.notes)}
              className="form-input"
              rows={3}
              placeholder="Ex.: falar com o Sr. João na portaria; atende só de manhã"
              maxLength={LIMITS.notes}
              value={values.notes}
              onChange={(e) => update("notes", e.target.value)}
            />
          </Field>
        </div>

        {conflict && (
          <ConflictNotice
            conflict={conflict}
            what={`um cliente com este ${onlyDigits(values.document).length === 14 ? "CNPJ" : "CPF"}`}
            href={`${LIST_HREF}/${encodeURIComponent(conflict.id)}`}
          />
        )}
        {formError && <FormError message={formError} />}

        <div className="new-os-actions">
          <Link className="btn-secondary" href={returnTo ?? LIST_HREF}>
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={saving}>
            <Save size={16} /> {saving ? "Salvando…" : "Salvar cliente"}
          </button>
        </div>
      </form>

      {initial && (
        <ArchiveZone
          archived={initial.archivedAt !== null}
          noun="cliente"
          description="Arquivar tira o cliente das listas, mas as OS antigas continuam com o nome dele."
          busy={archiving}
          onConfirm={() => void toggleArchive()}
        />
      )}
    </>
  );
}
