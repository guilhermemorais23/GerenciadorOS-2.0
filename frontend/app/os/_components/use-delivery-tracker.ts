"use client";

import { useCallback, useEffect, useRef } from "react";
import { ApiError } from "@/lib/api";
import {
  POLL_INTERVAL_MS,
  deliveriesApi,
  pollStep,
  type PollStep,
  type ReportDelivery,
} from "@/lib/envios";

/** Espera `ms` ou desiste na hora se o acompanhamento for cancelado. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Cancelado", "AbortError"));
      },
      { once: true },
    );
  });
}

export type TrackedOutcome = {
  step: Exclude<PollStep, "continue">;
  /** Último estado lido do envio (null se nenhuma consulta deu certo). */
  delivery: ReportDelivery | null;
};

/**
 * Acompanha envios do PDF que estão na fila: consulta o envio a cada ~2 s, por no máximo
 * ~2 min, e chama `onDone` (com o `meta` dado no pedido) quando ele sai (SENT), falha
 * (FAILED) ou o tempo acaba.
 * - Ao sair da tela, todos os acompanhamentos param sem erro (AbortController).
 * - Pedir para acompanhar o mesmo envio duas vezes não abre uma segunda consulta.
 */
export function useDeliveryTracker<M>(
  orderId: string,
  onDone: (outcome: TrackedOutcome, meta: M) => void,
) {
  const running = useRef(new Map<string, AbortController>());
  // onDone mais recente numa ref: o acompanhamento em andamento chama a versão atual.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  // Saiu da tela (ou trocou de OS): para tudo.
  useEffect(() => {
    const map = running.current;
    return () => {
      for (const controller of map.values()) controller.abort();
      map.clear();
    };
  }, [orderId]);

  return useCallback(
    (deliveryId: string, meta: M) => {
      if (running.current.has(deliveryId)) return;
      const controller = new AbortController();
      running.current.set(deliveryId, controller);
      const startedAt = Date.now();

      void (async () => {
        let last: ReportDelivery | null = null;
        try {
          for (;;) {
            await wait(POLL_INTERVAL_MS, controller.signal);
            let status: string | null = null;
            try {
              last = await deliveriesApi.get(orderId, deliveryId, controller.signal);
              status = last.status;
            } catch (err) {
              if (controller.signal.aborted) return;
              // Sem acesso ou envio sumiu (4xx): não adianta insistir; para em silêncio.
              if (err instanceof ApiError && err.status >= 400 && err.status < 500) return;
              // Rede ou servidor fora: tenta de novo na próxima volta (até o limite).
            }
            const step = pollStep({ status, startedAt, now: Date.now() });
            if (step !== "continue") {
              onDoneRef.current({ step, delivery: last }, meta);
              return;
            }
          }
        } catch {
          // Cancelado (saiu da tela): nada a fazer.
        } finally {
          if (running.current.get(deliveryId) === controller) running.current.delete(deliveryId);
        }
      })();
    },
    [orderId],
  );
}
