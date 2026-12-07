"use client";

import { useEffect, useImperativeHandle, useRef, type PointerEvent, type Ref } from "react";
import { Eraser } from "lucide-react";

/**
 * Cor do traço. Fica FIXA (azul-escuro) nos dois temas de propósito: a imagem vai para o
 * PDF, que é branco. O quadro tem fundo claro também no tema escuro, então o traço é
 * sempre legível na tela.
 */
const INK = "#1e3a8a";
const LINE_WIDTH = 2.6;
/** Limite de densidade de pixels: deixa o traço nítido sem gerar PNG enorme. */
const MAX_PIXEL_RATIO = 2;

/** Ajusta a resolução do canvas ao tamanho na tela e prepara o pincel (apaga o desenho). */
function setupCanvas(canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  canvas.width = Math.max(1, Math.round(rect.width * ratio));
  canvas.height = Math.max(1, Math.round(rect.height * ratio));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = LINE_WIDTH;
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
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
 * Girar o celular muda a largura do quadro e apaga o desenho (a pessoa assina de novo).
 */
export function SignaturePad({
  ref,
  label,
}: {
  ref?: Ref<SignaturePadHandle>;
  /** Texto para leitores de tela (ex.: "Quadro de assinatura do cliente"). */
  label: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Traço em andamento: qual dedo/caneta e o último ponto.
  const stroke = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const inked = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setupCanvas(canvas);
    inked.current = false;
    let width = canvas.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const next = canvas.getBoundingClientRect().width;
      if (Math.abs(next - width) > 1) {
        width = next;
        setupCanvas(canvas);
        inked.current = false;
      }
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  /** Apaga o desenho (botão Limpar). */
  function clear() {
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    inked.current = false;
  }

  useImperativeHandle(ref, () => ({
    isEmpty: () => !inked.current,
    toDataUrl: () => canvasRef.current?.toDataURL("image/png") ?? "",
    clear,
  }));

  function point(event: PointerEvent<HTMLCanvasElement> | globalThis.PointerEvent) {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    // Só o botão principal (ou dedo/caneta); ignora um segundo dedo no meio do traço.
    if (event.button !== 0 || stroke.current) return;
    event.preventDefault();
    const canvas = canvasRef.current!;
    canvas.setPointerCapture(event.pointerId);
    const p = point(event);
    stroke.current = { pointerId: event.pointerId, ...p };
    // Um toque sem arrastar vira um ponto.
    const ctx = canvas.getContext("2d")!;
    ctx.beginPath();
    ctx.arc(p.x, p.y, LINE_WIDTH / 2, 0, Math.PI * 2);
    ctx.fill();
    inked.current = true;
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const current = stroke.current;
    if (!current || current.pointerId !== event.pointerId) return;
    event.preventDefault();
    const ctx = canvasRef.current!.getContext("2d")!;
    // Eventos "agrupados" deixam a curva suave mesmo com o dedo rápido.
    const events = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent];
    ctx.beginPath();
    ctx.moveTo(current.x, current.y);
    let last = { x: current.x, y: current.y };
    for (const e of events.length ? events : [event.nativeEvent]) {
      last = point(e);
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
    stroke.current = { pointerId: current.pointerId, ...last };
  }

  function up(event: PointerEvent<HTMLCanvasElement>) {
    if (stroke.current?.pointerId === event.pointerId) stroke.current = null;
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
