"use client";

/**
 * Formulário de OS usado em "Nova OS" e em "Editar OS".
 * - Cliente, técnico e serviço vêm da API de cadastros, SÓ com ativos. Na edição, o
 *   cadastro que a OS já tinha aparece mesmo se foi arquivado depois (com o aviso).
 * - Itens: o serviço entra com o preço sugerido do cadastro e o valor pode ser editado.
 *   O total mostrado é só prévia — o servidor recalcula ao salvar.
 * - Técnico com o mesmo horário: aviso antes de salvar (não impede).
 * - Perfil Técnico edita só descrição e itens (os outros campos ficam travados).
 * - Preço: só quem tem `canEditPrices` (gestão) mexe no valor. Para o técnico o valor é
 *   somente leitura e NÃO vai na requisição; material novo dele fica "a definir pela gestão".
 * - Quantidade aceita fração com vírgula ("1,5") e até 3 casas decimais.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  Lock,
  MapPin,
  Package,
  Plus,
  Save,
  Trash2,
  UserRound,
  Wrench,
} from "lucide-react";
import { PageHeader } from "@/components/ui";
import { Field, FormError, fieldAria } from "@/components/cadastros";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  customersApi,
  servicesApi,
  techniciansApi,
  type Customer,
  type Paginated,
  type Service,
  type Technician,
} from "@/lib/cadastros";
import { formatMoney, parseMoneyToCents } from "@/lib/format";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  dateToLocalInput,
  draftTotal,
  draftsTotal,
  formatQuantity,
  formatSchedule,
  isDraftPricePending,
  itemEditRules,
  itemsPayload,
  localInputToDate,
  orderFieldErrors,
  ordersApi,
  validateOrderForm,
  type ItemDraft,
  type ItemKind,
  type OrderFormErrors,
  type OrderFormValues,
  type OrderPayload,
  type ScheduleConflict,
  type WorkOrderDetail,
} from "@/lib/ordens";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

let tempKey = 0;
/** Chave única para linhas novas da lista de itens (não vai para a API). */
const newKey = () => `novo-${++tempKey}`;

/** Centavos -> texto do campo de valor ("250,00"). */
const centsToInput = (cents: number) => formatMoney(cents).replace(/^-?R\$ /, "");

function initialValues(order?: WorkOrderDetail): OrderFormValues {
  return {
    customerId: order?.customer.id ?? "",
    title: order?.title ?? "",
    description: order?.description ?? "",
    priority: order?.priority ?? "MEDIUM",
    address: order?.address ?? "",
    serviceId: order?.service?.id ?? "",
    technicianId: order?.technician?.id ?? "",
    start: dateToLocalInput(order?.scheduledStart ?? null),
    end: dateToLocalInput(order?.scheduledEnd ?? null),
    items: (order?.items ?? []).map((item) => ({
      key: item.id,
      id: item.id,
      kind: item.kind,
      serviceId: item.serviceId,
      description: item.description,
      // Quantidade no formato brasileiro ("1,5"), que o campo aceita de volta.
      quantity: formatQuantity(item.quantity),
      // Preço "a definir": o campo começa vazio (gestão preenche ou deixa pendente).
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
  // Preço travado: na edição vale o que o servidor diz (técnico não mexe em preço). Na
  // criação, quem abre OS é sempre a gestão (o técnico não abre), então fica liberado.
  const priceLocked = editing && !order!.permissions.canEditPrices;

  const [values, setValues] = useState<OrderFormValues>(() => initialValues(order));
  const [errors, setErrors] = useState<OrderFormErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [customerLabel, setCustomerLabel] = useState(order?.customer.name ?? "");

  /** Muda um campo e apaga o erro antigo dele (o aviso some assim que a pessoa corrige). */
  const set = <K extends keyof OrderFormValues>(key: K, value: OrderFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    const errorKey = key === "start" ? "scheduledStart" : key === "end" ? "scheduledEnd" : key;
    setErrors((e) => {
      if (!(errorKey in e)) return e;
      const next = { ...e };
      delete next[errorKey];
      return next;
    });
  };

  // Cadastros ATIVOS para os seletores.
  const services = useApiQuery<Paginated<Service>>(
    servicesApi.listPath({ page: 1, pageSize: 100 }),
  );
  const technicians = useApiQuery<Paginated<Technician>>(
    canAssign ? techniciansApi.listPath({ page: 1, pageSize: 100 }) : null,
  );
  const activeServices = services.data?.data ?? [];
  const activeTechnicians = technicians.data?.data ?? [];

  /* ---------------------------------------------- aviso de conflito de agenda */
  const start = localInputToDate(values.start);
  const end = localInputToDate(values.end);
  const conflictKey =
    values.technicianId && start && end && end > start
      ? `${values.technicianId}|${start.toISOString()}|${end.toISOString()}`
      : "";
  const debouncedConflictKey = useDebouncedValue(conflictKey, 400);
  const [conflicts, setConflicts] = useState<{ key: string; data: ScheduleConflict[] }>({
    key: "",
    data: [],
  });
  useEffect(() => {
    if (!debouncedConflictKey) return;
    const [technicianId, s, e] = debouncedConflictKey.split("|");
    let alive = true;
    ordersApi
      .conflicts({
        technicianId: technicianId!,
        start: new Date(s!),
        end: new Date(e!),
        excludeId: order?.id,
      })
      .then((res) => alive && setConflicts({ key: debouncedConflictKey, data: res.data }))
      .catch(() => alive && setConflicts({ key: debouncedConflictKey, data: [] }));
    return () => {
      alive = false;
    };
  }, [debouncedConflictKey, order?.id]);
  const visibleConflicts = conflicts.key === conflictKey && conflictKey ? conflicts.data : [];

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
  }

  function addMaterial() {
    setValues((v) => ({
      ...v,
      items: [
        ...v.items,
        {
          key: newKey(),
          kind: "MATERIAL" as ItemKind,
          serviceId: null,
          description: "",
          quantity: "1",
          price: "",
          // Sem permissão de preço, o material novo fica "a definir pela gestão".
          pricePending: priceLocked,
        },
      ],
    }));
  }

  const updateItem = (key: string, patch: Partial<ItemDraft>) => {
    const index = values.items.findIndex((item) => item.key === key);
    setValues((v) => ({
      ...v,
      items: v.items.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    }));
    // Apaga os erros desta linha ao editar.
    setErrors((e) =>
      Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith(`items.${index}.`))),
    );
  };

  const removeItem = (key: string) => {
    setValues((v) => ({ ...v, items: v.items.filter((item) => item.key !== key) }));
    // As linhas mudam de posição: os erros antigos dos itens deixam de valer.
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith("items"))));
  };

  /** Escolher o serviço principal numa OS sem itens já coloca o serviço como item. */
  function chooseMainService(serviceId: string) {
    set("serviceId", serviceId);
    if (serviceId && values.items.length === 0) addServiceItem(serviceId);
  }

  /* ---------------------------------------------- salvar */
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const rules = { priceLocked };
    const found = validateOrderForm(values, rules);
    setErrors(found);
    setFormError("");
    if (Object.keys(found).length > 0) {
      setFormError("Confira os campos destacados.");
      return;
    }
    const payload: OrderPayload = restricted
      ? { description: values.description, items: itemsPayload(values.items, rules) }
      : {
          customerId: values.customerId,
          title: values.title.trim(),
          description: values.description,
          priority: values.priority,
          address: values.address,
          serviceId: values.serviceId || null,
          ...(canAssign ? { technicianId: values.technicianId || null } : {}),
          scheduledStart: start ? start.toISOString() : null,
          scheduledEnd: start && end ? end.toISOString() : null,
          items: itemsPayload(values.items, rules),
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

  const total = draftsTotal(values.items);
  // Itens ainda sem preço: o total mostrado não inclui eles.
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
        eyebrow={order ? `EDITAR · ${order.code}` : "ABERTURA DE ATENDIMENTO"}
        title={order ? "Editar Ordem de Serviço" : "Nova Ordem de Serviço"}
        description={
          restricted
            ? "Como técnico, você registra a descrição do serviço e os itens usados."
            : "Preencha os dados essenciais para registrar a solicitação."
        }
      />
      <form className="new-os-layout cad-form" onSubmit={submit} noValidate>
        <section className="panel new-os-form">
          <h2>Dados da solicitação</h2>
          <p className="form-intro">Campos com * são obrigatórios.</p>

          <CustomerPicker
            value={values.customerId}
            label={customerLabel}
            archived={order?.customer.id === values.customerId && order.customer.archived}
            disabled={restricted}
            error={errors.customerId}
            onChange={(customer) => {
              set("customerId", customer?.id ?? "");
              setCustomerLabel(customer?.name ?? "");
              // Endereço do atendimento: sugere o do cliente se ainda estiver vazio.
              if (customer?.address && !values.address) set("address", customer.address);
            }}
          />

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

          <Field id="os-address" label="Endereço do atendimento" error={errors.address}>
            <input
              {...fieldAria("os-address", errors.address)}
              className="form-input"
              placeholder="Endereço do cliente"
              maxLength={300}
              value={values.address}
              disabled={restricted}
              onChange={(e) => set("address", e.target.value)}
            />
          </Field>

          {canAssign && (
            <Field
              id="os-technician"
              label="Técnico responsável"
              error={errors.technicianId}
              hint="O técnico recebe um aviso no sino quando a OS é atribuída a ele."
            >
              <select
                {...fieldAria("os-technician", errors.technicianId)}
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

          <div className="form-two">
            <Field
              id="os-start"
              label="Início do atendimento"
              error={errors.scheduledStart}
              hint="Com data marcada, a OS fica Agendada."
            >
              <input
                {...fieldAria("os-start", errors.scheduledStart, "x")}
                type="datetime-local"
                className="form-input"
                value={values.start}
                disabled={restricted}
                onChange={(e) => set("start", e.target.value)}
              />
            </Field>
            <Field
              id="os-end"
              label="Término previsto"
              error={errors.scheduledEnd}
              hint="Vazio = duração do serviço (ou 1 hora)."
            >
              <input
                {...fieldAria("os-end", errors.scheduledEnd, "x")}
                type="datetime-local"
                className="form-input"
                value={values.end}
                min={values.start || undefined}
                disabled={restricted || !values.start}
                onChange={(e) => set("end", e.target.value)}
              />
            </Field>
          </div>

          {visibleConflicts.length > 0 && (
            <div className="cad-notice warning" role="alert">
              <AlertTriangle size={15} aria-hidden /> <b>Conflito de horário:</b>{" "}
              {technicianName ?? "o técnico"} já tem{" "}
              {visibleConflicts.map((c, i) => (
                <span key={c.id}>
                  {i > 0 && ", "}
                  <Link href={`/os/${encodeURIComponent(c.id)}`} target="_blank">
                    {c.code}
                  </Link>{" "}
                  ({formatSchedule(c.scheduledStart, c.scheduledEnd)})
                </span>
              ))}
              . Você pode salvar assim mesmo.
            </div>
          )}

          <OrderItemsEditor
            items={values.items}
            errors={errors}
            services={activeServices}
            priceLocked={priceLocked}
            onAddService={addServiceItem}
            onAddMaterial={addMaterial}
            onChange={updateItem}
            onRemove={removeItem}
          />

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
          <div className="summary-item">
            <CalendarClock size={16} />
            <span>
              {start
                ? formatSchedule(start.toISOString(), end ? end.toISOString() : null)
                : "Sem data marcada"}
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

/* -------------------------------------------------------------------------------------- */

/** Busca de cliente: digita e escolhe na lista (só clientes ativos). */
function CustomerPicker({
  value,
  label,
  archived,
  disabled,
  error,
  onChange,
}: {
  value: string;
  label: string;
  archived: boolean;
  disabled: boolean;
  error?: string;
  onChange: (customer: Customer | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const search = useDebouncedValue(query.trim(), 250);
  const results = useApiQuery<Paginated<Customer>>(
    open ? customersApi.listPath({ page: 1, pageSize: 8, search }) : null,
  );
  const boxRef = useRef<HTMLDivElement>(null);

  // Fecha a lista ao clicar fora.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const options = useMemo(() => results.data?.data ?? [], [results.data]);

  if (value && !open) {
    return (
      <Field id="os-customer" label="Cliente *" error={error}>
        <div className="os-picked">
          <b id="os-customer">
            {label}
            {archived && <span className="os-archived-tag">arquivado</span>}
          </b>
          {!disabled && (
            <button
              type="button"
              className="cad-act"
              onClick={() => {
                setQuery("");
                setOpen(true);
              }}
            >
              Trocar
            </button>
          )}
        </div>
      </Field>
    );
  }

  return (
    <Field id="os-customer" label="Cliente *" error={error}>
      <div className="os-picker" ref={boxRef}>
        <input
          {...fieldAria("os-customer", error)}
          className="form-input"
          placeholder="Digite o nome, CPF/CNPJ ou telefone do cliente"
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls="os-customer-options"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
        />
        {open && (
          <ul className="os-picker-list" id="os-customer-options" role="listbox">
            {results.error && <li className="muted">{results.error.message}</li>}
            {!results.error && !results.data && <li className="muted">Buscando…</li>}
            {results.data && options.length === 0 && (
              <li className="muted">
                Nenhum cliente ativo encontrado.{" "}
                <Link href="/clientes/novo" target="_blank">
                  Cadastrar cliente
                </Link>
              </li>
            )}
            {options.map((c) => (
              <li key={c.id} role="option" aria-selected={c.id === value}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(c);
                    setOpen(false);
                  }}
                >
                  <b>{c.name}</b>
                  <small>{[c.city, c.address].filter(Boolean).join(" · ") || "—"}</small>
                </button>
              </li>
            ))}
            {value && (
              <li>
                <button type="button" className="muted" onClick={() => setOpen(false)}>
                  Manter {label}
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
    </Field>
  );
}

/** Lista de itens (serviços e materiais) com quantidade, valor e total de cada linha. */
function OrderItemsEditor({
  items,
  errors,
  services,
  priceLocked,
  onAddService,
  onAddMaterial,
  onChange,
  onRemove,
}: {
  items: ItemDraft[];
  errors: OrderFormErrors;
  services: Service[];
  /** Quem edita não pode mexer em preço (técnico): valor só para leitura. */
  priceLocked: boolean;
  onAddService: (serviceId: string) => void;
  onAddMaterial: () => void;
  onChange: (key: string, patch: Partial<ItemDraft>) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <div className="os-items">
      <div className="os-items-head">
        <h3>Serviços e materiais</h3>
        <span>
          {priceLocked
            ? "Os preços são definidos pela gestão. Material novo fica com preço a definir; itens já com preço só a gestão remove ou renomeia."
            : "O valor vem do cadastro do serviço e pode ser ajustado só nesta OS."}
        </span>
      </div>
      {items.length === 0 ? (
        <div className="detail-empty">
          <Package size={18} /> Nenhum item. Adicione um serviço ou material.
        </div>
      ) : (
        <ul className="os-item-list">
          {items.map((item, i) => {
            const err = (field: string) => errors[`items.${i}.${field}`];
            // Linha com preço "a definir" (pendente e sem valor digitado).
            const pending = isDraftPricePending(item);
            const priceCents = parseMoneyToCents(item.price);
            // Técnico: item já com preço não sai nem muda o nome; serviço novo usa o nome do cadastro.
            const lock = itemEditRules(item, { priceLocked });
            return (
              <li key={item.key} className="os-item-row">
                <span className="os-item-tags">
                  <span className={`cad-tag ${item.kind === "MATERIAL" ? "person" : ""}`}>
                    {item.kind === "SERVICE" ? "Serviço" : "Material"}
                  </span>
                  {item.pricePending && <span className="os-price-pending">Preço a definir</span>}
                </span>
                <label className="os-item-desc">
                  <span className="sr-only">Descrição do item {i + 1}</span>
                  <input
                    className="form-input"
                    placeholder="Descrição"
                    maxLength={200}
                    value={item.description}
                    readOnly={lock.descriptionLocked}
                    title={
                      lock.descriptionLocked ? "Só a gestão muda a descrição deste item" : undefined
                    }
                    aria-invalid={err("description") ? true : undefined}
                    onChange={(e) => onChange(item.key, { description: e.target.value })}
                  />
                  {err("description") && (
                    <span className="cad-field-error">{err("description")}</span>
                  )}
                </label>
                <label className="os-item-qty">
                  <span>Qtd.</span>
                  {/* "decimal": teclado numérico com vírgula no celular (aceita 1,5). */}
                  <input
                    className="form-input"
                    inputMode="decimal"
                    placeholder="1"
                    value={item.quantity}
                    aria-invalid={err("quantity") ? true : undefined}
                    onChange={(e) => onChange(item.key, { quantity: e.target.value })}
                  />
                  {err("quantity") && <span className="cad-field-error">{err("quantity")}</span>}
                </label>
                {priceLocked ? (
                  // Técnico: o valor aparece, mas não é campo (o servidor decide o preço).
                  <div className="os-item-price">
                    <span>Valor unit.</span>
                    <b className={pending ? "os-price-locked pending" : "os-price-locked os-money"}>
                      {pending
                        ? "Preço a definir pela gestão"
                        : priceCents === null
                          ? "—"
                          : formatMoney(priceCents)}
                    </b>
                  </div>
                ) : (
                  <label className="os-item-price">
                    <span>Valor unit. (R$)</span>
                    <input
                      className="form-input"
                      inputMode="decimal"
                      placeholder={item.pricePending ? "A definir" : "0,00"}
                      value={item.price}
                      aria-invalid={err("unitPriceCents") ? true : undefined}
                      onChange={(e) => onChange(item.key, { price: e.target.value })}
                    />
                    {err("unitPriceCents") && (
                      <span className="cad-field-error">{err("unitPriceCents")}</span>
                    )}
                  </label>
                )}
                <b className="os-item-total os-money">
                  {pending ? "A definir" : formatMoney(draftTotal(item))}
                </b>
                {lock.canRemove ? (
                  <button
                    type="button"
                    className="icon-btn small os-item-remove"
                    aria-label={`Remover item ${i + 1}`}
                    onClick={() => onRemove(item.key)}
                  >
                    <Trash2 size={16} />
                  </button>
                ) : (
                  // Mantém a coluna alinhada sem o botão de remover.
                  <span
                    className="os-item-remove os-item-locked"
                    title="Só a gestão remove este item"
                  >
                    <Lock size={14} aria-label="Item travado" />
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {errors.items && <span className="cad-field-error">{errors.items}</span>}
      <div className="os-items-actions">
        <label className="cad-select-label">
          <Plus size={14} aria-hidden /> Serviço
          <select
            className="cad-select"
            value=""
            aria-label="Adicionar serviço"
            onChange={(e) => {
              if (e.target.value) onAddService(e.target.value);
            }}
          >
            <option value="">Escolher serviço…</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {formatMoney(s.basePriceCents)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-secondary" onClick={onAddMaterial}>
          <Plus size={15} /> Material
        </button>
        <b className="os-items-sum">
          Total: <span className="os-money">{formatMoney(draftsTotal(items))}</span>
        </b>
      </div>
    </div>
  );
}
