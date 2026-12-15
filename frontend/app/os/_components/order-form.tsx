"use client";

/**
 * Formulário de OS usado em "Nova OS" e em "Editar OS".
 * - Cliente rápido: digita o nome, escolhe a sugestão e o endereço vem do cadastro (dá para
 *   mudar). Técnico e serviço vêm da API de cadastros, SÓ com ativos. Na edição, o cadastro
 *   que a OS já tinha aparece mesmo se foi arquivado depois (com o aviso).
 * - Sem horário (Fase F): a OS tem só uma data opcional ("Data do atendimento").
 * - Itens: o serviço entra com o preço sugerido do cadastro e o valor pode ser editado.
 *   O total mostrado é só prévia — o servidor recalcula ao salvar.
 * - "Nova OS" direta é para urgência: a gestão abre a OS já aprovada. Os itens são
 *   opcionais (podem entrar depois). Sem valor a pagar, a condição de pagamento não é
 *   oferecida nem enviada. O caminho normal é Orçamentos -> Aprovar (que cria a OS sozinho).
 * - Perfil Técnico edita só a descrição. Os itens são da gestão em qualquer OS: para o
 *   técnico a lista é só leitura e NÃO vai na requisição.
 * - OS antiga com orçamento em rascunho: não dá para marcar data. Com o orçamento aprovado,
 *   a gestão muda os itens informando o "Motivo da alteração (aditivo)".
 * - Quantidade aceita fração com vírgula ("1,5") e até 3 casas decimais.
 * - Equipamentos (Fase G): depois do cliente, os equipamentos ativos dele aparecem como
 *   caixas marcáveis (opcional). Trocar de cliente limpa a seleção. O técnico não mexe.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  BriefcaseBusiness,
  CalendarDays,
  FileText,
  MapPin,
  Save,
  UserRound,
  Wrench,
} from "lucide-react";
import { PageHeader } from "@/components/ui";
import { Field, FormError, fieldAria } from "@/components/cadastros";
import { CustomerPicker } from "@/components/customer-picker";
import { EquipmentPicker } from "@/components/equipamentos";
import { ItemsEditor } from "@/components/items-editor";
import { PaymentTermsPicker } from "@/components/payment-terms";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  addressAfterCustomerPick,
  servicesApi,
  techniciansApi,
  type Paginated,
  type Service,
  type Technician,
} from "@/lib/cadastros";
import {
  equipmentIdsError,
  equipmentIdsPayload,
  selectionAfterCustomerChange,
} from "@/lib/equipamentos";
import { formatMoney } from "@/lib/format";
import { defaultTermsDraft, termsFromDraft, type TermsDraft } from "@/lib/financeiro";
import {
  ITEMS_CHANGE_REASON_MAX,
  PRIORITIES,
  PRIORITY_LABELS,
  draftsTotal,
  formatDay,
  hasPayableTotal,
  formatQuantity,
  isDraftPricePending,
  itemsChanged,
  itemsPayload,
  orderDayInput,
  orderFieldErrors,
  ordersApi,
  validateItemsChangeReason,
  validateOrderForm,
  type ItemDraft,
  type OrderFormErrors,
  type OrderFormValues,
  type OrderPayload,
  type WorkOrderDetail,
} from "@/lib/ordens";
import { useApiQuery } from "@/lib/use-api";

let tempKey = 0;
/** Chave única para linhas novas da lista de itens (não vai para a API). */
const newKey = () => `novo-${++tempKey}`;

/** Centavos -> texto do campo de valor ("250,00"). */
const centsToInput = (cents: number) => formatMoney(cents).replace(/^-?R\$\s/, "");

function initialValues(order?: WorkOrderDetail): OrderFormValues {
  return {
    customerId: order?.customer.id ?? "",
    title: order?.title ?? "",
    description: order?.description ?? "",
    priority: order?.priority ?? "MEDIUM",
    address: order?.address ?? "",
    serviceId: order?.service?.id ?? "",
    technicianId: order?.technician?.id ?? "",
    date: order ? orderDayInput(order) : "",
    items: (order?.items ?? []).map((item) => ({
      key: item.id,
      id: item.id,
      kind: item.kind,
      serviceId: item.serviceId,
      description: item.description,
      // Quantidade no formato brasileiro ("1,5"), que o campo aceita de volta.
      quantity: formatQuantity(item.quantity),
      // Preço "a definir" (OS antiga): o campo começa vazio.
      price: item.pricePending ? "" : centsToInput(item.unitPriceCents),
      pricePending: item.pricePending,
    })),
  };
}

export function OrderForm({ order }: { order?: WorkOrderDetail }) {
  const router = useRouter();
  const { can } = useAuth();
  const editing = Boolean(order);
  // Na edição, o servidor diz o que este usuário pode mudar; na criação vale a permissão.
  const restricted = editing && !order!.permissions.canEditAll;
  const canAssign = order ? order.permissions.canAssign : can("work-orders:assign");
  // Itens travados: na edição vale o que o servidor diz (técnico não mexe nos itens). Na
  // criação, quem abre OS é sempre a gestão, então fica liberado.
  const itemsLocked = editing && !order!.permissions.canEditItems;

  const [values, setValues] = useState<OrderFormValues>(() => initialValues(order));
  const [errors, setErrors] = useState<OrderFormErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [customerLabel, setCustomerLabel] = useState(order?.customer.name ?? "");
  // Endereço que a tela preencheu sozinha (para saber se a pessoa já mexeu nele).
  const [addressSuggestion, setAddressSuggestion] = useState("");
  // Motivo da alteração dos itens de um orçamento já aprovado (aditivo).
  const [changeReason, setChangeReason] = useState("");
  // Condição de pagamento (Fase H): só na Nova OS; na OS salva, troca no bloco Pagamento.
  const [termsDraft, setTermsDraft] = useState<TermsDraft>(() => defaultTermsDraft());
  // Equipamentos marcados (na edição, já vêm os da OS, inclusive arquivado já ligado).
  const savedEquipmentIds = order?.equipment.map((e) => e.id) ?? [];
  const [equipmentIds, setEquipmentIds] = useState<string[]>(savedEquipmentIds);
  // Só a gestão com acesso a equipamentos escolhe (o técnico nunca manda a lista).
  const canPickEquipment = !restricted && can("equipment:read");

  // OS antiga com orçamento em rascunho: sem data até aprovar.
  const scheduleBlocked = editing && order!.quoteStatus === "DRAFT";
  // Itens mudaram em relação ao gravado? (na criação, tudo é novo)
  const changedItems = !itemsLocked && (!order || itemsChanged(values.items, order.items));
  // Orçamento aprovado + itens mudados: o motivo (aditivo) é obrigatório.
  const needsReason = Boolean(order?.permissions.itemsChangeNeedsReason) && changedItems;

  /** Apaga os erros cujas chaves passam no filtro (o aviso some quando a pessoa corrige). */
  const clearErrors = (match: (key: string) => boolean) =>
    setErrors((e) => {
      const keys = Object.keys(e).filter(match);
      if (keys.length === 0) return e;
      const next = { ...e };
      for (const key of keys) delete next[key];
      return next;
    });

  /** Muda um campo e apaga o erro antigo dele. */
  const set = <K extends keyof OrderFormValues>(key: K, value: OrderFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    const errorKey = key === "date" ? "scheduledDate" : key;
    clearErrors((k) => k === errorKey);
  };

  // Cadastros ATIVOS para os seletores.
  // Técnico (campos travados) não tem acesso ao catálogo de serviços: não pede (daria 403).
  const services = useApiQuery<Paginated<Service>>(
    restricted ? null : servicesApi.listPath({ page: 1, pageSize: 100 }),
  );
  const technicians = useApiQuery<Paginated<Technician>>(
    canAssign ? techniciansApi.listPath({ page: 1, pageSize: 100 }) : null,
  );
  const activeServices = services.data?.data ?? [];
  const activeTechnicians = technicians.data?.data ?? [];

  const total = draftsTotal(values.items);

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
    // As linhas mudam de posição: os erros antigos dos itens deixam de valer.
    clearErrors((k) => k.startsWith("items"));
  };

  /** Escolher o serviço principal numa OS sem itens já coloca o serviço como item. */
  function chooseMainService(serviceId: string) {
    set("serviceId", serviceId);
    if (serviceId && values.items.length === 0) addServiceItem(serviceId);
  }

  /* ---------------------------------------------- salvar */
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = validateOrderForm(values, {
      itemsLocked,
      scheduleBlocked,
    });
    if (needsReason) {
      const problem = validateItemsChangeReason(changeReason);
      if (problem) found.itemsChangeReason = problem;
    }
    // Condição de pagamento: só na Nova OS e só quando há valor a pagar.
    const terms =
      editing || !hasPayableTotal(draftsTotal(values.items))
        ? null
        : termsFromDraft(termsDraft, draftsTotal(values.items));
    if (terms && !terms.ok) found.paymentTerms = terms.message;
    setErrors(found);
    setFormError("");
    if (Object.keys(found).length > 0) {
      setFormError("Confira os campos destacados.");
      return;
    }
    // Itens só vão quando quem edita pode mexer neles E mudaram (o técnico nunca manda).
    const items = changedItems ? { items: itemsPayload(values.items) } : {};
    // Data: na edição só vai se mudou (OS antiga com hora continua igual se ninguém mexer).
    const dateChanged = !order || values.date !== orderDayInput(order);
    // Equipamentos: na edição, a lista inteira só vai se mudou (ou se o cliente mudou).
    const equipmentPayload = canPickEquipment
      ? equipmentIdsPayload({
          editing,
          saved: savedEquipmentIds,
          current: equipmentIds,
          customerChanged: Boolean(order && order.customer.id !== values.customerId),
        })
      : undefined;
    const payload: OrderPayload = restricted
      ? { description: values.description, ...items }
      : {
          customerId: values.customerId,
          title: values.title.trim(),
          description: values.description,
          priority: values.priority,
          address: values.address,
          serviceId: values.serviceId || null,
          ...(canAssign ? { technicianId: values.technicianId || null } : {}),
          ...(dateChanged ? { scheduledDate: values.date || null } : {}),
          ...items,
          ...(needsReason ? { itemsChangeReason: changeReason.trim() } : {}),
          ...(equipmentPayload ? { equipmentIds: equipmentPayload } : {}),
          ...(terms?.ok ? { paymentTerms: terms.terms } : {}),
        };
    setSaving(true);
    try {
      const saved = order
        ? await ordersApi.update(order.id, payload)
        : await ordersApi.create(payload);
      router.push(`/os/${encodeURIComponent(saved.id)}`);
    } catch (err) {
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

  // Itens ainda sem preço (OS antiga): o total mostrado não inclui eles.
  const pendingCount = values.items.filter(isDraftPricePending).length;
  const backHref = order ? `/os/${encodeURIComponent(order.id)}` : "/os";
  const technicianName =
    activeTechnicians.find((t) => t.id === values.technicianId)?.name ??
    (order?.technician?.id === values.technicianId ? order?.technician?.name : undefined);
  const serviceName =
    activeServices.find((s) => s.id === values.serviceId)?.name ??
    (order?.service?.id === values.serviceId ? order?.service?.name : undefined);

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={order ? `EDITAR · ${order.code}` : "ABERTURA DIRETA"}
        title={order ? "Editar Ordem de Serviço" : "Nova Ordem de Serviço"}
        description={
          restricted
            ? "Como técnico, você registra a descrição do serviço. Os itens e preços são do orçamento, definidos pela gestão."
            : order
              ? "Altere os dados da OS. A data é opcional e não tem horário."
              : "Para urgências: a OS já nasce aprovada. No dia a dia, comece por um orçamento."
        }
      />
      {!editing && (
        <div className="cad-notice info os-quote-tip">
          <FileText size={15} aria-hidden /> O cliente ainda vai decidir?{" "}
          <Link href="/orcamentos/novo">Crie um orçamento</Link> — ao aprovar, a OS é criada sozinha
          com os mesmos itens.
        </div>
      )}
      <form className="new-os-layout cad-form" onSubmit={submit} noValidate>
        <section className="panel new-os-form">
          <h2>Dados da solicitação</h2>
          <p className="form-intro">Campos com * são obrigatórios.</p>

          <CustomerPicker
            id="os-customer"
            value={values.customerId}
            label={customerLabel}
            archived={order?.customer.id === values.customerId && order.customer.archived}
            disabled={restricted}
            error={errors.customerId}
            onChange={(customer) => {
              // Equipamento é do cliente: trocar de cliente desmarca todos.
              setEquipmentIds((current) =>
                selectionAfterCustomerChange(values.customerId, customer?.id ?? "", current),
              );
              clearErrors((k) => k.startsWith("equipmentIds"));
              set("customerId", customer?.id ?? "");
              setCustomerLabel(customer?.name ?? "");
              // Endereço: vem do cadastro, a menos que a pessoa já tenha digitado outro.
              const next = addressAfterCustomerPick(values.address, addressSuggestion, customer);
              setAddressSuggestion(next.suggestion);
              if (next.address !== values.address) set("address", next.address);
            }}
          />

          {canPickEquipment && (
            <EquipmentPicker
              id="os-equipment"
              customerId={values.customerId}
              value={equipmentIds}
              linked={order?.equipment}
              linkedCustomerId={order?.customer.id}
              error={equipmentIdsError(errors)}
              onChange={(ids) => {
                setEquipmentIds(ids);
                clearErrors((k) => k.startsWith("equipmentIds"));
              }}
            />
          )}

          <Field id="os-title" label="Resumo do problema *" error={errors.title}>
            <input
              {...fieldAria("os-title", errors.title)}
              className="form-input"
              placeholder="Ex.: ar-condicionado pingando na sala de reunião"
              maxLength={120}
              value={values.title}
              disabled={restricted}
              onChange={(e) => set("title", e.target.value)}
            />
          </Field>

          <Field id="os-description" label="Descrição / observações" error={errors.description}>
            <textarea
              {...fieldAria("os-description", errors.description)}
              className="form-input form-textarea"
              placeholder="Detalhes do pedido, o que foi feito, orientações ao cliente…"
              maxLength={2000}
              value={values.description}
              onChange={(e) => set("description", e.target.value)}
            />
          </Field>

          <div className="form-two">
            <Field id="os-service" label="Serviço principal" error={errors.serviceId}>
              <select
                {...fieldAria("os-service", errors.serviceId)}
                className="form-input"
                value={values.serviceId}
                disabled={restricted}
                onChange={(e) => chooseMainService(e.target.value)}
              >
                <option value="">Sem serviço definido</option>
                {order?.service?.archived && (
                  <option value={order.service.id}>{order.service.name} (arquivado)</option>
                )}
                {/* Técnico não recebe o catálogo: mostra só o serviço que a OS já tem. */}
                {restricted && order?.service && !order.service.archived && (
                  <option value={order.service.id}>{order.service.name}</option>
                )}
                {activeServices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {formatMoney(s.basePriceCents)}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="os-priority" label="Prioridade">
              <select
                id="os-priority"
                className="form-input"
                value={values.priority}
                disabled={restricted}
                onChange={(e) => set("priority", e.target.value as OrderFormValues["priority"])}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field
            id="os-address"
            label="Endereço do atendimento"
            error={errors.address}
            hint="Vem do cadastro do cliente. Pode mudar se o serviço for em outro lugar."
          >
            <input
              {...fieldAria("os-address", errors.address, "x")}
              className="form-input"
              placeholder="Endereço do cliente"
              maxLength={300}
              value={values.address}
              disabled={restricted}
              onChange={(e) => set("address", e.target.value)}
            />
          </Field>

          <div className="form-two">
            {canAssign && (
              <Field
                id="os-technician"
                label="Técnico responsável"
                error={errors.technicianId}
                hint="O técnico recebe um aviso no sino quando a OS é atribuída a ele."
              >
                <select
                  {...fieldAria("os-technician", errors.technicianId, "x")}
                  className="form-input"
                  value={values.technicianId}
                  disabled={restricted}
                  onChange={(e) => set("technicianId", e.target.value)}
                >
                  <option value="">Sem técnico (atribuir depois)</option>
                  {order?.technician?.archived && (
                    <option value={order.technician.id}>{order.technician.name} (arquivado)</option>
                  )}
                  {activeTechnicians.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.specialty ? ` · ${t.specialty}` : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field
              id="os-date"
              label="Data do atendimento (opcional)"
              error={errors.scheduledDate}
              hint={
                scheduleBlocked
                  ? "Orçamento em rascunho: aprove o orçamento para marcar a data."
                  : "Só o dia, sem horário. Com data, a OS aparece na Agenda."
              }
            >
              <input
                {...fieldAria("os-date", errors.scheduledDate, "x")}
                type="date"
                className="form-input"
                value={values.date}
                min="2000-01-01"
                max="2100-12-31"
                // Em rascunho não marca data; se já houver data, dá para apagar.
                disabled={restricted || (scheduleBlocked && !values.date)}
                onChange={(e) => set("date", e.target.value)}
              />
            </Field>
          </div>

          <ItemsEditor
            items={values.items}
            errors={errors}
            services={activeServices}
            itemsLocked={itemsLocked}
            optional={!editing}
            hint={
              editing
                ? undefined
                : "O que será feito e usado. Pode incluir depois. O valor vem do cadastro do serviço e pode ser ajustado só nesta OS."
            }
            onAddService={addServiceItem}
            onAddMaterial={addMaterial}
            onChange={updateItem}
            onRemove={removeItem}
          />

          {/* Nova OS: bloco próprio de pagamento (a OS direta nasce aprovada e já gera as
              parcelas). Sem valor, só um aviso. Na edição, a condição se troca na OS salva. */}
          {!editing && (
            <section className="os-pay-block" aria-labelledby="os-pay-title">
              <h3 id="os-pay-title">Pagamento</h3>
              {hasPayableTotal(total) ? (
                <>
                  <p>Como o cliente vai pagar o total de {formatMoney(total)}.</p>
                  <PaymentTermsPicker
                    id="os-terms"
                    draft={termsDraft}
                    totalCents={total}
                    error={errors.paymentTerms}
                    onChange={(next) => {
                      setTermsDraft(next);
                      clearErrors((k) => k === "paymentTerms");
                    }}
                  />
                </>
              ) : (
                <p>
                  O pagamento é definido quando houver valor. Inclua itens com preço acima, ou
                  depois, em Pagamento na própria OS (Trocar condição).
                </p>
              )}
            </section>
          )}
          {editing && !itemsLocked && order!.items.length === 0 && values.items.length > 0 && (
            <div className="cad-notice info">
              A condição de pagamento é definida depois de salvar, em Pagamento na própria OS
              (Trocar condição).
            </div>
          )}

          {/* Orçamento aprovado e itens mudados: o motivo do aditivo é obrigatório. Também
              aparece se o servidor pedir o motivo (itens que ele considerou diferentes). */}
          {(needsReason || errors.itemsChangeReason) && (
            <Field
              id="os-items-reason"
              label="Motivo da alteração (aditivo) *"
              error={errors.itemsChangeReason}
              hint="O orçamento já foi aprovado. O motivo fica no histórico da OS, com o total antes e depois."
            >
              <textarea
                {...fieldAria("os-items-reason", errors.itemsChangeReason, "x")}
                className="form-input form-textarea"
                placeholder="Ex.: cliente pediu a troca de mais uma peça…"
                maxLength={ITEMS_CHANGE_REASON_MAX * 2}
                value={changeReason}
                onChange={(e) => {
                  setChangeReason(e.target.value);
                  clearErrors((k) => k === "itemsChangeReason");
                }}
              />
            </Field>
          )}

          {formError && <FormError message={formError} />}
          <div className="new-os-actions">
            <Link className="btn-secondary" href={backHref}>
              Cancelar
            </Link>
            <button type="submit" className="btn-primary" disabled={saving}>
              <Save size={16} /> {saving ? "Salvando…" : order ? "Salvar alterações" : "Salvar OS"}
            </button>
          </div>
        </section>

        <aside className="panel new-os-summary">
          <div className="summary-icon">
            <Wrench size={21} />
          </div>
          <h3>{order ? `Resumo da ${order.code}` : "Resumo da nova OS"}</h3>
          <p>Confira os dados antes de salvar.</p>
          <div className="summary-item">
            <UserRound size={16} />
            <span>{customerLabel || "Cliente não selecionado"}</span>
          </div>
          <div className="summary-item">
            <Wrench size={16} />
            <span>{serviceName ?? "Serviço não definido"}</span>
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
          <div className="summary-item">
            <CalendarDays size={16} />
            <span>
              {values.date ? formatDay(values.date) : "Sem data marcada"}
              {technicianName ? ` · ${technicianName}` : ""}
            </span>
          </div>
          <div className="summary-priority">
            <small>PRIORIDADE</small>
            <b>{PRIORITY_LABELS[values.priority]}</b>
          </div>
          <div className="summary-priority">
            <small>TOTAL PREVISTO</small>
            <b className="os-money">{formatMoney(total)}</b>
            {pendingCount > 0 && (
              <span className="os-price-pending-note">
                + {pendingCount} {pendingCount === 1 ? "item" : "itens"} com preço a definir
              </span>
            )}
          </div>
        </aside>
      </form>
    </div>
  );
}
