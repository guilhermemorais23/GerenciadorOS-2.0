// Testes das regras puras do quadro de assinatura (lib/assinatura.ts): normalizar e escalar
// pontos (o desenho sobrevive à mudança de tamanho do quadro) e saber se está em branco.
import { describe, expect, it } from "vitest";
import {
  isSignatureEmpty,
  isUsableSize,
  normalizePoint,
  padResized,
  scalePoint,
  scaleStrokes,
} from "../lib/assinatura";

describe("normalizar pontos", () => {
  it("converte pixels em fração do quadro", () => {
    expect(normalizePoint(150, 95, { width: 300, height: 190 })).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizePoint(0, 0, { width: 300, height: 190 })).toEqual({ x: 0, y: 0 });
    expect(normalizePoint(300, 190, { width: 300, height: 190 })).toEqual({ x: 1, y: 1 });
  });

  it("prende em 0..1 o ponto que sai do quadro (ponteiro capturado)", () => {
    expect(normalizePoint(-20, 400, { width: 300, height: 190 })).toEqual({ x: 0, y: 1 });
    expect(normalizePoint(Number.NaN, 10, { width: 300, height: 190 })).toEqual({
      x: 0,
      y: 10 / 190,
    });
  });

  it("ignora o ponto quando o quadro não tem tamanho", () => {
    expect(normalizePoint(10, 10, { width: 0, height: 190 })).toBeNull();
    expect(normalizePoint(10, 10, { width: 300, height: 0 })).toBeNull();
    expect(normalizePoint(10, 10, { width: Number.NaN, height: 190 })).toBeNull();
    expect(isUsableSize({ width: 300, height: 190 })).toBe(true);
    expect(isUsableSize({ width: -1, height: 190 })).toBe(false);
  });
});

describe("escalar pontos (redimensionar o quadro)", () => {
  it("leva o ponto normalizado para o tamanho novo", () => {
    expect(scalePoint({ x: 0.5, y: 0.25 }, { width: 640, height: 190 })).toEqual({
      x: 320,
      y: 47.5,
    });
  });

  it("normalizar e escalar no mesmo tamanho devolve o ponto original", () => {
    const size = { width: 343, height: 190 };
    const p = normalizePoint(123.4, 56.7, size)!;
    const back = scalePoint(p, size);
    expect(back.x).toBeCloseTo(123.4, 9);
    expect(back.y).toBeCloseTo(56.7, 9);
  });

  it("girar o celular mantém o desenho na mesma posição relativa", () => {
    const retrato = { width: 343, height: 190 };
    const paisagem = { width: 760, height: 190 };
    const p = normalizePoint(343 / 4, 95, retrato)!;
    expect(scalePoint(p, paisagem)).toEqual({ x: 190, y: 95 });
  });

  it("escala todos os traços, preservando a ordem e os pontos soltos", () => {
    const strokes = [
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      [{ x: 0.5, y: 0.5 }],
    ];
    expect(scaleStrokes(strokes, { width: 200, height: 100 })).toEqual([
      [
        { x: 0, y: 0 },
        { x: 200, y: 100 },
      ],
      [{ x: 100, y: 50 }],
    ]);
    // Não mexe nos pontos guardados (continuam normalizados).
    expect(strokes[0][1]).toEqual({ x: 1, y: 1 });
  });
});

describe("assinatura em branco", () => {
  it("sem traço é em branco", () => {
    expect(isSignatureEmpty([])).toBe(true);
    expect(isSignatureEmpty([[]])).toBe(true);
  });

  it("um toque (1 ponto) ou um traço já conta como assinado", () => {
    expect(isSignatureEmpty([[{ x: 0.2, y: 0.3 }]])).toBe(false);
    expect(
      isSignatureEmpty([
        [],
        [
          { x: 0.1, y: 0.1 },
          { x: 0.4, y: 0.6 },
        ],
      ]),
    ).toBe(false);
  });

  it("redimensionar não muda o 'em branco' (os traços continuam guardados)", () => {
    const strokes = [[{ x: 0.2, y: 0.3 }]];
    scaleStrokes(strokes, { width: 900, height: 190 });
    expect(isSignatureEmpty(strokes)).toBe(false);
  });
});

describe("quando redesenhar", () => {
  it("ignora diferença de até 1 px (arredondamento)", () => {
    expect(padResized({ width: 343, height: 190 }, { width: 343.6, height: 190 })).toBe(false);
    expect(padResized({ width: 343, height: 190 }, { width: 344, height: 191 })).toBe(false);
  });

  it("redesenha quando a largura ou a altura muda de verdade", () => {
    expect(padResized({ width: 343, height: 190 }, { width: 328, height: 190 })).toBe(true);
    expect(padResized({ width: 343, height: 190 }, { width: 343, height: 220 })).toBe(true);
    expect(padResized({ width: 0, height: 0 }, { width: 343, height: 190 })).toBe(true);
  });
});
