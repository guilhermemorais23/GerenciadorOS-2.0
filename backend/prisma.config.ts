// Configuração da CLI do Prisma (migrate, generate, seed, studio).
// O Prisma 7 não lê o .env sozinho, por isso carregamos com dotenv aqui.
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Caminho relativo à pasta backend/. O padrão permite rodar "prisma generate"
    // (postinstall) antes de existir um .env.
    url: process.env.DATABASE_URL ?? "file:./prisma/dev.db",
  },
});
