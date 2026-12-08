"use client";

/** Pedaços pequenos usados na lista e no detalhe dos chamados. */
import { useEffect, useState } from "react";
import { AlertTriangle, Clock3 } from "lucide-react";
import { URGENCY_LABELS, URGENCY_TONES, waitingBadge, type TicketUrgency } from "@/lib/chamados";

/**
 * Hora atual que se atualiza sozinha a cada minuto (para o selo "há X horas" andar com a
 * tela aberta). O estado só muda no relógio, nunca direto no efeito.
 */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Selo de urgência. Urgente é cheio em vermelho com ícone (não depende só da cor). */
export function UrgencyBadge({ urgency }: { urgency: TicketUrgency }) {
  const title = `Urgência: ${URGENCY_LABELS[urgency]}`;
  if (urgency === "URGENT") {
    return (
      <span className="badge ticket-urgent-badge" title={title}>
        <AlertTriangle size={13} aria-hidden /> {URGENCY_LABELS.URGENT}
      </span>
    );
  }
  return (
    <span className={`badge badge-${URGENCY_TONES[urgency]}`} title={title}>
      {URGENCY_LABELS[urgency]}
    </span>
  );
}

/** Selo "há X horas" do chamado Novo parado: cinza (< 1 h), âmbar (horas), vermelho (dias). */
export function WaitingBadge({ now, createdAt }: { now: number; createdAt: string }) {
  const badge = waitingBadge(now, createdAt);
  const tone = badge.tone === "late" ? "red" : badge.tone === "waiting" ? "amber" : "gray";
  return (
    <span className={`badge badge-${tone} ticket-waiting`} title="Tempo desde o registro">
      <Clock3 size={12} aria-hidden /> {badge.text}
    </span>
  );
}
