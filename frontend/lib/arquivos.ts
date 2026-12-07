/**
 * Arquivos no navegador: abrir PDF em outra aba, baixar, comprimir foto antes do envio e
 * calcular o SHA-256 de um arquivo. Usa APIs do navegador (window, canvas, crypto), por
 * isso só roda nas telas; as contas puras ficam em lib/relatorio.ts (com testes).
 */
import type { BlobResult } from "./api";
import { bufferToHex, filenameFromDisposition, fitWithin, PHOTO_MAX_SIDE } from "./relatorio";

/** Endereços locais (blob:) ficam válidos por 1 minuto — tempo para o leitor de PDF carregar. */
const OBJECT_URL_TTL_MS = 60_000;

/** Baixa um arquivo já carregado (link temporário com download=nome). */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_TTL_MS);
}

/**
 * Abre um PDF da API numa nova aba. A aba é aberta JÁ no clique (antes de baixar), senão o
 * bloqueador de pop-up do navegador barra; quando o arquivo chega, a aba recebe o endereço
 * local. Se o navegador não deixou abrir a aba, o arquivo é baixado.
 */
export async function openPdfInNewTab(load: () => Promise<BlobResult>, fallbackName: string) {
  const tab = window.open("", "_blank");
  if (tab) {
    // A aba nova não precisa de acesso a esta página.
    tab.opener = null;
    try {
      tab.document.title = "Carregando o PDF…";
      tab.document.body.textContent = "Carregando o PDF…";
    } catch {
      // Alguns navegadores não deixam escrever na aba nova; segue sem o aviso.
    }
  }
  try {
    const { blob, disposition } = await load();
    const pdf =
      blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
    if (!tab || tab.closed) {
      downloadBlob(pdf, filenameFromDisposition(disposition, fallbackName));
      return;
    }
    const url = URL.createObjectURL(pdf);
    tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_TTL_MS);
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/** Baixa um PDF da API com o nome que o servidor mandou (ou o `fallbackName`). */
export async function downloadPdf(load: () => Promise<BlobResult>, fallbackName: string) {
  const { blob, disposition } = await load();
  downloadBlob(blob, filenameFromDisposition(disposition, fallbackName));
}

/**
 * Comprime a foto no navegador antes de enviar (JPEG, lado maior até 1600 px, qualidade
 * 0,8): no celular, uma foto de 4 MB vira ~300 KB. Gira conforme o EXIF. Se o navegador
 * não conseguir ler a imagem (ex.: HEIC fora do Safari), devolve o arquivo original e o
 * servidor decide se aceita.
 */
export async function compressPhoto(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  try {
    const size = fitWithin(bitmap.width, bitmap.height, PHOTO_MAX_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // Fundo branco: PNG transparente não fica preto ao virar JPEG.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.8),
    );
    return blob ?? file;
  } finally {
    bitmap.close();
  }
}

/** O navegador tem a conta de SHA-256? (só em https ou localhost). */
export function canHashFiles(): boolean {
  return typeof crypto !== "undefined" && Boolean(crypto.subtle);
}

/** SHA-256 do arquivo, calculado aqui no navegador (o arquivo não sai do aparelho). */
export async function sha256OfFile(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return bufferToHex(digest);
}
