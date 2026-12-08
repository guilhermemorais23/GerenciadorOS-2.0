"use client";

/**
 * Formulário do orçamento, usado em "Novo orçamento" e em "Editar orçamento" (só rascunho).
 * - Cliente rápido: digita o nome, escolhe a sugestão e o endereço vem do cadastro (editável).
 * - Itens: serviços do catálogo (preço sugerido, editável) e materiais avulsos. Quantidade com
 *   vírgula ("1,5"), até 3 casas. O total é prévia — o servidor recalcula ao salvar.
 * - Pode salvar sem itens (rascunho); para aprovar precisa de pelo menos 1 item.
 * - Equipamentos (Fase G): depois do cliente, os equipamentos ativos dele aparecem como
 *   caixas marcáveis (opcional). Trocar de cliente limpa a seleção. Ao aprovar, vão para a OS.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BriefcaseBusiness, FileText, MapPin, Save, UserRound } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { Field, FormError, fieldAria } from "@/components/cadastros";
import { CustomerPicker } from "@/components/customer-picker";
import { EquipmentPicker } from "@/components/equipamentos";
import { ItemsEditor } from "@/components/items-editor";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  addressAfterCustomerPick,
  servicesApi,
  type Paginated,
  type Service,
} from "@/lib/cadastros";
import {
  equipmentIdsError,
  equipmentIdsPayload,
  selectionAfterCustomerChange,
} from "@/lib/equipamentos";
import { formatMoney } from "@/lib/format";
import { draftsTotal, formatQuantity, orderFieldErrors, type ItemDraft } from "@/lib/ordens";
import {
  QUOTE_LIMITS,
  quotePayload,
  quotesApi,
  validateQuoteForm,
  type QuoteDetail,
  type QuoteFormErrors,
  type QuoteFormValues,
} from "@/lib/orcamentos";
import { useApiQuery } from "@/lib/use-api";

let tempKey = 0;
/** Chave única para linhas novas da lista de itens (não vai para a API). */
const newKey = () => `orc-${++tempKey}`;

/** Centavos -> texto do campo de valor ("250,00"). */
const centsToInput = (cents: number) => formatMoney(cents).replace(/^-?R\$\s/, "");

function initialValues(quote?: QuoteDetail): QuoteFormValues {
  return {
    customerId: quote?.customer.id ?? "",
    address: quote?.address ?? "",
    notes: quote?.notes ?? "",
    items: (quote?.items ?? []).map((item) => ({
      key: item.id,
      kind: item.kind,
      serviceId: item.serviceId,
      description: item.description,
      quantity: formatQuantity(item.quantity),
      price: centsToInput(item.unitPriceCents),
    })),
  };
}

export function QuoteForm({ quote }: { quote?: QuoteDetail }) {
  const router = useRouter();
  const [values, setValues] = useState<QuoteFormValues>(() => initialValues(quote));
  const [errors, setErrors] = useState<QuoteFormErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [customerLabel, setCustomerLabel] = useState(quote?.customer.name ?? "");
  // Endereço que a tela preencheu sozinha (para saber se a pessoa já mexeu nele).
  const [addressSuggestion, setAddressSuggestion] = useState("");
  // Equipamentos marcados (na edição, já vêm os do orçamento, inclusive arquivado ligado).
  const { can } = useAuth();
  const canPickEquipment = can("equipment:read");
  const savedEquipmentIds = quote?.equipment.map((e) => e.id) ?? [];
  const [equipmentIds, setEquipmentIds] = useState<string[]>(savedEquipmentIds);

  const services = useApiQuery<Paginated<Service>>(
    servicesApi.listPath({ page: 1, pageSize: 100 }),
  );
  const activeServices = services.data?.data ?? [];

  /** Apaga os erros cujas chaves passam no filtro (o aviso some quando a pessoa corrige). */
  const clearErrors = (match: (key: string) => boolean) =>
    setErrors((e) => {
      const keys = Object.keys(e).filter(match);
      if (keys.length === 0) return e;
      const next = { ...e };
      for (const key of keys) delete next[key];
      return next;
    });

  const set = <K extends keyof QuoteFormValues>(key: K, value: QuoteFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    clearErrors((k) => k === key);
  };

  /* ---------------------------------------------- itens */
  function addServiceItem(serviceId: string) {
    const service = activeServices.find((s) => s.id === serviceId);
    if (!service) return;
    setValues((v) => ({
      ...v,
      items: [
        ...v.items,
        {
          key: newKey(),
          kind: "SERVICE",
          serviceId: service.id,
          description: service.name,
          quantity: "1",
          price: centsToInput(service.basePriceCents),
        },
      ],
    }));
    clearErrors((k) => k === "items");
  }

  function addMaterial() {
    setValues((v) => ({
      ...v,
      items: [
        ...v.items,
        {
          key: newKey(),
          kind: "MATERIAL",
          serviceId: null,
          description: "",
          quantity: "1",
          price: "",
        },
      ],
    }));
    clearErrors((k) => k === "items");
  }

  const updateItem = (key: string, patch: Partial<ItemDraft>) => {
    const index = values.items.findIndex((item) => item.key === key);
    setValues((v) => ({
      ...v,
      items: v.items.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    }));
    clearErrors((k) => k.startsWith(`items.${index}.`));
  };

  const removeItem = (key: string) => {
    setValues((v) => ({ ...v, items: v.items.filter((item) => item.key !== key) }));
    clearErrors((k) => k.startsWith("items"));
  };

  /* ---------------------------------------------- salvar */
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = validateQuoteForm(values);
    setErrors(found);
    setFormError("");
    if (Object.keys(found).length > 0) {
      setFormError("Confira os campos destacados.");
      return;
    }
    setSaving(true);
    try {
      // Equipamentos: na edição, a lista inteira só vai se mudou (ou se o cliente mudou).
      const equipmentPayload = canPickEquipment
        ? equipmentIdsPayload({
            editing: Boolean(quote),
            saved: savedEquipmentIds,
            current: equipmentIds,
            customerChanged: Boolean(quote && quote.customer.id !== values.customerId),
          })
        : undefined;
      const payload = {
        ...quotePayload(values),
        ...(equipmentPayload ? { equipmentIds: equipmentPayload } : {}),
      };
      const saved = quote
        ? await quotesApi.update(quote.id, payload)
        : await quotesApi.create(payload);
      router.push(`/orcamentos/${encodeURIComponent(saved.id)}`);
    } catch (err) {
      // Mesmo formato de erro por campo da OS ("items.0.unitPriceCents").
      const fields = orderFieldErrors(err);
      setErrors(fields);
      setFormError(
        Object.keys(fields).length > 0
          ? "Confira os campos destacados."
          : err instanceof ApiError
            ? err.message
            : "Não foi possível salvar. Tente de novo.",
      );
      setSaving(false);
    }
  }

  const total = draftsTotal(values.items);
  const backHref = quote ? `/orcamentos/${encodeURIComponent(quote.id)}` : "/orcamentos";

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={quote ? `EDITAR · ${quote.code}` : "NOVO ORÇAMENTO"}
        title={quote ? "Editar orçamento" : "Novo orçamento"}
        description="Monte o orçamento para o cliente. Ao aprovar, a OS é criada com estes itens."
      />
      <form className="new-os-layout cad-form" onSubmit={submit} noValidate>
        <section className="panel new-os-form">
          <h2>Dados do orçamento</h2>
          <p className="form-intro">Campos com * são obrigatórios.</p>

          <CustomerPicker
            id="quote-customer"
            value={values.customerId}
            label={customerLabel}
            archived={quote?.customer.id === values.customerId && quote.customer.archived}
            error={errors.customerId}
            onChange={(customer) => {
              // Equipamento é do cliente: trocar de cliente desmarca todos.
              setEquipmentIds((current) =>
                selectionAfterCustomerChange(values.customerId, customer?.id ?? "", current),
              );
              clearErrors((k) => k.startsWith("equipmentIds"));
              set("customerId", customer?.id ?? "");
              setCustomerLabel(customer?.name ?? "");
              const next = addressAfterCustomerPick(values.address, addressSuggestion, customer);
              setAddressSuggestion(next.suggestion);
              if (next.address !== values.address) set("address", next.address);
            }}
          />

          {canPickEquipment && (
            <EquipmentPicker
              id="quote-equipment"
              customerId={values.customerId}
              value={equipmentIds}
              linked={quote?.equipment}
              linkedCustomerId={quote?.customer.id}
              error={equipmentIdsError(errors)}
              onChange={(ids) => {
                setEquipmentIds(ids);
                clearErrors((k) => k.startsWith("equipmentIds"));
              }}
            />
          )}

          <Field
            id="quote-address"
            label="Endereço do atendimento"
            error={errors.address}
            hint="Vem do cadastro do cliente. Pode mudar se o serviço for em outro lugar."
          >
            <input
              {...fieldAria("quote-address", errors.address, "x")}
              className="form-input"
              placeholder="Endereço do cliente"
              maxLength={QUOTE_LIMITS.address}
              value={values.address}
              onChange={(e) => set("address", e.target.value)}
            />
          </Field>

          <ItemsEditor
            items={values.items}
            errors={errors}
            services={activeServices}
            itemsLocked={false}
            hint="Serviços do catálogo entram com o preço sugerido (dá para mudar). Materiais são avulsos."
            onAddService={addServiceItem}
            onAddMaterial={addMaterial}
            onChange={updateItem}
            onRemove={removeItem}
          />

          <Field
            id="quote-notes"
            label="Observações"
            error={errors.notes}
            hint="Vira a descrição da OS quando o orçamento for aprovado."
          >
            <textarea
              {...fieldAria("quote-notes", errors.notes, "x")}
              className="form-input form-textarea"
              placeholder="Condições, prazo, o que está incluso…"
              maxLength={QUOTE_LIMITS.notes}
              value={values.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </Field>

          {formError && <FormError message={formError} />}
          <div className="new-os-actions">
            <Link className="btn-secondary" href={backHref}>
              Cancelar
            </Link>
            <button type="submit" className="btn-primary" disabled={saving}>
              <Save size={16} />{" "}
              {saving ? "Salvando…" : quote ? "Salvar alterações" : "Salvar orçamento"}
            </button>
          </div>
        </section>

        <aside className="panel new-os-summary">
          <div className="summary-icon">
            <FileText size={21} />
          </div>
          <h3>{quote ? `Resumo do ${quote.code}` : "Resumo do orçamento"}</h3>
          <p>Fica em rascunho até você aprovar ou recusar.</p>
          <div className="summary-item">
            <UserRound size={16} />
            <span>{customerLabel || "Cliente não selecionado"}</span>
          </div>
          <div className="summary-item">
            <MapPin size={16} />
            <span>{values.address || "Endereço pendente"}</span>
          </div>
          {equipmentIds.length > 0 && (
            <div className="summary-item">
              <BriefcaseBusiness size={16} />
              <span>
                {equipmentIds.length}{" "}
                {equipmentIds.length === 1 ? "equipamento marcado" : "equipamentos marcados"}
              </span>
            </div>
          )}
          <div className="summary-priority">
            <small>ITENS</small>
            <b>{values.items.length}</b>
          </div>
          <div className="summary-priority">
            <small>TOTAL</small>
            <b className="os-money">{formatMoney(total)}</b>
          </div>
        </aside>
      </form>
    </div>
  );
}
