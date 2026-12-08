"use client";

/**
 * Peças de tela dos equipamentos usadas fora do cadastro (Fase G):
 * - EquipmentPicker: depois de escolher o cliente, mostra os equipamentos ativos dele como
 *   caixas marcáveis (OS, orçamento e contrato). Opcional e compacto; trocar de cliente
 *   limpa a seleção (quem chama usa selectionAfterCustomerChange de lib/equipamentos.ts).
 * - EquipmentPanel: bloco "Equipamentos" do detalhe da OS, do orçamento e do contrato.
 */
import Link from "next/link";
import { useState } from "react";
import { BriefcaseBusiness, Check, Loader2, RefreshCw } from "lucide-react";
import { Panel } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import {
  EQUIPMENT_LIMITS,
  customerEquipmentPath,
  equipmentDetails,
  equipmentOptions,
  newEquipmentHref,
  toggleEquipment,
  type Equipment,
  type EquipmentRef,
  type Paginated,
} from "@/lib/equipamentos";
import { useApiQuery } from "@/lib/use-api";

export function EquipmentPicker({
  id,
  customerId,
  value,
  onChange,
  linked = [],
  linkedCustomerId,
  error,
  disabled = false,
  label = "Equipamentos atendidos (opcional)",
}: {
  /** Id base (o grupo e as mensagens apontam para ele). */
  id: string;
  /** Cliente escolhido no formulário. Sem cliente, o seletor não aparece. */
  customerId: string;
  /** Ids marcados. */
  value: string[];
  onChange: (ids: string[]) => void;
  /** Na edição: os equipamentos que o registro já tinha (podem estar arquivados). */
  linked?: EquipmentRef[];
  /** Cliente do registro gravado (os "linked" só valem enquanto o cliente for o mesmo). */
  linkedCustomerId?: string;
  /** Erro do servidor ("equipmentIds"). */
  error?: string;
  disabled?: boolean;
  label?: string;
}) {
  const { can } = useAuth();
  const canRead = can("equipment:read");
  const canWrite = can("equipment:write");
  // Mensagem do limite (aparece ao tentar marcar o 21º e some ao desmarcar).
  const [limitError, setLimitError] = useState("");
  const list = useApiQuery<Paginated<Equipment>>(
    canRead && customerId ? customerEquipmentPath(customerId) : null,
  );

  if (!canRead || !customerId) return null;

  const options = equipmentOptions(
    list.data?.data.filter((e) => e.customer.id === customerId) ?? [],
    linked,
    linkedCustomerId === customerId,
  );
  const loaded = list.data !== undefined && !list.loading;
  const message = error || limitError;

  function toggle(equipmentId: string) {
    const next = toggleEquipment(value, equipmentId);
    setLimitError(next.error ?? "");
    if (!next.error) onChange(next.selected);
  }

  return (
    <div className="client-form-field eq-picker">
      <span className="cad-label eq-picker-label" id={`${id}-label`}>
        {label}
      </span>
      {list.error ? (
        <p className="eq-picker-line" role="alert">
          Não foi possível carregar os equipamentos.{" "}
          <button type="button" className="eq-link-button" onClick={list.reload}>
            <RefreshCw size={13} aria-hidden /> Tentar de novo
          </button>
        </p>
      ) : !loaded && options.length === 0 ? (
        <p className="eq-picker-line" role="status">
          <Loader2 size={14} className="spin" aria-hidden /> Carregando equipamentos…
        </p>
      ) : options.length === 0 ? (
        <p className="eq-picker-line">
          Nenhum equipamento cadastrado para este cliente
          {canWrite && (
            <>
              {" · "}
              {/* Abre em outra aba para não perder o que já foi preenchido aqui. */}
              <Link href={newEquipmentHref(customerId)} target="_blank">
                Cadastrar
              </Link>
              {" · "}
              <button type="button" className="eq-link-button" onClick={list.reload}>
                Atualizar
              </button>
            </>
          )}
        </p>
      ) : (
        <>
          <div
            className="eq-chips"
            role="group"
            aria-labelledby={`${id}-label`}
            aria-describedby={message ? `${id}-error` : `${id}-hint`}
          >
            {options.map((equipment) => {
              const on = value.includes(equipment.id);
              const details = equipmentDetails(equipment);
              return (
                <button
                  key={equipment.id}
                  type="button"
                  className={`eq-chip ${on ? "on" : ""}`}
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() => toggle(equipment.id)}
                >
                  <span className="eq-chip-box" aria-hidden>
                    {on && <Check size={13} />}
                  </span>
                  <span className="eq-chip-text">
                    <b>
                      {equipment.code} · {equipment.name}
                      {equipment.archivedAt && <span className="os-archived-tag">arquivado</span>}
                    </b>
                    {details && <small>{details}</small>}
                  </span>
                </button>
              );
            })}
          </div>
          {message ? (
            <span className="cad-field-error" id={`${id}-error`} role="alert">
              {message}
            </span>
          ) : (
            <span className="cad-field-hint" id={`${id}-hint`}>
              {value.length > 0
                ? `${value.length} de até ${EQUIPMENT_LIMITS.maxLinks} marcados.`
                : "Marque os equipamentos deste atendimento (opcional)."}
            </span>
          )}
        </>
      )}
    </div>
  );
}

/** Bloco "Equipamentos" do detalhe. Some quando a lista está vazia. */
export function EquipmentPanel({
  items,
  title = "Equipamentos",
}: {
  items: EquipmentRef[];
  title?: string;
}) {
  const { can } = useAuth();
  if (items.length === 0) return null;
  const canOpen = can("equipment:read");
  return (
    <Panel>
      <div className="detail-panel-title">
        <h2>{title}</h2>
        <span className="detail-muted">
          {items.length} {items.length === 1 ? "equipamento" : "equipamentos"}
        </span>
      </div>
      <ul className="eq-list">
        {items.map((equipment) => {
          const details = equipmentDetails(equipment, { location: false });
          const name = (
            <>
              <span className="eq-code">{equipment.code}</span> {equipment.name}
            </>
          );
          return (
            <li key={equipment.id}>
              <BriefcaseBusiness size={16} aria-hidden className="eq-list-icon" />
              <div>
                <b>
                  {canOpen ? (
                    <Link href={`/equipamentos/${encodeURIComponent(equipment.id)}`}>{name}</Link>
                  ) : (
                    name
                  )}
                  {equipment.archivedAt && <span className="os-archived-tag">arquivado</span>}
                </b>
                {details && <small>{details}</small>}
                {equipment.location && <small>Local: {equipment.location}</small>}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
