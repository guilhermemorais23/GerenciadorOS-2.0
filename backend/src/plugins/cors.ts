import cors from "@fastify/cors";
import type { FastifyInstance } from "fastify";

/**
 * CORS com lista explícita de origens (CORS_ORIGINS).
 * Navegadores em outras origens não recebem permissão para ler as respostas.
 */
export async function registerCors(app: FastifyInstance, origins: string[]) {
  await app.register(cors, {
    origin: origins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    // O front lê o nome do arquivo do PDF baixado.
    exposedHeaders: ["Content-Disposition"],
    credentials: true,
    maxAge: 600,
  });
}
