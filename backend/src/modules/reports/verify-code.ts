import { randomInt } from "node:crypto";

/**
 * Código de verificação impresso no PDF (QR + endereço). 12 caracteres de um alfabeto sem
 * letras parecidas (sem I, L, O, U) = 60 bits aleatórios: não dá para adivinhar nem
 * percorrer códigos em sequência. Exibido em grupos de 4: 7F3K-92QA-XM4P.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 12;

export function newVerifyCode(): string {
  let code = "";
  for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/** "7f3k 92qa-xm4p" -> "7F3K92QAXM4P"; null se não tiver o formato certo. */
export function normalizeVerifyCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== LENGTH) return null;
  for (const ch of code) if (!ALPHABET.includes(ch)) return null;
  return code;
}

/** "7F3K92QAXM4P" -> "7F3K-92QA-XM4P". */
export function formatVerifyCode(code: string): string {
  return code.match(/.{1,4}/g)!.join("-");
}

/** Endereço público de verificação (a página do frontend, sem login). */
export function verifyUrl(appUrl: string, code: string): string {
  return `${appUrl.replace(/\/$/, "")}/v/${formatVerifyCode(code)}`;
}
