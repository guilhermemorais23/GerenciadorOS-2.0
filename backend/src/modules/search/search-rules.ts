// Regras puras da busca global (barra do topo), sem banco: quais grupos cada pessoa pode
// ver, como ler "OS-00012"/"ORC-3"/"12", e a formatação do detalhe de cada resultado.
import { foldText } from "../../shared/registry.js";
import { onlyDigits } from "../../shared/documents.js";
import type { Permission } from "../../shared/permissions.js";

/** Máximo de resultados por grupo (a lista suspensa é um atalho, não uma tela de lista). */
export const MAX_PER_GROUP = 5;

/**
 * Quantos cadastros recentes, por tipo, são comparados sem acento (em memória). Acima disso
 * a busca ainda acha pelo LIKE do banco (que ignora maiúscula ASCII, mas não o acento).
 */
export const SCAN_LIMIT = 2000;

/** Tamanho mínimo e máximo do termo. */
export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 100;

export type SearchGroupKey =
  | "workOrders"
  | "quotes"
  | "customers"
  | "services"
  | "equipment"
  | "contracts"
  | "tickets";

/** Ordem e nome dos grupos na lista suspensa. */
export const SEARCH_GROUPS: readonly { key: SearchGroupKey; permission: Permission }[] = [
  { key: "workOrders", permission: "work-orders:read" },
  { key: "quotes", permission: "quotes:read" },
  { key: "customers", permission: "customers:read" },
  { key: "services", permission: "services:read" },
  // Fase G: equipamentos (código, série, modelo) e contratos (código e cliente).
  { key: "equipment", permission: "equipment:read" },
  { key: "contracts", permission: "contracts:read" },
  // Etapa 5: chamados (código e cliente).
  { key: "tickets", permission: "tickets:read" },
];

/**
 * Grupos que a pessoa pode pesquisar: cada um exige a mesma permissão de leitura da tela
 * correspondente. As permissões recebidas já são as efetivas (papel ∩ plano da empresa).
 */
export function allowedGroups(permissions: readonly Permission[]): SearchGroupKey[] {
  return SEARCH_GROUPS.filter((g) => permissions.includes(g.permission)).map((g) => g.key);
}

/** "OS-00012", "os 12", "#12" ou "12" -> 12. null se não for um número de OS. */
export function parseWorkOrderNumber(text: string): number | null {
  const match = /^(?:os[\s-]*|#)?0*(\d{1,9})$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}

/** "ORC-00003", "orc 3", "#3" ou "3" -> 3. null se não for um número de orçamento. */
export function parseQuoteNumber(text: string): number | null {
  const match = /^(?:orc[\s-]*|#)?0*(\d{1,9})$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}

/**
 * Dígitos para buscar documento e telefone, só quando o termo parece um número
 * ("123.456.789-01", "(11) 9888") e com pelo menos 4 dígitos: assim "OS-12" ou "12"
 * (número de OS) não trazem todo cliente com "12" no CPF ou no telefone.
 */
export const MIN_DOCUMENT_DIGITS = 4;
export function documentDigits(text: string): string | null {
  if (!/^[\d\s.\-/()+]+$/.test(text)) return null;
  const digits = onlyDigits(text);
  return digits.length >= MIN_DOCUMENT_DIGITS ? digits : null;
}

/** true se algum dos textos contém o termo (sem acento e sem diferença de maiúscula). */
export function matchesFolded(folded: string, ...values: (string | null | undefined)[]) {
  return values.some((value) => value != null && foldText(value).includes(folded));
}

/** CPF/CNPJ gravado só com dígitos -> com pontuação (outro tamanho volta como está). */
export function formatDocument(digits: string): string {
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (digits.length === 14) {
    return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  }
  return digits;
}

/** Telefone gravado só com dígitos -> "(11) 98888-7777" ou "(11) 3333-4444". */
export function formatPhone(digits: string): string {
  if (digits.length === 11) return digits.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
  if (digits.length === 10) return digits.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3");
  return digits;
}

/** Junta as partes do detalhe que existirem: "Mariana Lima · Aberta". */
export function joinDetail(...parts: (string | null | undefined)[]): string {
  return parts.filter((p): p is string => Boolean(p && p.trim())).join(" · ");
}

/** Rótulos das situações do orçamento (iguais aos de frontend/lib/orcamentos.ts). */
export const QUOTE_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Rascunho",
  APPROVED: "Aprovado",
  REJECTED: "Recusado",
};

/**
 * Junta duas listas sem repetir o id, mantendo a ordem (primeiro os da lista `first`),
 * e corta no máximo do grupo.
 */
export function mergeById<T extends { id: string }>(first: T[], second: T[], max = MAX_PER_GROUP) {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of [...first, ...second]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
    if (out.length >= max) break;
  }
  return out;
}
