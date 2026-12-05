import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createPrismaClient } from "./database.js";
import { runInvitationAlerts } from "./modules/alerts/invitation-alerts.job.js";

/** De quanto em quanto tempo verifica convites vencendo/vencidos (1 hora). */
const INVITATION_CHECK_MS = 60 * 60 * 1000;

async function main() {
  const config = loadConfig();
  const prisma = createPrismaClient(config.DATABASE_URL);
  const app = await buildApp({ config, prisma });

  // Tarefas de hora em hora: avisos de convite por e-mail e limpeza de erros antigos.
  const checkInvitations = () =>
    runInvitationAlerts(prisma, app.platformAlerts)
      .then((r) => {
        if (r.expiring || r.expired) app.log.info(r, "Alertas de convite enviados");
      })
      .catch((err: unknown) => app.log.error({ err }, "Falha na verificação de convites"))
      .then(() => app.errorTracker.purgeOldResolved())
      .catch((err: unknown) => app.log.error({ err }, "Falha na limpeza de erros antigos"));
  const invitationTimer = setInterval(() => void checkInvitations(), INVITATION_CHECK_MS);
  invitationTimer.unref();

  // Encerramento limpo (Ctrl+C / parada do processo): fecha conexões antes de sair.
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Encerrando servidor...");
    clearInterval(invitationTimer);
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    await app.listen({ host: config.HOST, port: config.PORT });
    void checkInvitations();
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
