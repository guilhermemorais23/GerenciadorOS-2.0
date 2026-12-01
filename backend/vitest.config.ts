import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Cria um banco SQLite de teste limpo (prisma/test.db) antes de rodar.
    globalSetup: ["tests/global-setup.ts"],
    // Um arquivo por vez: todos compartilham o mesmo arquivo SQLite de teste.
    fileParallelism: false,
    env: { NODE_ENV: "test" },
  },
});
