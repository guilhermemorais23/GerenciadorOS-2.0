import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createPrismaClient } from "./database.js";
import { runInvitationAlerts } from "./modules/alerts/invitation-alerts.job.js";
import { runFinanceCycle } from "./modules/finance/finance-cycle.js";

/** De quanto em quanto tempo verifica convites vencendo/vencidos (1 hora). */
const INVITATION_CHECK_MS = 60 * 60 * 1000;
/** Ciclo do Financeiro (mensalidades e aviso de vencida): ao subir e depois de hora em hora. */
const FINANCE_CYCLE_MS = 60 * 60 * 1000;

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

  // Financeiro (Fase H): gera as mensalidades que faltam e avisa as cobranças vencidas. Sem
  // fila nem cron externo; idempotente (pode rodar quantas vezes for).
  let financeRunning = false;
  const financeCycle = async () => {
    if (financeRunning) return; // rodada anterior ainda em andamento: pula esta
    financeRunning = true;
    try {
      const r = await runFinanceCycle(prisma, new Date(), (err, ref) =>
        // Um contrato ou cobrança com problema não para os outros (tenta de novo em 1 hora).
        app.log.error({ err, ...ref }, "Item do ciclo do Financeiro falhou"),
      );
      if (r.generated || r.notified) app.log.info(r, "Ciclo do Financeiro");
    } catch (err: unknown) {
      app.log.error({ err }, "Falha no ciclo do Financeiro");
    } finally {
      financeRunning = false;
    }
  };
  const financeTimer = setInterval(() => void financeCycle(), FINANCE_CYCLE_MS);
  financeTimer.unref();

  // Encerramento limpo (Ctrl+C / parada do processo): fecha conexões antes de sair.
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Encerrando servidor...");
    clearInterval(invitationTimer);
    clearInterval(financeTimer);
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    await app.listen({ host: config.HOST, port: config.PORT });
    void checkInvitations();
    void financeCycle();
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
