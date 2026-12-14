import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../../database.js";
import { parse } from "../../shared/validation.js";
import { actorOf } from "../work-orders/work-order-access.js";
import { searchQuerySchema } from "./search.schemas.js";
import { SearchService } from "./search.service.js";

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
