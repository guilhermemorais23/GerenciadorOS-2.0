import { hash, verify } from "@node-rs/argon2";

/**
 * Senhas com Argon2id (padrão do @node-rs/argon2), parâmetros mínimos recomendados
 * pela OWASP: 19 MiB de memória, 2 iterações, paralelismo 1.
 * O hash já inclui algoritmo, parâmetros e salt aleatório ("$argon2id$v=19$m=19456,...").
 */
const options = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const PASSWORD_MIN_LENGTH = 8;
/** Limite superior evita abuso (senhas gigantes deixam o hash caro). */
export const PASSWORD_MAX_LENGTH = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, options);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    // Hash corrompido/inválido no banco: trata como senha incorreta.
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Faz o mesmo trabalho de uma verificação real quando o e-mail não existe.
 * Assim o tempo de resposta não revela quais e-mails estão cadastrados.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword("senha-ficticia-apenas-para-igualar-tempo");
  await verifyPassword(await dummyHash, password);
  return false;
}
