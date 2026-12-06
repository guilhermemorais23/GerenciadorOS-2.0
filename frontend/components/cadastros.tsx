"use client";

/**
 * Peças de tela compartilhadas pelos cadastros (Clientes, Técnicos e Serviços):
 * filtros da lista, estados (carregando/erro/vazia), paginação, ações da linha,
 * campo de formulário com erro, avisos e a área de arquivar.
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Loader2, Lock, RefreshCw, Search } from "lucide-react";
import type { ApiError } from "@/lib/api";
import { OTHER_OPTION, type Conflict, type ListStatus } from "@/lib/cadastros";

/* ---------------------------------- Lista ---------------------------------- */

/** Barra de filtros: busca + filtros específicos (children) + Ativos/Arquivados. */
export function ListFilters({
  search,
  onSearch,
  placeholder,
  status,
  onStatus,
  children,
}: {
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  status: ListStatus;
  onStatus: (value: ListStatus) => void;
  children?: ReactNode;
}) {
  return (
    <div className="cad-filters">
      <label className="searchbox">
        <Search size={16} aria-hidden />
        <input
          type="search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={placeholder}
          aria-label="Buscar"
        />
      </label>
      {children}
      <label className="cad-select-label">
        Mostrar
        <select
          className="cad-select"
          value={status}
          onChange={(e) => onStatus(e.target.value as ListStatus)}
        >
          <option value="active">Ativos</option>
          <option value="archived">Arquivados</option>
        </select>
      </label>
    </div>
  );
}

/** Chips de filtro de escolha única (ex.: Todos / Empresas / Pessoas). */
export function FilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="cad-chips" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`cad-chip ${value === option.value ? "on" : ""}`}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Select de filtro com opção "Todas" (valor vazio). Usado para especialidade e categoria. */
export function SelectFilter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  // Se o filtro escolhido sumiu da lista (ex.: último serviço da categoria foi arquivado),
  // ele continua aparecendo para a pessoa conseguir voltar para "Todas".
  const all = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <label className="cad-select-label">
      {label}
      <select className="cad-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Todas</option>
        {all.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Decide o que mostrar no lugar da tabela: carregando, erro (com "Tentar de novo"),
 * lista vazia de primeiro acesso, arquivados vazio ou busca sem resultado.
 * Quando há dados, mostra a tabela (children) — um pouco apagada se estiver recarregando.
 */
export function ListState({
  loading,
  error,
  onRetry,
  total,
  filtered,
  status,
  noun,
  firstTime,
  children,
}: {
  loading: boolean;
  error: ApiError | undefined;
  onRetry: () => void;
  /** Total da última resposta; undefined = ainda não chegou nenhuma. */
  total: number | undefined;
  /** Há busca ou filtro ativo. */
  filtered: boolean;
  status: ListStatus;
  /** Plural em minúsculas: "clientes", "técnicos", "serviços". */
  noun: string;
  /** Mensagem + botão do primeiro acesso (lista ativa vazia, sem filtro). */
  firstTime: ReactNode;
  children: ReactNode;
}) {
  if (error) {
    return (
      <div className="cad-state" role="alert">
        <b>Não foi possível carregar os {noun}.</b>
        <p>{error.message}</p>
        <button type="button" className="btn-secondary" onClick={onRetry}>
          <RefreshCw size={15} /> Tentar de novo
        </button>
      </div>
    );
  }
  if (total === undefined) {
    return (
      <div className="cad-state" role="status">
        <Loader2 size={22} className="spin" />
        <span>Carregando {noun}…</span>
      </div>
    );
  }
  if (total === 0) {
    return (
      <div className={`cad-state ${loading ? "cad-loading-overlay" : ""}`} role="status">
        {filtered ? (
          <>
            <b>Nenhum resultado.</b>
            <p>Nenhum dos {noun} combina com a busca ou o filtro. Tente outras palavras.</p>
          </>
        ) : status === "archived" ? (
          <b>Não há {noun} arquivados.</b>
        ) : (
          firstTime
        )}
      </div>
    );
  }
  return (
    <div className={loading ? "cad-loading-overlay" : undefined} aria-busy={loading}>
      {children}
    </div>
  );
}

/** Rodapé da lista: "Mostrando X de Y" + Anterior/Próxima. */
export function Pagination({
  shown,
  total,
  page,
  totalPages,
  noun,
  onPage,
}: {
  shown: number;
  total: number;
  page: number;
  totalPages: number;
  noun: string;
  onPage: (page: number) => void;
}) {
  return (
    <div className="cad-pagination">
      <span>
        Mostrando {shown} de {total} {noun}
        {totalPages > 1 && ` · página ${page} de ${totalPages}`}
      </span>
      {totalPages > 1 && (
        <div>
          <button
            type="button"
            className="cad-act"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            Anterior
          </button>
          <button
            type="button"
            className="cad-act"
            disabled={page >= totalPages}
            onClick={() => onPage(page + 1)}
          >
            Próxima
          </button>
        </div>
      )}
    </div>
  );
}

/** Ações da linha: Editar + Arquivar (ou Desarquivar na lista de arquivados). */
export function RowActions({
  editHref,
  archived,
  busy,
  onToggleArchive,
}: {
  editHref: string;
  archived: boolean;
  busy: boolean;
  onToggleArchive: () => void;
}) {
  return (
    <div className="cad-row-actions">
      <Link className="cad-act" href={editHref}>
        Editar
      </Link>
      <button type="button" className="cad-act" disabled={busy} onClick={onToggleArchive}>
        {busy ? "Aguarde…" : archived ? "Desarquivar" : "Arquivar"}
      </button>
    </div>
  );
}

/* -------------------------------- Formulário -------------------------------- */

/** Campo do formulário: rótulo, controle, dica e erro (o erro fica embaixo do campo). */
export function Field({
  id,
  label,
  error,
  hint,
  wide,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`client-form-field ${wide ? "wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <span className="cad-field-error" id={`${id}-error`} role="alert">
          {error}
        </span>
      ) : (
        hint && (
          <span className="cad-field-hint" id={`${id}-hint`}>
            {hint}
          </span>
        )
      )}
    </div>
  );
}

/** Atributos de acessibilidade para ligar o campo à mensagem de erro/dica do Field. */
export function fieldAria(id: string, error?: string, hint?: string) {
  return {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : hint ? `${id}-hint` : undefined,
  } as const;
}

/**
 * Select com opções prontas + "Outra…", que abre um campo para digitar (especialidade do
 * técnico, categoria do serviço). `value` é sempre o texto final que vai para a API.
 */
export function OptionWithOther({
  id,
  label,
  options,
  value,
  onChange,
  error,
  hint,
  emptyLabel,
  maxLength,
}: {
  id: string;
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  /** Texto da opção vazia (ex.: "Não informada", "Escolha…"). */
  emptyLabel: string;
  maxLength: number;
}) {
  // "Outra…" escolhida: começa ligada quando o valor salvo não está entre as opções prontas.
  const [other, setOther] = useState(() => value !== "" && !options.includes(value));
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <select
        {...fieldAria(id, error, hint)}
        className="form-input"
        value={other ? OTHER_OPTION : value}
        onChange={(e) => {
          const chosen = e.target.value;
          setOther(chosen === OTHER_OPTION);
          onChange(chosen === OTHER_OPTION ? "" : chosen);
        }}
      >
        <option value="">{emptyLabel}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
        <option value={OTHER_OPTION}>Outra…</option>
      </select>
      {other && (
        <input
          className="form-input"
          aria-label={`${label} (digite)`}
          placeholder="Digite aqui"
          maxLength={maxLength}
          value={value}
          autoFocus
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

/** Aviso de erro geral do formulário (erro do servidor que não é de um campo). */
export function FormError({ message }: { message: string }) {
  return (
    <div className="cad-notice danger" role="alert">
      {message}
    </div>
  );
}

/** 409: já existe um cadastro com o mesmo documento/nome — mostra o link para abrir o existente. */
export function ConflictNotice({
  conflict,
  what,
  href,
}: {
  conflict: Conflict;
  /** Ex.: "um cliente com este CNPJ", "um serviço com este nome". */
  what: string;
  href: string;
}) {
  return (
    <div className="cad-notice danger" role="alert">
      <b>
        Já existe {what}
        {conflict.archived ? " (arquivado)" : ""}:
      </b>{" "}
      {conflict.name} <Link href={href}>Abrir cadastro</Link>
      {conflict.archived && (
        <div>Ele está arquivado. Abra o cadastro e desarquive para usá-lo de novo.</div>
      )}
    </div>
  );
}

/** Mostrado nas rotas de novo/editar para quem só tem permissão de consulta. */
export function ReadOnlyNotice({ listHref, noun }: { listHref: string; noun: string }) {
  return (
    <div className="access-denied">
      <Lock size={26} />
      <h1>Somente consulta</h1>
      <p>
        Seu perfil pode ver os {noun}, mas não cadastrar nem alterar. Fale com o administrador da
        empresa se precisar.
      </p>
      <Link className="btn-secondary" href={listHref}>
        Voltar para a lista
      </Link>
    </div>
  );
}

/** Carregando / erro ao abrir um cadastro para edição (ex.: 404 "não encontrado"). */
export function LoadState({
  error,
  onRetry,
  listHref,
}: {
  error: ApiError | undefined;
  onRetry: () => void;
  listHref: string;
}) {
  if (!error) {
    return (
      <div className="cad-state" role="status">
        <Loader2 size={22} className="spin" />
        <span>Carregando…</span>
      </div>
    );
  }
  return (
    <section className="panel cad-state" role="alert">
      <b>{error.message}</b>
      <div className="cad-chips">
        {error.status !== 404 && (
          <button type="button" className="btn-secondary" onClick={onRetry}>
            <RefreshCw size={15} /> Tentar de novo
          </button>
        )}
        <Link className="btn-secondary" href={listHref}>
          Voltar para a lista
        </Link>
      </div>
    </section>
  );
}

/**
 * Área no fim da edição para arquivar/desarquivar, com confirmação na própria tela
 * (botão "Sim, arquivar") em vez de janela do navegador — funciona melhor no celular.
 */
export function ArchiveZone({
  archived,
  noun,
  description,
  busy,
  onConfirm,
}: {
  archived: boolean;
  /** Ex.: "cliente", "técnico", "serviço". */
  noun: string;
  description: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const action = archived ? "Desarquivar" : "Arquivar";
  return (
    <section className="panel cad-archive-zone">
      <div>
        <b>
          {action} {noun}
        </b>
        <p>
          {archived
            ? `Este ${noun} está arquivado. Desarquivar faz ele voltar para as listas.`
            : description}
        </p>
      </div>
      {confirming ? (
        <div className="cad-confirm">
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => setConfirming(false)}
          >
            Cancelar
          </button>
          <button
            type="button"
            className={`btn-danger ${archived ? "" : "solid"}`}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "Aguarde…" : `Sim, ${action.toLowerCase()}`}
          </button>
        </div>
      ) : (
        <button type="button" className="btn-danger" onClick={() => setConfirming(true)}>
          {action} {noun}
        </button>
      )}
    </section>
  );
}
