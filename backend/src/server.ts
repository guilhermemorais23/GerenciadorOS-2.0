import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createPrismaClient } from "./database.js";

async function main() {
  const config = loadConfig();
  const prisma = createPrismaClient(config.DATABASE_URL);
  const app = await buildApp({ config, prisma });

  // Encerramento limpo (Ctrl+C / parada do processo): fecha conexões antes de sair.
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Encerrando servidor...");
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    await app.listen({ host: config.HOST, port: config.PORT });
  } catch (err) {
    app.log.error({ err }, "Falha ao iniciar o servidor");
    await prisma.$disconnect();
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  // Erros de configuração chegam aqui antes do logger existir.
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
