import { createHash, randomBytes } from "node:crypto";

/** Token de sessão: 32 bytes aleatórios (256 bits), seguro para cookie. */
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Só o hash do token vai para o banco. SHA-256 é adequado aqui (diferente de senhas)
 * porque o token já é totalmente aleatório — não há o que adivinhar por força bruta.
 */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
