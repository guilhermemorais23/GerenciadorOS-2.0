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
  | "tickets";

/** Um resultado, como vem de GET /api/v1/search?q=. */
export type SearchItem = {
  type: "workOrder" | "quote" | "customer" | "service" | "equipment" | "contract" | "ticket";
  id: string;
  /** OS-00012, ORC-00003, EQ-0001, CT-0001, CH-0001; null em cliente e serviço. */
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
};

/** Mínimo de letras para buscar (igual ao da API). */
export const MIN_SEARCH_LENGTH = 2;
/** Máximo aceito pela API (o campo corta antes). */
export const MAX_SEARCH_LENGTH = 100;
/** Espera depois da última tecla antes de chamar a API. */
export const SEARCH_DEBOUNCE_MS = 250;

/** Caminho da API para o termo, ou null se ainda é curto demais para buscar. */
export function searchPath(term: string): string | null {
  const q = term.trim();
  if (q.length < MIN_SEARCH_LENGTH) return null;
  return `/api/v1/search?q=${encodeURIComponent(q.slice(0, MAX_SEARCH_LENGTH))}`;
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
