"use client";

/**
 * Avisos rápidos no canto superior direito da tela ("toast").
 * - useToasts() guarda a lista de avisos da tela; ToastViewport desenha.
 * - A área de avisos existe sempre (mesmo vazia), com aria-live, para o leitor de tela
 *   anunciar o aviso que aparecer. Aviso de erro usa role="alert" (anuncia na hora).
 * - Sucesso e informação somem sozinhos; erro fica até a pessoa fechar.
 * - Funciona nos dois temas (cores de tema-cores.css) e no celular (ocupa a largura).
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "success" | "error" | "info";
/** Link opcional no fim do aviso (ex.: "Abrir OS" depois de gerar a preventiva). */
export type ToastLink = { href: string; label: string };
export type Toast = { id: number; tone: ToastTone; text: string; link?: ToastLink };

/** Quanto tempo o aviso de sucesso/informação fica na tela. */
const AUTO_CLOSE_MS = 7_000;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  const show = useCallback(
    (tone: ToastTone, text: string, link?: ToastLink) => {
      const id = ++nextId.current;
      // No máximo 3 avisos ao mesmo tempo (os mais antigos saem).
      setToasts((list) => [...list.slice(-2), { id, tone, text, link }]);
      if (tone !== "error") {
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), AUTO_CLOSE_MS),
        );
      }
    },
    [dismiss],
  );

  // Ao sair da tela, cancela os relógios pendentes.
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  return { toasts, show, dismiss };
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div className="toast-viewport" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast toast-${toast.tone}`}
          role={toast.tone === "error" ? "alert" : undefined}
        >
          {toast.tone === "success" ? (
            <CheckCircle2 size={18} aria-hidden />
          ) : toast.tone === "error" ? (
            <AlertTriangle size={18} aria-hidden />
          ) : (
            <Info size={18} aria-hidden />
          )}
          <p>
            {toast.text}
            {toast.link && (
              <>
                {" "}
                <Link href={toast.link.href}>{toast.link.label}</Link>
              </>
            )}
          </p>
          <button
            type="button"
            className="toast-close"
            aria-label="Fechar aviso"
            onClick={() => onDismiss(toast.id)}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
