/**
 * Erro "esperado" da aplicação (regra de negócio, recurso não encontrado etc.).
 * O error handler transforma em resposta HTTP com código estável e mensagem legível.
 *
 *   throw new AppError(404, "CUSTOMER_NOT_FOUND", "Cliente não encontrado.");
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** Formato único de erro devolvido pela API. */
export type ErrorResponse = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};
