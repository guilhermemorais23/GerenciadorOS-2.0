"use client";

import { useEffect, useImperativeHandle, useRef, type PointerEvent, type Ref } from "react";
import { Eraser } from "lucide-react";
import {
  isSignatureEmpty,
  normalizePoint,
  padResized,
  scalePoint,
  scaleStrokes,
  type PadSize,
  type SignatureStroke,
} from "@/lib/assinatura";

/**
 * Cor do traço. Fica FIXA (azul-escuro) nos dois temas de propósito: a imagem vai para o
 * PDF, que é branco. O quadro tem fundo claro também no tema escuro, então o traço é
 * sempre legível na tela.
 */
const INK = "#1e3a8a";
const LINE_WIDTH = 2.6;
/** Limite de densidade de pixels: deixa o traço nítido sem gerar PNG enorme. */
const MAX_PIXEL_RATIO = 2;

/** Tamanho do quadro na tela (pixels CSS). */
function padSize(canvas: HTMLCanvasElement): PadSize {
  const rect = canvas.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

/**
 * Ajusta a resolução do canvas ao tamanho na tela e prepara o pincel. Mudar width/height
 * do canvas apaga o que estava desenhado: quem chama redesenha os traços depois.
 */
function setupCanvas(canvas: HTMLCanvasElement, size: PadSize) {
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  canvas.width = Math.max(1, Math.round(size.width * ratio));
  canvas.height = Math.max(1, Math.round(size.height * ratio));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = LINE_WIDTH;
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
}

/** Bolinha no ponto (um toque sem arrastar, ou o começo de um traço). */
function drawDot(ctx: CanvasRenderingContext2D, p: { x: number; y: number }) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, LINE_WIDTH / 2, 0, Math.PI * 2);
  ctx.fill();
}

/** Linha passando pelos pontos, em ordem. */
function drawLine(ctx: CanvasRenderingContext2D, points: { x: number; y: number }[]) {
  if (points.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const p of points.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.stroke();
}

export type SignaturePadHandle = {
  /** Ninguém desenhou nada desde a última limpeza? */
  isEmpty: () => boolean;
  /** PNG com fundo transparente e traço escuro ("data:image/png;base64,..."). */
  toDataUrl: () => string;
  clear: () => void;
};

/**
 * Quadro para assinar com o dedo, caneta ou mouse (pointer events). touch-action: none
 * impede que o arrastar role a página enquanto a pessoa assina no celular.
 * Os traços ficam guardados em fração do quadro (lib/assinatura.ts): se o quadro mudar de
 * tamanho (girar o celular, redimensionar a janela), o desenho é refeito no tamanho novo.
 */
export function SignaturePad({
  ref,
  label,
  onChange,
}: {
  ref?: Ref<SignaturePadHandle>;
  /** Texto para leitores de tela (ex.: "Quadro de assinatura do cliente"). */
  label: string;
  /** A pessoa começou um traço ou limpou o quadro (o formulário tira o aviso de erro). */
  onChange?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Todos os traços desde a última limpeza, em pontos normalizados (0..1).
  const strokes = useRef<SignatureStroke[]>([]);
  // Traço em andamento: qual dedo/caneta desenha e em qual posição da lista ele está.
  const active = useRef<{ pointerId: number; index: number } | null>(null);
  // Tamanho em que o canvas foi preparado pela última vez.
  const size = useRef<PadSize>({ width: 0, height: 0 });

  /** Prepara o canvas no tamanho atual e redesenha todos os traços guardados. */
  function redraw(canvas: HTMLCanvasElement) {
    const next = padSize(canvas);
    size.current = next;
    setupCanvas(canvas, next);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    for (const stroke of scaleStrokes(strokes.current, next)) {
      if (stroke.length === 0) continue;
      drawDot(ctx, stroke[0]);
      drawLine(ctx, stroke);
    }
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    redraw(canvas);
    // Mudou de tamanho: refaz o desenho no tamanho novo (antes ele era apagado em silêncio).
    const observer = new ResizeObserver(() => {
      if (padResized(size.current, padSize(canvas))) redraw(canvas);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
    // redraw só lê refs: rodar uma vez, na montagem, basta.
  }, []);

  /** Apaga o desenho (botão Limpar). */
  function clear() {
    strokes.current = [];
    active.current = null;
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    onChange?.();
  }

  useImperativeHandle(ref, () => ({
    isEmpty: () => isSignatureEmpty(strokes.current),
    toDataUrl: () => canvasRef.current?.toDataURL("image/png") ?? "",
    clear,
  }));

  /** Posição do evento -> ponto normalizado no quadro (null se o quadro não tem tamanho). */
  function point(event: PointerEvent<HTMLCanvasElement> | globalThis.PointerEvent) {
    const rect = canvasRef.current!.getBoundingClientRect();
    return normalizePoint(event.clientX - rect.left, event.clientY - rect.top, {
      width: rect.width,
      height: rect.height,
    });
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    // Só o botão principal (ou dedo/caneta); ignora um segundo dedo no meio do traço.
    if (event.button !== 0 || active.current) return;
    const p = point(event);
    if (!p) return;
    event.preventDefault();
    const canvas = canvasRef.current!;
    canvas.setPointerCapture(event.pointerId);
    strokes.current.push([p]);
    active.current = { pointerId: event.pointerId, index: strokes.current.length - 1 };
    // Um toque sem arrastar vira um ponto.
    const ctx = canvas.getContext("2d")!;
    drawDot(ctx, scalePoint(p, size.current));
    onChange?.();
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const current = active.current;
    if (!current || current.pointerId !== event.pointerId) return;
    event.preventDefault();
    const stroke = strokes.current[current.index];
    if (!stroke) return;
    const ctx = canvasRef.current!.getContext("2d")!;
    // Eventos "agrupados" deixam a curva suave mesmo com o dedo rápido.
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const events = coalesced.length ? coalesced : [event.nativeEvent];
    const start = stroke.length - 1;
    for (const e of events) {
      const p = point(e);
      if (p) stroke.push(p);
    }
    // Desenha só o pedaço novo (do último ponto anterior até o fim).
    drawLine(
      ctx,
      stroke.slice(start).map((p) => scalePoint(p, size.current)),
    );
  }

  function up(event: PointerEvent<HTMLCanvasElement>) {
    if (active.current?.pointerId === event.pointerId) active.current = null;
  }

  return (
    <div className="sig-pad">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={label}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <span className="sig-pad-guide" aria-hidden>
        Assine aqui
      </span>
      <button type="button" className="sig-pad-clear" onClick={clear}>
        <Eraser size={15} aria-hidden /> Limpar
      </button>
    </div>
  );
}
