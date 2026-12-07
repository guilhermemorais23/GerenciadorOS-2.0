"use client";

/**
 * Janela simples (modal) para confirmações curtas: marcar como pago, aprovar e recusar
 * orçamento. Usa o mesmo visual da janela de envio do PDF (.pdf-dialog*).
 * Esc ou toque no fundo escuro fecham; o foco vai para a janela ao abrir.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function SimpleDialog({
  id,
  title,
  description,
  busy = false,
  onClose,
  children,
}: {
  /** Id base (o título vira `${id}-title`). */
  id: string;
  title: string;
  description?: ReactNode;
  /** Salvando: não fecha no Esc nem no fundo (evita perder a resposta do servidor). */
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  return (
    <div
      className="pdf-dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={ref}
        className="pdf-dialog simple-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
      >
        <header className="pdf-dialog-head">
          <div>
            <h2 id={`${id}-title`}>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button
            type="button"
            className="pdf-dialog-close"
            aria-label="Fechar"
            disabled={busy}
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
