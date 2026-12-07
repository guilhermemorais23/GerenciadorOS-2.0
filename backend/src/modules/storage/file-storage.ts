import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Armazenamento de arquivos (fotos, assinaturas, logo e PDFs).
 *
 * Interface mínima de propósito: hoje grava em disco (LocalDiskStorage); quando houver
 * hospedagem, basta uma implementação S3/R2 com os mesmos três métodos.
 *
 * Regras de segurança:
 * - A chave é SEMPRE montada no servidor por buildFileKey (empresa + tipo + nome aleatório);
 *   nada que vem do navegador vira caminho de arquivo.
 * - Toda chave começa com o id da empresa. Quem lê confere o dono pelo banco E pelo prefixo
 *   (assertOwnedKey) — nunca serve arquivo de outra empresa.
 */
export interface FileStorage {
  put(key: string, data: Buffer): Promise<void>;
  /** null se o arquivo não existe. */
  get(key: string): Promise<Buffer | null>;
  /** Apagar algo que não existe não é erro. */
  delete(key: string): Promise<void>;
}

export const FILE_KINDS = ["photos", "signatures", "logos", "reports"] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export type FileExtension = "jpg" | "png" | "pdf";

/** Formato aceito: <idDaEmpresa>/<tipo>/<32 hex>.<ext>. Qualquer outra coisa é recusada. */
const KEY_PATTERN =
  /^[a-z0-9]{1,64}\/(photos|signatures|logos|reports)\/[a-f0-9]{32}\.(jpg|png|pdf)$/;

/** Chave nova, com nome aleatório (não dá para adivinhar nem enumerar). */
export function buildFileKey(organizationId: string, kind: FileKind, ext: FileExtension): string {
  const key = `${organizationId}/${kind}/${randomBytes(16).toString("hex")}.${ext}`;
  assertValidKey(key);
  return key;
}

export function isValidKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

function assertValidKey(key: string) {
  if (!isValidKey(key)) throw new Error("Chave de arquivo inválida.");
}

/** Garante que a chave é desta empresa (defesa extra além do filtro no banco). */
export function assertOwnedKey(key: string, organizationId: string) {
  assertValidKey(key);
  if (!key.startsWith(`${organizationId}/`)) throw new Error("Arquivo de outra empresa.");
}

/** Grava em uma pasta do disco. Pasta padrão: backend/storage (fora do git). */
export class LocalDiskStorage implements FileStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** Caminho no disco; a validação da chave impede "..", barras invertidas etc. */
  private pathOf(key: string): string {
    assertValidKey(key);
    const full = path.resolve(this.root, ...key.split("/"));
    if (!full.startsWith(this.root + path.sep)) throw new Error("Chave de arquivo inválida.");
    return full;
  }

  async put(key: string, data: Buffer) {
    const file = this.pathOf(key);
    await mkdir(path.dirname(file), { recursive: true });
    // "wx": nunca sobrescreve um arquivo existente (o nome é sempre novo).
    await writeFile(file, data, { flag: "wx" });
  }

  async get(key: string) {
    try {
      return await readFile(this.pathOf(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async delete(key: string) {
    await rm(this.pathOf(key), { force: true });
  }
}

/** Em memória (testes que não precisam de disco). */
export class MemoryStorage implements FileStorage {
  readonly files = new Map<string, Buffer>();

  async put(key: string, data: Buffer) {
    assertValidKey(key);
    this.files.set(key, data);
  }

  async get(key: string) {
    assertValidKey(key);
    return this.files.get(key) ?? null;
  }

  async delete(key: string) {
    this.files.delete(key);
  }
}
