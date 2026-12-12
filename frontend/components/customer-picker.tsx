"use client";

/**
 * Cliente rápido (Orçamento e Nova OS): a pessoa digita o começo do nome (ou CPF/CNPJ,
 * telefone) e as sugestões aparecem na hora; escolhendo, a tela preenche o endereço
 * (ver addressAfterCustomerPick em lib/cadastros.ts). Só clientes ativos.
 * Teclado: setas sobem/descem, Enter escolhe, Esc fecha. No celular, cada sugestão é um
 * botão grande (fácil de tocar).
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Field, fieldAria } from "@/components/cadastros";
import { customerAddress, customersApi, type Customer, type Paginated } from "@/lib/cadastros";
import { formatPhone } from "@/lib/format";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

export function CustomerPicker({
  id,
  value,
  label,
  archived = false,
  disabled = false,
  error,
  fieldLabel = "Cliente *",
  hint = "Digite o nome: o endereço vem junto.",
  onChange,
}: {
  /** Id do campo (o erro e o rótulo apontam para ele). */
  id: string;
  value: string;
  label: string;
  archived?: boolean;
  disabled?: boolean;
  error?: string;
  /** Rótulo e dica do campo (num filtro, o cliente não é obrigatório). */
  fieldLabel?: string;
  hint?: string;
  onChange: (customer: Customer | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // Busca curta (150 ms): a sugestão aparece quase enquanto a pessoa digita.
  const search = useDebouncedValue(query.trim(), 150);
  const results = useApiQuery<Paginated<Customer>>(
    open ? customersApi.listPath({ page: 1, pageSize: 8, search }) : null,
  );
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = `${id}-options`;

  // Fecha a lista ao tocar/clicar fora.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const options = useMemo(() => results.data?.data ?? [], [results.data]);
  // A opção destacada nunca passa do fim da lista (a lista muda a cada letra).
  const highlighted = options.length ? Math.min(active, options.length - 1) : -1;

  function choose(customer: Customer) {
    onChange(customer);
    setOpen(false);
    setQuery("");
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((n) => Math.min(n + 1, Math.max(options.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((n) => Math.max(n - 1, 0));
    } else if (event.key === "Enter" && open && highlighted >= 0) {
      // Enter escolhe a sugestão destacada (e não envia o formulário).
      event.preventDefault();
      choose(options[highlighted]!);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  if (value && !open) {
    return (
      <Field id={id} label={fieldLabel} error={error}>
        <div className="os-picked">
          <b id={id}>
            {label}
            {archived && <span className="os-archived-tag">arquivado</span>}
          </b>
          {!disabled && (
            <button
              type="button"
              className="cad-act"
              onClick={() => {
                setQuery("");
                setActive(0);
                setOpen(true);
                // Já abre com o teclado no celular.
                requestAnimationFrame(() => inputRef.current?.focus());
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
    <Field id={id} label={fieldLabel} error={error} hint={hint || undefined}>
      <div className="os-picker" ref={boxRef}>
        <input
          {...fieldAria(id, error, "x")}
          ref={inputRef}
          className="form-input"
          placeholder="Nome, CPF/CNPJ ou telefone do cliente"
          autoComplete="off"
          enterKeyHint="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={highlighted >= 0 && open ? `${listId}-${highlighted}` : undefined}
          value={query}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
        />
        {open && (
          <ul className="os-picker-list" id={listId} role="listbox">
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
            {options.map((c, index) => {
              const address = customerAddress(c);
              return (
                <li
                  key={c.id}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === highlighted}
                  className={index === highlighted ? "active" : undefined}
                >
                  <button
                    type="button"
                    // Escolhe no toque/clique sem perder o foco antes (pointerdown fecharia).
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => choose(c)}
                  >
                    <b>{c.name}</b>
                    <small>
                      {[address, c.phone ? formatPhone(c.phone) : null]
                        .filter(Boolean)
                        .join(" · ") || "Sem endereço cadastrado"}
                    </small>
                  </button>
                </li>
              );
            })}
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
