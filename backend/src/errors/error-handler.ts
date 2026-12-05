import type { FastifyError, FastifyInstance, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { AppError, type ErrorResponse } from "./app-error.js";

/** Mensagens para erros 4xx gerados pelo próprio Fastify ou plugins (JSON inválido, 429...). */
const httpErrors: Record<number, { code: string; message: string }> = {
  400: { code: "BAD_REQUEST", message: "Requisição inválida." },
  404: { code: "NOT_FOUND", message: "Recurso não encontrado." },
  405: { code: "METHOD_NOT_ALLOWED", message: "Método não permitido." },
  413: { code: "PAYLOAD_TOO_LARGE", message: "Conteúdo da requisição muito grande." },
  415: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Tipo de conteúdo não suportado." },
  429: {
    code: "RATE_LIMITED",
    message: "Muitas requisições. Aguarde um pouco e tente novamente.",
  },
};

function body(code: string, message: string, details?: unknown): ErrorResponse {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

/**
 * Tratamento central de erros. Rotas e services apenas lançam erros;
 * aqui decidimos status HTTP e o que é seguro mostrar ao cliente.
 * Erros inesperados (500) nunca expõem mensagem interna nem stack trace.
 */
export function registerErrorHandler(
  app: FastifyInstance,
  // Chamado em todo erro inesperado (500), sem esperar — usado pelo painel de erros da plataforma.
  onUnexpectedError?: (error: Error, request: FastifyRequest) => Promise<void>,
) {
  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send(
        body(
          "VALIDATION_ERROR",
          "Alguns campos são inválidos.",
          error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        ),
      );
    }

    if (error instanceof AppError) {
      return reply.status(error.statusCode).send(body(error.code, error.message, error.details));
    }

    const statusCode = "statusCode" in error ? error.statusCode : undefined;
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      const known = httpErrors[statusCode] ?? {
        code: `HTTP_${statusCode}`,
        message: "Requisição não pôde ser processada.",
      };
      return reply.status(statusCode).send(body(known.code, known.message));
    }

    request.log.error({ err: error }, "Erro inesperado ao processar a requisição");
    if (onUnexpectedError) void onUnexpectedError(error, request);
    return reply
      .status(500)
      .send(body("INTERNAL_ERROR", "Erro interno. Tente novamente em instantes."));
  });

  app.setNotFoundHandler((request, reply) => {
    reply
      .status(404)
      .send(body("ROUTE_NOT_FOUND", `Rota ${request.method} ${request.url} não existe.`));
  });
}
