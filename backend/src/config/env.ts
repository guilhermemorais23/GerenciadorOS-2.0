import path from "node:path";
import { z } from "zod";

/**
 * Configuração da aplicação, validada na inicialização.
 * Se alguma variável estiver errada, o servidor nem sobe — e a mensagem diz qual é.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3333),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z
    .string()
    .min(1)
    .refine(
      (v) => v.startsWith("file:"),
      "DATABASE_URL deve apontar para um arquivo SQLite (file:...)",
    ),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:6001")
    .transform((v) =>
      v
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url({ message: "CORS_ORIGINS deve conter URLs completas" })).min(1)),
  APP_URL: z.string().url().default("http://localhost:6001"),
  // E-mail do dono da plataforma que recebe os alertas (empresa ativou, convite vencendo,
  // erro no sistema). Vazio = alertas só aparecem no log.
  ALERT_EMAIL: z.preprocess((v) => (v === "" ? undefined : v), z.string().email().optional()),
  // Chave da API do Resend (https://resend.com) para enviar e-mails. Vazio = não envia,
  // só registra no log (bom para desenvolvimento local).
  RESEND_API_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).optional()),
  // Remetente dos e-mails. O endereço de teste do Resend só entrega para o e-mail da conta
  // Resend; com domínio próprio verificado, use algo como alertas@seudominio.com.br.
  MAIL_FROM: z.string().min(3).default("Gerenciador OS <onboarding@resend.dev>"),
  // Pasta onde ficam fotos, assinaturas, logos e PDFs (relativa à pasta backend/). Quando
  // houver hospedagem, troca-se o armazenamento em disco por S3/R2 (ver modules/storage).
  STORAGE_DIR: z.string().min(1).default("./storage"),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_WINDOW: z.string().min(1).default("1 minute"),
  // Ligue só quando a API estiver atrás de um proxy que define X-Real-IP (ex.: Railway) e sem
  // endereço público próprio. O limite por IP passa a usar o IP do visitante, e não o do proxy.
  TRUST_X_REAL_IP: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  // Tentativas de login por IP a cada 15 minutos.
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  // Duração da sessão de login, em horas (padrão: 7 dias).
  SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(168),
  // Definidas pela própria Railway: servem para conferir se os dados ficam no volume.
  RAILWAY_PROJECT_ID: z.string().optional(),
  RAILWAY_VOLUME_MOUNT_PATH: z.string().optional(),
  // Cookie só por HTTPS. Padrão: ligado em produção, desligado em dev (http://localhost).
  COOKIE_SECURE: z.enum(["true", "false"]).optional(),
});

/** O caminho fica dentro da pasta? ("/data/x" fica em "/data"; "/database" não.) */
function isInside(folder: string, target: string): boolean {
  const relative = path.relative(folder, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

const configSchema = envSchema
  .transform(({ COOKIE_SECURE, ...rest }) => ({
    ...rest,
    COOKIE_SECURE:
      COOKIE_SECURE === undefined ? rest.NODE_ENV === "production" : COOKIE_SECURE === "true",
  }))
  .refine((c) => c.NODE_ENV !== "production" || c.COOKIE_SECURE, {
    path: ["COOKIE_SECURE"],
    message: "Em produção o cookie de sessão precisa ser seguro (HTTPS).",
  })
  // Em produção, alerta configurado sem chave de envio faria o e-mail (com nome e e-mail
  // de clientes) ir só para o log. Melhor nem subir e avisar o motivo.
  .refine((c) => c.NODE_ENV !== "production" || !c.ALERT_EMAIL || !!c.RESEND_API_KEY, {
    path: ["RESEND_API_KEY"],
    message: "Em produção, ALERT_EMAIL exige RESEND_API_KEY para enviar os alertas.",
  })
  // Na hospedagem, o que fica fora do volume some a cada publicação, sem nenhum aviso.
  // Melhor não subir do que perder o banco, as fotos e os PDFs dos clientes.
  .superRefine((c, ctx) => {
    if (c.NODE_ENV !== "production") return;
    const volume = c.RAILWAY_VOLUME_MOUNT_PATH;
    if (c.RAILWAY_PROJECT_ID && !volume) {
      ctx.addIssue({
        code: "custom",
        path: ["RAILWAY_VOLUME_MOUNT_PATH"],
        message: "Crie um volume ligado a este serviço; sem ele os dados se perdem.",
      });
      return;
    }
    const targets = {
      DATABASE_URL: c.DATABASE_URL.replace(/^file:/, ""),
      STORAGE_DIR: c.STORAGE_DIR,
    };
    for (const [name, target] of Object.entries(targets)) {
      if (!path.isAbsolute(target)) {
        ctx.addIssue({
          code: "custom",
          path: [name],
          message: "Em produção, use um caminho completo numa pasta permanente (ex.: /data/...).",
        });
      } else if (volume && !isInside(volume, target)) {
        ctx.addIssue({
          code: "custom",
          path: [name],
          message: `Precisa ficar dentro do volume (${volume}).`,
        });
      }
    }
  });

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = configSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(raiz)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Configuração de ambiente inválida:\n${problems}`);
  }
  return parsed.data;
}
