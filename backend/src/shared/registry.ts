// Peças comuns aos cadastros (clientes, técnicos e serviços): query de lista, campos de
// texto opcionais, telefone e detecção de violação de unicidade do banco.
import { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { onlyDigits } from "./documents.js";
import { paginationQuerySchema } from "./pagination.js";

/** Lista de cadastro: paginação + busca + Ativos/Arquivados (padrão: só ativos). */
export const registryListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["active", "archived"]).default("active"),
});
export type RegistryListQuery = z.infer<typeof registryListQuerySchema>;

/** Parâmetro :id das rotas (cuid). Limite de tamanho evita abuso. */
export const idParamsSchema = z.object({ id: z.string().min(1).max(64) });

/**
 * Texto opcional: espaços nas pontas são removidos e vazio vira null
 * (o formulário manda "" quando a pessoa apaga o campo).
 */
export function optionalText(max: number) {
  return (
    z
      // Teto bruto (antes do trim) para não processar textos gigantes à toa.
      .union([z.string().max(max * 2, `Use no máximo ${max} caracteres.`), z.null()])
      .transform((v) => (v === null ? null : v.trim() || null))
      .pipe(z.string().max(max, `Use no máximo ${max} caracteres.`).nullable())
      .optional()
  );
}

/** Nome obrigatório de cadastro. */
export const requiredName = z
  .string({ error: "Informe o nome." })
  .trim()
  .min(2, "O nome precisa ter pelo menos 2 letras.")
  .max(120, "Use no máximo 120 caracteres.");

/** Telefone obrigatório: aceita com máscara, guarda só os dígitos (DDD + número = 10 ou 11). */
export const requiredPhone = z
  .string({ error: "Informe o telefone." })
  .max(30, "Telefone deve ter DDD + número.")
  .transform(onlyDigits)
  .refine((d) => d.length === 10 || d.length === 11, "Telefone deve ter DDD + número.");

/** E-mail opcional (vazio = null). */
export const optionalEmail = z
  .union([z.string(), z.null()])
  .transform((v) => (v === null ? null : v.trim().toLowerCase() || null))
  .pipe(z.email("E-mail inválido.").max(254).nullable())
  .optional();

/** Filtro Ativos/Arquivados: ativo = archivedAt nulo. */
export function archivedFilter(status: RegistryListQuery["status"]) {
  return status === "archived" ? { archivedAt: { not: null } } : { archivedAt: null };
}

/** true se o erro do Prisma é violação de @@unique (P2002). */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Termo de busca limpo e só os dígitos dele (para documento e telefone).
 * O Prisma parametriza o `contains` (sem injeção), mas no SQLite não escapa % e _, que
 * virariam curingas do LIKE. Como não fazem sentido em nomes, são removidos da busca.
 */
export function searchTerms(search: string | undefined) {
  const text = (search ?? "").replace(/[%_]/g, "").trim();
  return { text, digits: onlyDigits(text) };
}

/**
 * Texto "dobrado" para comparar na busca: sem acento, em minúsculas e com espaços simples.
 * "JOÃO  da Silva" -> "joao da silva". O LIKE do SQLite só ignora maiúsculas no ASCII e
 * nunca ignora acento, por isso a busca global compara os dois lados com esta função.
 */
export function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * "Observações" são anotações internas da gestão (ex.: sobre um funcionário ou cliente).
 * Quem só consulta (Técnico, Financeiro) recebe o cadastro sem elas.
 */
export function hideNotes<T extends { notes: unknown }>(row: T): T {
  return { ...row, notes: undefined };
}
