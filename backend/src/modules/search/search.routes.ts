import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { PrismaClient } from "../../database.js";
import { parse } from "../../shared/validation.js";
import { actorOf } from "../work-orders/work-order-access.js";
import { MAX_QUERY_LENGTH, MIN_QUERY_LENGTH } from "./search-rules.js";
import { SearchService } from "./search.service.js";

/** ?q=termo — de 2 a 100 caracteres (espaços nas pontas não contam). */
const searchQuerySchema = z.object({
  q: z
    .string({ error: "Digite o que procurar." })
    .trim()
    .min(MIN_QUERY_LENGTH, `Digite pelo menos ${MIN_QUERY_LENGTH} caracteres.`)
    .max(MAX_QUERY_LENGTH, `Use no máximo ${MAX_QUERY_LENGTH} caracteres.`),
});

/**
 * Prefixo: /api/v1/search
 * Qualquer usuário de empresa logado pode chamar; o que volta depende das permissões
 * efetivas dele (cada grupo exige a leitura da tela correspondente). A empresa vem SEMPRE
 * da sessão. Limite próprio de 120 por minuto (por IP), abaixo do geral: cada busca lê
 * até alguns milhares de linhas recentes da empresa, e a barra já espera a pessoa parar
 * de digitar (uma pessoa digitando fica bem abaixo disso).
 */
export async function searchRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }) {
  const service = new SearchService(opts.prisma);

  app.get("/", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request) => {
    // actorOf exige sessão de empresa (401 sem login, 403 para o dono da plataforma).
    const actor = actorOf(request);
    const { q } = parse(searchQuerySchema, request.query);
    return service.search(actor, q);
  });
}
