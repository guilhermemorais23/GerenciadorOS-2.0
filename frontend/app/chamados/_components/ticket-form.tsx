"use client";

/**
 * Registro rápido do chamado (novo) e edição (enquanto está em aberto).
 * Pensado para registrar em segundos, inclusive no celular:
 * - quem pediu: o "cliente rápido" (sugere pelo nome e já traz o endereço) ou, se ainda não é
 *   cliente, nome e telefone avulsos;
 * - descrição; urgência (padrão Normal) e canal (padrão Telefone) em botões grandes;
 * - equipamento do cliente (opcional; só para quem tem equipment:read).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Save, UserPlus, Users } from "lucide-react";
import { CustomerPicker } from "@/components/customer-picker";
import { Field, FormError, fieldAria } from "@/components/cadastros";
import { PageHeader } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { addressAfterCustomerPick, fieldErrorsFromApi, type Paginated } from "@/lib/cadastros";
import {
  CHANNELS,
  CHANNEL_LABELS,
  EMPTY_TICKET_FORM,
  TICKET_LIMITS,
  URGENCIES,
  URGENCY_LABELS,
  customerEquipmentPath,
  equipmentLabel,
  ticketFormValues,
  ticketPayload,
  ticketsApi,
  validateTicketForm,
  type TicketDetail,
  type TicketEquipment,
  type TicketFormErrors,
  type TicketFormValues,
} from "@/lib/chamados";
import { maskPhone } from "@/lib/format";
import { useApiQuery } from "@/lib/use-api";

export function TicketForm({ ticket }: { ticket?: TicketDetail }) {
  const router = useRouter();
  const { can } = useAuth();
  const canSeeEquipment = can("equipment:read");
  const editing = Boolean(ticket);

  const [values, setValues] = useState<TicketFormValues>(() =>
    ticket ? ticketFormValues(ticket) : EMPTY_TICKET_FORM,
  );
  // "cliente" = escolhe do cadastro; "avulso" = digita nome e telefone de quem ainda não é cliente.
  const [mode, setMode] = useState<"cliente" | "avulso">(() =>
    ticket && !ticket.customerId ? "avulso" : "cliente",
  );
  const [customerLabel, setCustomerLabel] = useState(ticket?.customer?.name ?? "");
  const [addressSuggestion, setAddressSuggestion] = useState(ticket?.address ?? "");
  const [errors, setErrors] = useState<TicketFormErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  // Equipamentos do cliente escolhido (só quem pode ver equipamentos).
  const customerId = mode === "cliente" ? values.customerId : "";
  const equipment = useApiQuery<Paginated<TicketEquipment>>(
    canSeeEquipment && customerId ? customerEquipmentPath(customerId) : null,
  );
  const equipmentOptions = customerId ? (equipment.data?.data ?? []) : [];

  /** Atualiza um campo e apaga o erro dele (a pessoa já está corrigindo). */
  function set<K extends keyof TicketFormValues>(field: K, value: TicketFormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function switchMode(next: "cliente" | "avulso") {
    setMode(next);
    setErrors({});
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    // No modo avulso o cliente não vai; no modo cliente o nome avulso não vai.
    const effective: TicketFormValues =
      mode === "avulso"
        ? { ...values, customerId: "", equipmentId: "" }
        : { ...values, contactName: "", contactPhone: "" };
    const found = validateTicketForm(effective);
    // No modo cliente, a mensagem fala só do cliente (o nome avulso está escondido).
    if (mode === "cliente" && found.customerId) found.customerId = "Escolha o cliente.";
    if (mode === "avulso" && found.customerId) {
      found.contactName = "Digite o nome de quem pediu.";
      delete found.customerId;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFormError("Confira os campos destacados.");
      return;
    }
    setSaving(true);
    try {
      const saved = ticket
        ? await ticketsApi.update(ticket.id, ticketPayload(effective, "edit"))
        : await ticketsApi.create(ticketPayload(effective, "create"));
      router.push(`/chamados/${encodeURIComponent(saved.id)}`);
    } catch (err) {
      setSaving(false);
      const fields = fieldErrorsFromApi(err) as TicketFormErrors;
      setErrors(fields);
      setFormError(
        Object.keys(fields).length > 0
          ? "Confira os campos destacados."
          : err instanceof ApiError
            ? err.message
            : "Não foi possível salvar. Tente de novo.",
      );
    }
  }

  const backHref = ticket ? `/chamados/${encodeURIComponent(ticket.id)}` : "/chamados";

  return (
    <div className="os-page">
      <PageHeader
        eyebrow={ticket ? `EDITAR · ${ticket.code}` : "NOVO CHAMADO"}
        title={ticket ? "Editar chamado" : "Novo chamado"}
        description={
          editing
            ? "Ajuste os dados enquanto o chamado está em aberto."
            : "Registre o pedido agora; o orçamento ou a OS vêm depois."
        }
      />
      <form className="panel cad-form ticket-form" onSubmit={submit} noValidate>
        <div className="ticket-who" role="group" aria-label="Quem pediu">
          <button
            type="button"
            className={mode === "cliente" ? "chosen" : ""}
            aria-pressed={mode === "cliente"}
            onClick={() => switchMode("cliente")}
          >
            <Users size={17} aria-hidden /> Cliente cadastrado
          </button>
          <button
            type="button"
            className={mode === "avulso" ? "chosen" : ""}
            aria-pressed={mode === "avulso"}
            onClick={() => switchMode("avulso")}
          >
            <UserPlus size={17} aria-hidden /> Ainda não é cliente
          </button>
        </div>

        {mode === "cliente" ? (
          <CustomerPicker
            id="ticket-customer"
            value={values.customerId}
            label={customerLabel}
            archived={Boolean(
              ticket?.customer?.archivedAt && ticket.customer.id === values.customerId,
            )}
            error={errors.customerId}
            onChange={(customer) => {
              set("customerId", customer?.id ?? "");
              setCustomerLabel(customer?.name ?? "");
              // Equipamento é do cliente anterior: sai ao trocar.
              set("equipmentId", "");
              const next = addressAfterCustomerPick(values.address, addressSuggestion, customer);
              setAddressSuggestion(next.suggestion);
              if (next.address !== values.address) set("address", next.address);
            }}
          />
        ) : (
          <div className="client-form-grid">
            <Field id="ticket-name" label="Nome de quem pediu *" error={errors.contactName}>
              <input
                {...fieldAria("ticket-name", errors.contactName)}
                className="form-input"
                autoComplete="off"
                maxLength={TICKET_LIMITS.contactName}
                placeholder="Ex.: Dona Maria (padaria)"
                value={values.contactName}
                onChange={(e) => set("contactName", e.target.value)}
              />
            </Field>
            <Field
              id="ticket-phone"
              label="Telefone"
              error={errors.contactPhone}
              hint="Com DDD. Opcional."
            >
              <input
                {...fieldAria("ticket-phone", errors.contactPhone, "x")}
                className="form-input"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                placeholder="(11) 98888-1234"
                value={values.contactPhone}
                onChange={(e) => set("contactPhone", maskPhone(e.target.value))}
              />
            </Field>
          </div>
        )}

        <Field id="ticket-description" label="O que precisa? *" error={errors.description}>
          <textarea
            {...fieldAria("ticket-description", errors.description)}
            className="form-input form-textarea"
            maxLength={TICKET_LIMITS.description}
            placeholder="Ex.: ar-condicionado da sala pingando desde ontem"
            value={values.description}
            onChange={(e) => set("description", e.target.value)}
          />
        </Field>

        <div className="client-form-field">
          <span className="cad-label" id="ticket-urgency-label">
            Urgência
          </span>
          <div className="ticket-choices" role="group" aria-labelledby="ticket-urgency-label">
            {URGENCIES.map((u) => (
              <button
                key={u}
                type="button"
                className={`urgency-${u.toLowerCase()} ${values.urgency === u ? "chosen" : ""}`}
                aria-pressed={values.urgency === u}
                onClick={() => set("urgency", u)}
              >
                {URGENCY_LABELS[u]}
              </button>
            ))}
          </div>
        </div>

        <div className="client-form-field">
          <span className="cad-label" id="ticket-channel-label">
            Canal
          </span>
          <div
            className="ticket-choices channels"
            role="group"
            aria-labelledby="ticket-channel-label"
          >
            {CHANNELS.map((c) => (
              <button
                key={c}
                type="button"
                className={values.channel === c ? "chosen" : ""}
                aria-pressed={values.channel === c}
                onClick={() => set("channel", c)}
              >
                {CHANNEL_LABELS[c]}
              </button>
            ))}
          </div>
        </div>

        {mode === "cliente" && canSeeEquipment && values.customerId && (
          <Field
            id="ticket-equipment"
            label="Equipamento (opcional)"
            error={errors.equipmentId}
            hint={
              equipment.error
                ? equipment.error.message
                : equipment.data && equipmentOptions.length === 0
                  ? "Este cliente não tem equipamento cadastrado."
                  : "Qual aparelho do cliente está com problema."
            }
          >
            <select
              {...fieldAria("ticket-equipment", errors.equipmentId, "x")}
              className="form-input"
              value={values.equipmentId}
              disabled={!equipment.data && !equipment.error}
              onChange={(e) => set("equipmentId", e.target.value)}
            >
              <option value="">Sem equipamento</option>
              {/* Equipamento já ligado que não está mais na lista (ex.: arquivado). */}
              {ticket?.equipment &&
                ticket.equipment.id === values.equipmentId &&
                !equipmentOptions.some((e) => e.id === values.equipmentId) && (
                  <option value={ticket.equipment.id}>{equipmentLabel(ticket.equipment)}</option>
                )}
              {equipmentOptions.map((e) => (
                <option key={e.id} value={e.id}>
                  {equipmentLabel(e)}
                  {e.location ? ` · ${e.location}` : ""}
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field
          id="ticket-address"
          label="Endereço"
          error={errors.address}
          hint={
            mode === "cliente"
              ? "Vem do cadastro do cliente. Pode mudar se for em outro lugar."
              : "Opcional."
          }
        >
          <input
            {...fieldAria("ticket-address", errors.address, "x")}
            className="form-input"
            maxLength={TICKET_LIMITS.address}
            placeholder="Rua, número, bairro"
            value={values.address}
            onChange={(e) => set("address", e.target.value)}
          />
        </Field>

        {formError && <FormError message={formError} />}
        <div className="new-os-actions">
          <Link className="btn-secondary" href={backHref}>
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={saving}>
            <Save size={16} aria-hidden />{" "}
            {saving ? "Salvando…" : editing ? "Salvar alterações" : "Registrar chamado"}
          </button>
        </div>
      </form>
    </div>
  );
}
