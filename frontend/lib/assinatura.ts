/**
 * Regras puras do quadro de assinatura (app/os/_components/signature-pad.tsx).
 * Os traços são guardados como pontos NORMALIZADOS (0..1 da largura e da altura do quadro).
 * Assim, quando o quadro muda de tamanho (girar o celular, redimensionar a janela, aparecer
 * a barra de rolagem), o desenho é refeito no tamanho novo em vez de ser apagado.
 * Testado em tests/assinatura.test.ts.
 */

/** Ponto de um traço, em fração do quadro: x e y de 0 a 1. */
export type SignaturePoint = { x: number; y: number };
/** Um traço = da hora que o dedo encosta até soltar. Um toque sem arrastar tem 1 ponto. */
export type SignatureStroke = SignaturePoint[];
/** Tamanho do quadro na tela, em pixels CSS. */
export type PadSize = { width: number; height: number };

/** Prende o valor entre 0 e 1 (o dedo pode sair do quadro com o ponteiro capturado). */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Tamanho utilizável? (quadro escondido ou ainda sem layout tem largura 0.) */
export function isUsableSize(size: PadSize): boolean {
  return (
    Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0
  );
}

/**
 * Posição em pixels (relativa ao canto do quadro) -> ponto normalizado (0..1).
 * Quadro sem tamanho -> null (não dá para normalizar; o ponto é ignorado).
 */
export function normalizePoint(x: number, y: number, size: PadSize): SignaturePoint | null {
  if (!isUsableSize(size)) return null;
  return { x: clamp01(x / size.width), y: clamp01(y / size.height) };
}

/** Ponto normalizado -> posição em pixels no quadro do tamanho `size`. */
export function scalePoint(point: SignaturePoint, size: PadSize): { x: number; y: number } {
  return { x: point.x * size.width, y: point.y * size.height };
}

/** Todos os traços no tamanho novo (usado para redesenhar depois de redimensionar). */
export function scaleStrokes(
  strokes: readonly SignatureStroke[],
  size: PadSize,
): { x: number; y: number }[][] {
  return strokes.map((stroke) => stroke.map((p) => scalePoint(p, size)));
}

/** Ninguém desenhou nada? (sem traço, ou só traços sem ponto nenhum.) */
export function isSignatureEmpty(strokes: readonly SignatureStroke[]): boolean {
  return strokes.every((stroke) => stroke.length === 0);
}

/**
 * O quadro mudou de tamanho o bastante para refazer o desenho? Ignora diferenças de até
 * 1 px (arredondamento do navegador), para não redesenhar à toa.
 */
export function padResized(before: PadSize, after: PadSize): boolean {
  return Math.abs(after.width - before.width) > 1 || Math.abs(after.height - before.height) > 1;
}
