"use client";

import { useEffect, useState } from "react";
import { apiFetchBlob } from "./api";

type BlobState = { key: string; url?: string; failed?: boolean };

/**
 * Baixa uma imagem da API (com o cookie da sessão) e devolve um endereço local (blob:)
 * para usar no <img>. A API não deixa a imagem ser usada direto num <img src> de outra
 * origem. O endereço é liberado (revokeObjectURL) quando o caminho muda ou a tela fecha.
 * `path` null = não buscar.
 */
export function useBlobUrl(path: string | null): {
  url: string | null;
  loading: boolean;
  failed: boolean;
} {
  const [state, setState] = useState<BlobState | null>(null);

  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    let url: string | null = null;
    apiFetchBlob(path, { signal: controller.signal })
      .then(({ blob }) => {
        // Resposta que chegou depois da troca/desmontagem: não cria endereço que ninguém libera.
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setState({ key: path, url });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ key: path, failed: true });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);

  // Só vale a resposta do caminho atual (a anterior já teve o endereço liberado).
  const current = state && state.key === path ? state : null;
  return {
    url: current?.url ?? null,
    loading: path !== null && !current,
    failed: Boolean(current?.failed),
  };
}
