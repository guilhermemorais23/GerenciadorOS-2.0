import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "./generated/prisma/client.js";

/** Pasta backend/ — referência fixa para caminhos relativos do SQLite. */
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Converte "file:./prisma/dev.db" em caminho absoluto a partir da pasta backend/.
 * Assim o banco é o mesmo, não importa de qual pasta o processo foi iniciado.
 */
export function resolveSqliteUrl(databaseUrl: string): string {
  const filePath = databaseUrl.replace(/^file:/, "");
  if (filePath === ":memory:" || path.isAbsolute(filePath)) return `file:${filePath}`;
  return `file:${path.resolve(backendRoot, filePath)}`;
}

/** Caminho relativo à pasta backend/ (ex.: "./storage") -> absoluto. */
export function resolveFromBackend(relativeOrAbsolute: string): string {
  return path.resolve(backendRoot, relativeOrAbsolute);
}

export function createPrismaClient(databaseUrl: string): PrismaClient {
  const adapter = new PrismaBetterSqlite3({ url: resolveSqliteUrl(databaseUrl) });
  return new PrismaClient({ adapter });
}

export type { PrismaClient };
