import { z } from "zod";
import { PASSWORD_MAX_LENGTH } from "./password.js";

export const loginBodySchema = z.object({
  // Remove espaços antes de validar (e-mail colado com espaço no fim é comum).
  email: z
    .string()
    .trim()
    .pipe(z.email({ message: "Informe um e-mail válido." }).max(254)),
  // No login só limitamos o tamanho: a regra de senha forte vale ao CRIAR/TROCAR a senha.
  password: z.string().min(1, "Informe a senha.").max(PASSWORD_MAX_LENGTH),
});
