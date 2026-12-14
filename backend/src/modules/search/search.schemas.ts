import { z } from "zod";
import { MAX_QUERY_LENGTH, MIN_QUERY_LENGTH } from "./search-rules.js";

/**
 * ?q=termo — de 2 a 100 caracteres (espaços nas pontas não contam). Vale para a busca das
 * empresas e para a do dono da plataforma: a barra do topo é a mesma.
 */
export const searchQuerySchema = z.object({
  q: z
    .string({ error: "Digite o que procurar." })
    .trim()
    .min(MIN_QUERY_LENGTH, `Digite pelo menos ${MIN_QUERY_LENGTH} caracteres.`)
    .max(MAX_QUERY_LENGTH, `Use no máximo ${MAX_QUERY_LENGTH} caracteres.`),
});
