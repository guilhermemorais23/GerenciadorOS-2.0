import sharp, { type Sharp } from "sharp";
import { AppError } from "../../errors/app-error.js";

/**
 * Tratamento das imagens enviadas (fotos da OS, logo, assinatura).
 *
 * - O tipo é descoberto pelos primeiros bytes do arquivo (magic bytes), nunca pelo nome
 *   ou pelo Content-Type do navegador.
 * - Toda imagem é decodificada e gravada DE NOVO pelo sharp: o arquivo salvo é sempre um
 *   JPEG/PNG limpo, redimensionado e sem metadados (some o GPS da câmera, por exemplo).
 *   Arquivo que só "parece" imagem falha na decodificação e é recusado.
 */

export const IMAGE_LIMITS = {
  /** Tamanho máximo do arquivo enviado (antes de comprimir). */
  maxUploadBytes: 8 * 1024 * 1024,
  /** Teto de pixels para não travar o servidor com imagem gigante (~24 megapixels). */
  maxInputPixels: 24_000_000,
  /** Quantas imagens o servidor processa ao mesmo tempo (as demais esperam na fila). */
  maxConcurrent: 2,
  /** Quantas imagens podem esperar na fila. Passou disso: 503 BUSY (tente de novo). */
  maxQueued: 20,
  /** Lado maior da foto gravada. */
  photoMaxSide: 1600,
  logoMaxSide: 600,
  signatureMaxWidth: 1000,
  signatureMaxHeight: 400,
  /** Assinatura chega como data URL no JSON; limite do texto. */
  maxSignatureDataUrlChars: 1_000_000,
} as const;

export type ImageType = "jpeg" | "png" | "webp";

/** Identifica JPEG, PNG ou WEBP pelos bytes iniciais. Qualquer outra coisa: null. */
export function detectImageType(data: Buffer): ImageType | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpeg";
  if (
    data.length >= 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "png";
  }
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("latin1") === "RIFF" &&
    data.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

function unsupported() {
  return new AppError(
    415,
    "UNSUPPORTED_IMAGE",
    "Envie uma imagem JPG, PNG ou WEBP (o arquivo enviado não é uma imagem válida).",
  );
}

function tooLarge() {
  return new AppError(413, "FILE_TOO_LARGE", "Imagem muito grande. O limite é 8 MB.");
}

/** Confere tamanho e tipo real antes de qualquer processamento. */
function checkUpload(data: Buffer, allowed: readonly ImageType[]): ImageType {
  if (data.length === 0) throw unsupported();
  if (data.length > IMAGE_LIMITS.maxUploadBytes) throw tooLarge();
  const type = detectImageType(data);
  if (!type || !allowed.includes(type)) throw unsupported();
  return type;
}

export type ProcessedImage = { data: Buffer; width: number; height: number };

function busy() {
  return new AppError(
    503,
    "BUSY",
    "Muitas imagens sendo processadas agora. Tente de novo em alguns segundos.",
  );
}

/**
 * Fila simples: no máximo IMAGE_LIMITS.maxConcurrent processamentos do sharp ao mesmo
 * tempo e no máximo IMAGE_LIMITS.maxQueued esperando. Decodificar foto grande usa muita
 * memória; vários uploads juntos não podem derrubar o servidor, e a fila de espera também
 * não pode crescer sem fim (cada pedido parado segura o arquivo inteiro na memória).
 */
let running = 0;
const waiting: Array<() => void> = [];

export async function withImageSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= IMAGE_LIMITS.maxConcurrent) {
    // Fila cheia: recusa ANTES de pegar vaga (nada para devolver, nada vaza).
    if (waiting.length >= IMAGE_LIMITS.maxQueued) throw busy();
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running++;
  }
  try {
    return await work();
  } finally {
    // Passa a vaga direto para o próximo da fila (running continua igual) ou libera.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

/** Só para os testes: quantas imagens estão processando e quantas esperam na fila. */
export function imageQueueStateForTests() {
  return { running, waiting: waiting.length };
}

/** Decodifica com teto de pixels; erro de decodificação vira 415 (não 500). */
async function reencode(data: Buffer, build: (image: Sharp) => Sharp): Promise<ProcessedImage> {
  try {
    const output = await withImageSlot(() =>
      build(
        sharp(data, { limitInputPixels: IMAGE_LIMITS.maxInputPixels, failOn: "error" }),
      ).toBuffer({ resolveWithObject: true }),
    );
    return { data: output.data, width: output.info.width, height: output.info.height };
  } catch (err) {
    // Fila cheia (503 BUSY) passa adiante; só erro do sharp vira "imagem inválida".
    if (err instanceof AppError) throw err;
    throw unsupported();
  }
}

/** Foto da OS: gira conforme a câmera, cabe em 1600 px, JPEG qualidade 80, sem metadados. */
export async function processPhoto(data: Buffer): Promise<ProcessedImage> {
  checkUpload(data, ["jpeg", "png", "webp"]);
  return reencode(data, (img) =>
    img
      .rotate()
      .resize({
        width: IMAGE_LIMITS.photoMaxSide,
        height: IMAGE_LIMITS.photoMaxSide,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 80, mozjpeg: true }),
  );
}

/** Logo: cabe em 600 px, PNG (mantém transparência). */
export async function processLogo(data: Buffer): Promise<ProcessedImage> {
  checkUpload(data, ["jpeg", "png", "webp"]);
  return reencode(data, (img) =>
    img
      .rotate()
      .resize({
        width: IMAGE_LIMITS.logoMaxSide,
        height: IMAGE_LIMITS.logoMaxSide,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png({ compressionLevel: 9 }),
  );
}

/**
 * Assinatura desenhada na tela: chega como "data:image/png;base64,..." (canvas.toDataURL).
 * Só PNG; tamanho limitado; regravada como PNG limpo.
 */
export async function processSignature(dataUrl: string): Promise<ProcessedImage> {
  if (dataUrl.length > IMAGE_LIMITS.maxSignatureDataUrlChars) throw tooLarge();
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw unsupported();
  const data = Buffer.from(match[1]!, "base64");
  checkUpload(data, ["png"]);
  const image = await reencode(data, (img) =>
    img
      .resize({
        width: IMAGE_LIMITS.signatureMaxWidth,
        height: IMAGE_LIMITS.signatureMaxHeight,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png({ compressionLevel: 9 }),
  );
  // Assinatura em branco (nenhum traço) não vale.
  const stats = await sharp(image.data).stats();
  const alpha = stats.channels[3];
  const blank = alpha ? alpha.max === 0 : stats.channels.every((c) => c.min === c.max);
  if (blank) {
    throw new AppError(400, "EMPTY_SIGNATURE", "A assinatura está em branco. Peça para assinar.");
  }
  return image;
}

/** Foto preparada para entrar no PDF: menor e mais leve (o PDF vai por e-mail). */
export async function photoForPdf(data: Buffer): Promise<Buffer> {
  return withImageSlot(() =>
    sharp(data, { limitInputPixels: IMAGE_LIMITS.maxInputPixels })
      .resize({ width: 900, height: 900, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 72, mozjpeg: true })
      .toBuffer(),
  );
}
