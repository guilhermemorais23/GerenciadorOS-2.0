import { defineConfig } from "vitest/config";

// Testes de funções puras (lib/*.ts): ambiente Node basta, sem navegador simulado.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
