"use client";

/**
 * Lista de itens (serviços do cadastro e materiais avulsos) usada na OS e no Orçamento:
 * quantidade fracionada ("1,5", até 3 casas), valor unitário em reais e total de cada linha.
 * O total mostrado é só prévia: o servidor recalcula ao salvar.
 */
import { Lock, Package, Plus, Trash2 } from "lucide-react";
import { formatMoney, moneyInput, parseMoneyToCents, quantityInput } from "@/lib/format";
import { type Service } from "@/lib/cadastros";
import {
  draftTotal,
  draftsTotal,
  isDraftPricePending,
  itemEditRules,
  type ItemDraft,
  type OrderFormErrors,
} from "@/lib/ordens";

/**
 * Lista de itens (serviços e materiais) com quantidade, valor e total de cada linha.
 * `itemsLocked` (técnico): só leitura — sem adicionar, remover ou editar; os itens e
 * preços são do orçamento, definidos pela gestão.
 */
export function ItemsEditor({
  items,
  errors,
  services,
  itemsLocked,
  title = "Serviços e materiais",
  optional = false,
  hint = "O valor vem do cadastro do serviço e pode ser ajustado só nesta OS.",
  onAddService,
  onAddMaterial,
  onChange,
  onRemove,
}: {
  items: ItemDraft[];
  errors: OrderFormErrors;
  services: Service[];
  itemsLocked: boolean;
  /** Título do bloco (a moldura é do próprio editor). */
  title?: string;
  /** Mostra "(opcional)" ao lado do título (Nova OS: item não é obrigatório). */
  optional?: boolean;
  /** Texto de ajuda acima da lista (muda entre OS e orçamento). */
  hint?: string;
  onAddService: (serviceId: string) => void;
  onAddMaterial: () => void;
  onChange: (key: string, patch: Partial<ItemDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const rules = itemEditRules({ itemsLocked });
  return (
    <div className="os-items">
      <div className="os-items-head">
        <h3>
          {title}
          {optional && <small className="os-items-optional"> (opcional)</small>}
        </h3>
        <span>
          {itemsLocked ? (
            <>
              <Lock size={12} aria-hidden /> Os itens e preços são do orçamento, definidos pela
              gestão. Precisa mudar algo? Fale com o gestor.
            </>
          ) : (
            hint
          )}
        </span>
      </div>
      {items.length === 0 ? (
        <div className="detail-empty">
          <Package size={18} />{" "}
          {itemsLocked ? "Nenhum item nesta OS." : "Nenhum item. Adicione um serviço ou material."}
        </div>
      ) : !rules.canEdit ? (
        // Técnico: lista só para leitura (nada disso vai na requisição).
        <ul className="os-item-list os-item-list-readonly">
          {items.map((item) => {
            const pending = isDraftPricePending(item);
            const priceCents = parseMoneyToCents(item.price);
            return (
              <li key={item.key} className="os-item-readonly">
                <span className="os-item-tags">
                  <span className={`cad-tag ${item.kind === "MATERIAL" ? "person" : ""}`}>
                    {item.kind === "SERVICE" ? "Serviço" : "Material"}
                  </span>
                  {item.pricePending && <span className="os-price-pending">Preço a definir</span>}
                </span>
                <b className="os-item-readonly-desc">{item.description}</b>
                <span className="os-item-readonly-qty">
                  {item.quantity} ×{" "}
                  {pending ? "a definir" : priceCents === null ? "—" : formatMoney(priceCents)}
                </span>
                <b className="os-item-total os-money">
                  {pending ? "A definir" : formatMoney(draftTotal(item))}
                </b>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="os-item-list">
          {items.map((item, i) => {
            const err = (field: string) => errors[`items.${i}.${field}`];
            // Linha com preço "a definir" (OS antiga, pendente e sem valor digitado).
            const pending = isDraftPricePending(item);
            return (
              <li key={item.key} className="os-item-row">
                <span className="os-item-tags">
                  <span className={`cad-tag ${item.kind === "MATERIAL" ? "person" : ""}`}>
                    {item.kind === "SERVICE" ? "Serviço" : "Material"}
                  </span>
                  {item.pricePending && <span className="os-price-pending">Preço a definir</span>}
                </span>
                <label className="os-item-desc">
                  <span>Descrição</span>
                  <input
                    className="form-input"
                    placeholder="Descrição"
                    maxLength={200}
                    value={item.description}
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
                    onChange={(e) =>
                      onChange(item.key, { quantity: quantityInput(e.target.value) })
                    }
                  />
                  {err("quantity") && <span className="cad-field-error">{err("quantity")}</span>}
                </label>
                <label className="os-item-price">
                  <span>Valor unit. (R$)</span>
                  <input
                    className="form-input"
                    inputMode="decimal"
                    placeholder={item.pricePending ? "A definir" : "0,00"}
                    value={item.price}
                    aria-invalid={err("unitPriceCents") ? true : undefined}
                    onChange={(e) => onChange(item.key, { price: moneyInput(e.target.value) })}
                  />
                  {err("unitPriceCents") && (
                    <span className="cad-field-error">{err("unitPriceCents")}</span>
                  )}
                </label>
                <b className="os-item-total os-money">
                  {pending ? "A definir" : formatMoney(draftTotal(item))}
                </b>
                {rules.canRemove ? (
                  <button
                    type="button"
                    className="icon-btn small os-item-remove"
                    aria-label={`Remover item ${i + 1}`}
                    onClick={() => onRemove(item.key)}
                  >
                    <Trash2 size={16} />
                  </button>
                ) : (
                  <span className="os-item-remove" aria-hidden />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {errors.items && <span className="cad-field-error">{errors.items}</span>}
      <div className="os-items-actions">
        {rules.canAdd && (
          <>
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
                <option value="">Escolher…</option>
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
          </>
        )}
        <b className="os-items-sum">
          Total dos itens: <span className="os-money">{formatMoney(draftsTotal(items))}</span>
        </b>
      </div>
    </div>
  );
}
