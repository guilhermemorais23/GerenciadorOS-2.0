import type { z } from "zod";

/**
 * Valida params, query ou body com um schema Zod.
 * Em caso de erro lança ZodError, que o error handler converte em 400 VALIDATION_ERROR.
 *
 *   const { id } = parse(idParamsSchema, request.params);
 */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  return schema.parse(data);
}
