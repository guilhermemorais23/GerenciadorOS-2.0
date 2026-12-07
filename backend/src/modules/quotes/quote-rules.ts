// Regras puras do Orçamento (Fase F), sem banco: situações, quem decide, número exibido,
// título da OS gerada e o resumo do que mudou numa edição (vai para o histórico).
// O frontend espelha o que precisa em frontend/lib/orcamentos.ts.
import { MANAGEMENT_ROLES } from "../work-orders/work-order-rules.js";

/**
 * Situações do orçamento:
 * - DRAFT (rascunho): a gestão cria e edita à vontade;
 * - APPROVED (aprovado): virou OS (criada na hora, com os itens copiados e fixos);
 * - REJECTED (recusado): o cliente não quis (motivo opcional).
 * Aprovado e recusado são finais: não voltam a rascunho nem mudam mais.
 */
export const QUOTE_STATUSES = ["DRAFT", "APPROVED", "REJECTED"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** Tipos de linha do histórico do orçamento. */
export type QuoteEventType = "CREATED" | "UPDATED" | "APPROVED" | "REJECTED";

/** Formato exibido: 7 -> "ORC-00007" (sequência própria, separada da OS). */
export function formatQuoteNumber(number: number): string {
  return `ORC-${String(number).padStart(5, "0")}`;
}

/** Só o rascunho é editável. */
export function isQuoteEditable(status: string): boolean {
  return status === "DRAFT";
}

/** Aprovar ou recusar: só a gestão (dono, administrador, gestor) e só em rascunho. */
export function canDecideQuote(role: string, status: string): boolean {
  return MANAGEMENT_ROLES.includes(role) && isQuoteEditable(status);
}

/** Limite do título da OS (o mesmo do "Resumo do problema"). */
const TITLE_MAX = 120;

/**
 * Título ("Resumo do problema") da OS criada na aprovação: a descrição do primeiro item e,
 * se houver mais, "e mais N itens". Sem itens (não deveria acontecer), "Orçamento ORC-...".
 */
export function workOrderTitleFromQuote(
  quoteNumber: number,
  items: readonly { description: string }[],
): string {
  const first = items[0]?.description.trim();
  if (!first) return `Orçamento ${formatQuoteNumber(quoteNumber)}`;
  const rest = items.length - 1;
  const suffix = rest > 0 ? ` e mais ${rest} ${rest === 1 ? "item" : "itens"}` : "";
  const room = TITLE_MAX - suffix.length;
  const head = first.length > room ? `${first.slice(0, room - 1).trimEnd()}…` : first;
  const title = `${head}${suffix}`;
  // O resumo da OS exige pelo menos 3 letras.
  return title.length >= 3 ? title : `Orçamento ${formatQuoteNumber(quoteNumber)}`;
}

/** Item comparável (o que conta como "mudou" nos itens). */
type ComparableItem = {
  kind: string;
  serviceId: string | null;
  description: string;
  quantityMilli: number;
  unitPriceCents: number;
};

/** Itens iguais (mesma ordem, tipo, serviço, descrição, quantidade e preço)? */
export function sameQuoteItems(a: readonly ComparableItem[], b: readonly ComparableItem[]) {
  const key = (i: ComparableItem) => [
    i.kind,
    i.serviceId,
    i.description,
    i.quantityMilli,
    i.unitPriceCents,
  ];
  return a.length === b.length && JSON.stringify(a.map(key)) === JSON.stringify(b.map(key));
}

/**
 * Resumo do que mudou numa edição, para o histórico. Ex.:
 * "Cliente: Padaria Pão Quente -> Mercado Azul · Itens: R$ 100,00 -> R$ 150,00 · Endereço".
 * Lista vazia = nada mudou.
 */
export function describeQuoteChanges(input: {
  customer?: { from: string; to: string };
  address?: boolean;
  notes?: boolean;
  items?: { from: string; to: string; count: number };
}): string[] {
  const parts: string[] = [];
  if (input.customer) parts.push(`Cliente: ${input.customer.from} -> ${input.customer.to}`);
  if (input.items) {
    parts.push(
      input.items.from === input.items.to
        ? `Itens alterados (${input.items.count}), total igual: ${input.items.to}`
        : `Itens: ${input.items.from} -> ${input.items.to}`,
    );
  }
  if (input.address) parts.push("Endereço");
  if (input.notes) parts.push("Observações");
  return parts;
}
