import { companySettingsRoutes } from "./modules/settings/company-settings.routes.js";
import Fastify, { type FastifyInstance } from "fastify";
import type { AppConfig } from "./config/env.js";
import { resolveFromBackend, type PrismaClient } from "./database.js";
import { registerErrorHandler } from "./errors/error-handler.js";
import { ErrorTracker } from "./modules/alerts/error-tracker.js";
import { LogMailer, ResendMailer, type Mailer } from "./modules/alerts/mailer.js";
import { PlatformAlerts } from "./modules/alerts/platform-alerts.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { healthRoutes } from "./modules/health/health.routes.js";
import { customersRoutes } from "./modules/customers/customers.routes.js";
import { servicesRoutes } from "./modules/services/services.routes.js";
import { techniciansRoutes } from "./modules/technicians/technicians.routes.js";
import { notificationsRoutes } from "./modules/notifications/notifications.routes.js";
import { workOrdersRoutes } from "./modules/work-orders/work-orders.routes.js";
import { maskInvitationUrl } from "./modules/platform/invitation-token.js";
import { invitationRoutes, platformRoutes } from "./modules/platform/platform.routes.js";
import {
  publicReportRoutes,
  reportSettingsRoutes,
  workOrderMediaRoutes,
} from "./modules/reports/reports.routes.js";
import {
  DEFAULT_DELIVERY_QUEUE_OPTIONS,
  ReportDeliveryQueue,
  type DeliveryQueueOptions,
} from "./modules/reports/delivery-queue.js";
import { ReportsService } from "./modules/reports/reports.service.js";
import { quotesRoutes } from "./modules/quotes/quotes.routes.js";
import { financeRoutes } from "./modules/finance/finance.routes.js";
import { searchRoutes } from "./modules/search/search.routes.js";
import { equipmentRoutes } from "./modules/equipment/equipment.routes.js";
import { contractsRoutes } from "./modules/contracts/contracts.routes.js";
import { analyticsRoutes } from "./modules/analytics/analytics.routes.js";
import { ticketsRoutes } from "./modules/tickets/tickets.routes.js";
import { LocalDiskStorage, type FileStorage } from "./modules/storage/file-storage.js";
import { registerAuth, registerOriginCheck } from "./plugins/auth.js";
import { registerCors } from "./plugins/cors.js";
import { registerSecurity } from "./plugins/security.js";

export type BuildAppOptions = {
  config: AppConfig;
  prisma: PrismaClient;
  /** Envio de e-mail. Padrão: Resend se houver RESEND_API_KEY, senão só log. Testes passam um em memória. */
  mailer?: Mailer;
  /** Onde gravar arquivos. Padrão: disco em STORAGE_DIR. Testes passam um em memória. */
  storage?: FileStorage;
  /** Tempos da fila de envio do PDF. Testes passam esperas curtas. */
  deliveryQueue?: DeliveryQueueOptions;
};

declare module "fastify" {
  interface FastifyInstance {
    /** Alertas por e-mail ao dono da plataforma (usado também pela verificação de convites). */
    platformAlerts: PlatformAlerts;
    /** Registro de erros 500 (também usado pela limpeza periódica). */
    errorTracker: ErrorTracker;
    /** Fila de envio do PDF da OS (os testes usam drain() para esperar os envios). */
    reportDeliveries: ReportDeliveryQueue;
  }
}

/**
 * Monta a aplicação sem abrir porta — server.ts chama listen(), e os testes usam
 * app.inject() direto, sem rede.
 */
export async function buildApp({
  config,
  prisma,
  mailer,
  storage,
  deliveryQueue,
}: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Nunca registrar credenciais ou dados sensíveis nos logs.
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "*.password",
          "*.passwordHash",
          "*.token",
        ],
        censor: "[oculto]",
      },
      serializers: {
        // Mesmos campos do padrão do Fastify, com o código do convite escondido no endereço.
        req: (request) => ({
          method: request.method,
          url: maskInvitationUrl(request.url),
          host: request.host,
          remoteAddress: request.ip,
          remotePort: request.socket?.remotePort,
        }),
      },
    },
    // Atrás de proxy, só o limite por IP usa o IP do visitante (TRUST_X_REAL_IP).
    trustProxy: false,
    bodyLimit: 1_048_576, // 1 MB — uploads terão estratégia própria.
  });

  // Alertas ao dono da plataforma e registro de erros inesperados (painel /plataforma/erros).
  const appMailer =
    mailer ??
    (config.RESEND_API_KEY
      ? new ResendMailer(config.RESEND_API_KEY, config.MAIL_FROM)
      : new LogMailer(app.log));
  const alerts = new PlatformAlerts(appMailer, config.ALERT_EMAIL, config.APP_URL, app.log);
  app.decorate("platformAlerts", alerts);
  const errorTracker = new ErrorTracker(prisma, alerts, app.log);
  app.decorate("errorTracker", errorTracker);
  registerErrorHandler(app, (error, request) => errorTracker.record(error, request));
  await registerSecurity(app, {
    rateLimitMax: config.RATE_LIMIT_MAX,
    rateLimitWindow: config.RATE_LIMIT_WINDOW,
    trustRealIp: config.TRUST_X_REAL_IP,
  });
  await registerCors(app, config.CORS_ORIGINS);
  registerOriginCheck(app, config.CORS_ORIGINS);

  // Sessão: cada requisição com cookie válido ganha request.auth (usuário + empresa).
  const authService = new AuthService(prisma, config.SESSION_TTL_HOURS);
  await registerAuth(app, authService);

  await app.register(healthRoutes, { prisma });

  // API versionada. Rotas de negócio usam requirePermission() e filtram SEMPRE por
  // request.auth.organizationId — nunca por um organizationId vindo do cliente.
  await app.register(authRoutes, {
    prefix: "/api/v1/auth",
    authService,
    cookie: { secure: config.COOKIE_SECURE },
    loginRateLimit: { max: config.LOGIN_RATE_LIMIT_MAX, timeWindow: "15 minutes" },
  });
  // Cadastros (Fase C): clientes, técnicos (só plano Equipe) e serviços.
  await app.register(customersRoutes, { prefix: "/api/v1/customers", prisma });
  await app.register(techniciansRoutes, {
    prefix: "/api/v1/technicians",
    prisma,
    appUrl: config.APP_URL,
    mailer: appMailer,
  });
  await app.register(servicesRoutes, { prefix: "/api/v1/services", prisma });
  // Equipamentos dos clientes (Fase G).
  await app.register(equipmentRoutes, { prefix: "/api/v1/equipment", prisma });
  // Contratos de manutenção e preventivas (Fase G).
  await app.register(contractsRoutes, { prefix: "/api/v1/contracts", prisma });
  // Relatórios com os números reais da empresa (Fase G).
  await app.register(analyticsRoutes, { prefix: "/api/v1/analytics", prisma });
  // Chamados: pedidos dos clientes registrados pela gestão (Etapa 5).
  await app.register(ticketsRoutes, { prefix: "/api/v1/tickets", prisma });
  // PDF da OS (Fase E): fotos, assinaturas, versões do PDF, envio e verificação pública.
  const files = storage ?? new LocalDiskStorage(resolveFromBackend(config.STORAGE_DIR));
  const reports = new ReportsService(prisma, files, appMailer, config.APP_URL, app.log);
  // Fila de envio do PDF ao cliente: a rota só enfileira; a fila manda (um por vez, com
  // novas tentativas). Ao subir, retoma o que ficou pendente; ao fechar, para os timers.
  const deliveries = new ReportDeliveryQueue(
    prisma,
    app.log,
    (delivery) => reports.deliverEmail(delivery),
    deliveryQueue ?? DEFAULT_DELIVERY_QUEUE_OPTIONS,
  );
  reports.attachQueue(deliveries);
  app.decorate("reportDeliveries", deliveries);
  app.addHook("onReady", async () => {
    // Banco fora do ar na subida não impede o servidor de subir (o /health mostra o
    // problema); os envios pendentes saem no próximo pedido que acordar a fila.
    await deliveries.recover().catch((err: unknown) => {
      app.log.error({ err }, "Não foi possível retomar a fila de envio do PDF");
    });
  });
  app.addHook("onClose", async () => {
    await deliveries.stop();
  });
  const reportOptions = { prisma, storage: files, reports };
  // Ordens de serviço e agenda (Fase D). Ao concluir, gera o PDF (fora da transação).
  await app.register(workOrdersRoutes, { prefix: "/api/v1/work-orders", prisma, reports });
  await app.register(workOrderMediaRoutes, { prefix: "/api/v1/work-orders", ...reportOptions });
  await app.register(reportSettingsRoutes, { prefix: "/api/v1/settings/report", ...reportOptions });
  await app.register(companySettingsRoutes, { prefix: "/api/v1/settings/company", prisma });
  await app.register(publicReportRoutes, { prefix: "/api/v1/public", ...reportOptions });
  await app.register(notificationsRoutes, { prefix: "/api/v1/notifications", prisma });
  // Orçamentos (Fase F): aprovar cria a OS. Financeiro: a receber e recebidos (das OS).
  await app.register(quotesRoutes, { prefix: "/api/v1/quotes", prisma });
  await app.register(financeRoutes, { prefix: "/api/v1/finance", prisma });
  // Busca global da barra do topo (OS, orçamentos, clientes, serviços e protocolo do PDF).
  await app.register(searchRoutes, { prefix: "/api/v1/search", prisma });
  const platformOptions = {
    prisma,
    appUrl: config.APP_URL,
    sessionTtlHours: config.SESSION_TTL_HOURS,
    cookie: { secure: config.COOKIE_SECURE },
    publicRateLimit: { max: 10, timeWindow: "15 minutes" },
    alerts,
  };
  await app.register(platformRoutes, { prefix: "/api/v1/platform", ...platformOptions });
  await app.register(invitationRoutes, { prefix: "/api/v1/invitations", ...platformOptions });

  return app;
}
