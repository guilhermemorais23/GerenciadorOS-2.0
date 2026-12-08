"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import {
  BriefcaseBusiness,
  ClipboardList,
  FileSignature,
  FileText,
  Headset,
  Loader2,
  Search,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";
import {
  countItems,
  isSearchShortcut,
  itemAt,
  MAX_SEARCH_LENGTH,
  MIN_SEARCH_LENGTH,
  moveSelection,
  SEARCH_DEBOUNCE_MS,
  searchPath,
  visibleGroups,
  type SearchItem,
  type SearchResponse,
} from "@/lib/busca";

/** Ícone de cada tipo de resultado. */
const TYPE_ICONS: Record<SearchItem["type"], typeof Search> = {
  workOrder: ClipboardList,
  quote: FileText,
  customer: Users,
  service: Wrench,
  // Mesmos ícones do menu lateral (Equipamentos e Contratos); chamado = atendimento.
  equipment: BriefcaseBusiness,
  contract: FileSignature,
  ticket: Headset,
};

/**
 * Busca global da barra do topo: OS, orçamentos, clientes, serviços, equipamentos,
 * contratos, chamados e protocolo do PDF.
 * - chama a API só depois que a pessoa para de digitar (250 ms) e com 2+ letras;
 * - lista suspensa agrupada, com setas, Enter (abre) e Esc (fecha);
 * - Ctrl+K / Cmd+K leva o foco para cá de qualquer tela; clique fora fecha.
 * O que aparece já vem filtrado pela API (empresa e permissões de quem está logado).
 * `enabled` falso (dono da plataforma): mostra a caixa desligada, como antes.
 */
export function GlobalSearch({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  // Item marcado pelas setas, guardado junto do caminho da busca: quando a busca muda,
  // a marcação volta sozinha para "nenhum" (sem setState dentro de efeito).
  const [selection, setSelection] = useState<{ path: string | null; index: number }>({
    path: null,
    index: -1,
  });

  const debounced = useDebouncedValue(term, SEARCH_DEBOUNCE_MS);
  const path = enabled && open ? searchPath(debounced) : null;
  const query = useApiQuery<SearchResponse>(path);
  const typed = term.trim();
  // "Buscando": esperando a pausa na digitação ou a resposta da API.
  const waiting = searchPath(term) !== null && (searchPath(term) !== path || query.loading);
  const groups = path ? visibleGroups(query.data) : [];
  const total = countItems(groups);
  const active = selection.path === path ? selection.index : -1;

  // Ctrl+K / Cmd+K em qualquer tela: foca a busca e seleciona o texto já digitado.
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!isSearchShortcut(e)) return;
      // Sem isto o Edge/Chrome abre a busca da barra de endereço.
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
      setOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled]);

  // Fecha a lista ao clicar (ou tocar) fora da busca.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
    };
  }, [open]);

  if (!enabled) {
    return (
      <div className="searchbox" title="Busca disponível dentro das empresas">
        <Search size={18} />
        <input placeholder="Buscar OS, cliente, serviço ou protocolo..." disabled />
        <kbd>Ctrl K</kbd>
      </div>
    );
  }

  /** Abre a tela do resultado e limpa a busca. */
  const go = (item: SearchItem) => {
    setOpen(false);
    setTerm("");
    inputRef.current?.blur();
    router.push(item.href);
  };

  /** Marca um item e rola a lista até ele (setas). */
  const select = (index: number) => {
    setSelection({ path, index });
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      select(moveSelection(active, e.key === "ArrowDown" ? 1 : -1, total));
    } else if (e.key === "Enter") {
      // Enter sem nada marcado abre o primeiro resultado.
      const item = itemAt(groups, active < 0 ? 0 : active);
      if (item && !waiting) {
        e.preventDefault();
        go(item);
      }
    } else if (e.key === "Escape") {
      // 1º Esc fecha a lista; com ela fechada, tira o foco da busca.
      if (open) setOpen(false);
      else inputRef.current?.blur();
    }
  };

  const showPanel = open && typed.length > 0;

  return (
    <div className="global-search" ref={wrapRef}>
      <div className="searchbox">
        <Search size={18} />
        <input
          ref={inputRef}
          type="search"
          value={term}
          maxLength={MAX_SEARCH_LENGTH}
          placeholder="Buscar OS, cliente, serviço ou protocolo..."
          aria-label="Buscar OS, cliente, serviço ou protocolo"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setTerm(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {term ? (
          <button
            type="button"
            className="search-clear"
            aria-label="Limpar busca"
            onClick={() => {
              setTerm("");
              inputRef.current?.focus();
            }}
          >
            <X size={15} />
          </button>
        ) : (
          <kbd>Ctrl K</kbd>
        )}
      </div>
      {showPanel && (
        <div className="search-panel" id={listId} role="listbox" aria-label="Resultados da busca">
          {typed.length < MIN_SEARCH_LENGTH ? (
            <p className="search-status">Digite pelo menos {MIN_SEARCH_LENGTH} letras.</p>
          ) : query.error && !waiting ? (
            <p className="search-status search-error" role="alert">
              Não foi possível buscar agora. {query.error.message}{" "}
              <button type="button" onClick={query.reload}>
                Tentar de novo
              </button>
            </p>
          ) : total === 0 ? (
            <p className="search-status" role="status">
              {waiting ? (
                <>
                  <Loader2 size={14} className="spin" /> Buscando...
                </>
              ) : (
                <>Nada encontrado para &ldquo;{typed}&rdquo;.</>
              )}
            </p>
          ) : (
            <>
              {waiting && (
                <p className="search-status search-status-inline" role="status">
                  <Loader2 size={14} className="spin" /> Buscando...
                </p>
              )}
              {groups.map((group) => (
                <div className="search-group" key={group.key} role="group" aria-label={group.label}>
                  <div className="search-group-label">{group.label}</div>
                  {group.items.map((item) => {
                    const Icon = TYPE_ICONS[item.type] ?? Search;
                    return (
                      <div
                        key={`${item.type}-${item.id}`}
                        id={`${listId}-${item.index}`}
                        role="option"
                        aria-selected={item.index === active}
                        className={`search-item ${item.index === active ? "active" : ""}`}
                        // mousedown evita que o input perca o foco antes do clique contar.
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setSelection({ path, index: item.index })}
                        onClick={() => go(item)}
                      >
                        <Icon size={16} className="search-item-icon" />
                        <span className="search-item-text">
                          <b>
                            {item.code && <span className="search-item-code">{item.code}</span>}
                            {item.label}
                          </b>
                          {item.detail && <small>{item.detail}</small>}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
