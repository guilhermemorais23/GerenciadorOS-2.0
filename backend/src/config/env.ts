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
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_WINDOW: z.string().min(1).default("1 minute"),
  // Tentativas de login por IP a cada 15 minutos.
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  // Duração da sessão de login, em horas (padrão: 7 dias).
  SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(168),
  // Cookie só por HTTPS. Padrão: ligado em produção, desligado em dev (http://localhost).
  COOKIE_SECURE: z.enum(["true", "false"]).optional(),
});

const configSchema = envSchema
  .transform(({ COOKIE_SECURE, ...rest }) => ({
    ...rest,
    COOKIE_SECURE:
      COOKIE_SECURE === undefined ? rest.NODE_ENV === "production" : COOKIE_SECURE === "true",
  }))
  .refine((c) => c.NODE_ENV !== "production" || c.COOKIE_SECURE, {
    path: ["COOKIE_SECURE"],
    message: "Em produção o cookie de sessão precisa ser seguro (HTTPS).",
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
