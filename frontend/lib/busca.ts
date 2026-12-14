// Regras puras da busca global (barra do topo): caminho da API, grupos na ordem certa,
// navegação por setas e o atalho Ctrl+K / Cmd+K. Sem React, para testar no Vitest.

/** Grupos que a API pode devolver (só os que o usuário tem permissão de ler). */
export type SearchGroupKey =
  | "workOrders"
  | "quotes"
  | "customers"
  | "services"
  | "equipment"
  | "contracts"
  | "tickets"
  // Só na busca do dono da plataforma.
  | "companies"
  | "errors";

/** Um resultado, como vem da API (o formato é o mesmo nas duas buscas). */
export type SearchItem = {
  type:
    | "workOrder"
    | "quote"
    | "customer"
    | "service"
    | "equipment"
    | "contract"
    | "ticket"
    | "company"
    | "systemError";
  id: string;
  /** OS-00012, ORC-00003, EQ-0001, CT-0001, CH-0001; null no que não tem código. */
  code: string | null;
  label: string;
  detail: string;
  /** Tela que abre ao escolher o resultado. */
  href: string;
};

export type SearchResponse = { groups: { key: SearchGroupKey; items: SearchItem[] }[] };

/** Título de cada grupo na lista suspensa. */
export const SEARCH_GROUP_LABELS: Record<SearchGroupKey, string> = {
  workOrders: "Ordens de serviço",
  quotes: "Orçamentos",
  customers: "Clientes",
  services: "Serviços",
  // Fase G: depois de serviços, nesta ordem (a API só manda os que o perfil pode ler).
  equipment: "Equipamentos",
  contracts: "Contratos",
  tickets: "Chamados",
  companies: "Empresas",
  errors: "Erros do sistema",
};

/** Quem está pesquisando: usuário de empresa ou dono da plataforma (igual a session.kind). */
export type SearchScope = "organization" | "platform";

/** Rota da API e textos da barra para cada tipo de acesso. */
export const SEARCH_SCOPES: Record<SearchScope, { api: string; hint: string }> = {
  organization: { api: "/api/v1/search", hint: "Buscar OS, cliente, serviço ou protocolo" },
  platform: { api: "/api/v1/platform/search", hint: "Buscar empresa, responsável ou erro" },
};

/** Mínimo de letras para buscar (igual ao da API). */
export const MIN_SEARCH_LENGTH = 2;
/** Máximo aceito pela API (o campo corta antes). */
export const MAX_SEARCH_LENGTH = 100;
/** Espera depois da última tecla antes de chamar a API. */
export const SEARCH_DEBOUNCE_MS = 250;

/** Caminho da API para o termo, ou null se ainda é curto demais para buscar. */
export function searchPath(term: string, scope: SearchScope = "organization"): string | null {
  const q = term.trim();
  if (q.length < MIN_SEARCH_LENGTH) return null;
  return `${SEARCH_SCOPES[scope].api}?q=${encodeURIComponent(q.slice(0, MAX_SEARCH_LENGTH))}`;
}

/** Grupo pronto para a tela: título e itens, cada item com a posição na lista inteira. */
export type VisibleGroup = {
  key: SearchGroupKey;
  label: string;
  items: (SearchItem & { index: number })[];
};

/**
 * Só os grupos com resultado, na ordem da API, e cada item numerado em sequência
 * (as setas andam por esse número, atravessando os grupos).
 */
export function visibleGroups(response: SearchResponse | undefined): VisibleGroup[] {
  let index = 0;
  const out: VisibleGroup[] = [];
  for (const group of response?.groups ?? []) {
    if (group.items.length === 0) continue;
    out.push({
      key: group.key,
      label: SEARCH_GROUP_LABELS[group.key] ?? group.key,
      items: group.items.map((item) => ({ ...item, index: index++ })),
    });
  }
  return out;
}

/** Total de itens visíveis. */
export function countItems(groups: VisibleGroup[]): number {
  return groups.reduce((sum, g) => sum + g.items.length, 0);
}

/** Item na posição `index` (ou undefined). */
export function itemAt(groups: VisibleGroup[], index: number) {
  for (const g of groups) {
    const found = g.items.find((i) => i.index === index);
    if (found) return found;
  }
  return undefined;
}

/**
 * Próximo item ao apertar seta: dá a volta no fim e no começo. Sem seleção (-1), a seta
 * para baixo vai ao primeiro e a para cima ao último. Lista vazia = -1.
 */
export function moveSelection(current: number, delta: 1 | -1, total: number): number {
  if (total <= 0) return -1;
  if (current < 0) return delta === 1 ? 0 : total - 1;
  return (current + delta + total) % total;
}

/** Ctrl+K (Windows/Linux) ou Cmd+K (Mac) — o atalho que leva o foco para a busca. */
export function isSearchShortcut(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
}
