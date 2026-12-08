"use client";

/**
 * "Gerar OS" da preventiva, usado na lista de contratos e no detalhe.
 * - 201 (criou) e 200 (já existia) são iguais para a pessoa: aviso "OS-xxxxx criada" com o
 *   link para abrir a OS, e a tela recarrega.
 * - O botão fica desligado enquanto envia (busyId), então duplo toque não manda duas vezes
 *   (e o servidor também não cria duas: é idempotente pelo período).
 * - 409 (cedo demais, contrato vencido/cancelado): mostra a mensagem do servidor e recarrega,
 *   porque a tela pode estar desatualizada.
 */
import { useState } from "react";
import type { ToastLink, ToastTone } from "@/components/toast";
import { ApiError } from "@/lib/api";
import { contractsApi, generatedMessage } from "@/lib/contratos";

export function useGeneratePreventive(
  show: (tone: ToastTone, text: string, link?: ToastLink) => void,
  onDone: () => void,
) {
  const [busyId, setBusyId] = useState<string | null>(null);

  async function generate(contractId: string, period: string) {
    if (busyId) return;
    setBusyId(contractId);
    try {
      const result = await contractsApi.generate(contractId, period);
      show("success", generatedMessage(result), {
        href: `/os/${encodeURIComponent(result.workOrder.id)}`,
        label: "Abrir OS",
      });
      onDone();
    } catch (err) {
      show(
        "error",
        err instanceof ApiError ? err.message : "Não foi possível gerar a OS. Tente de novo.",
      );
      if (err instanceof ApiError && err.status === 409) onDone();
    } finally {
      setBusyId(null);
    }
  }

  return { busyId, generate };
}
