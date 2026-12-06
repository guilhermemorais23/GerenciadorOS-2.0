"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, apiFetch } from "./api";

/**
 * Devolve `value` só depois que ele parar de mudar por `delay` ms.
 * Usado na busca das listas: a API só é chamada quando a pessoa para de digitar.
 */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

type Result<T> = { key: string; data?: T; error?: ApiError };

export type ApiQuery<T> = {
  /** Último dado recebido. Durante uma nova busca continua com o anterior (a tela não pisca). */
  data: T | undefined;
  /** Verdadeiro enquanto a resposta do caminho atual não chegou. */
  loading: boolean;
  /** Erro da requisição atual (some ao tentar de novo). */
  error: ApiError | undefined;
  /** Busca de novo o mesmo caminho (botão "Tentar de novo", depois de arquivar etc.). */
  reload: () => void;
};

/**
 * Faz GET em `path` sempre que ele muda e guarda o resultado.
 * - O estado só muda quando a resposta chega (nada de setState direto no efeito);
 * - "carregando" é calculado: a última resposta é de outro caminho, ou ainda não veio;
 * - a requisição anterior é cancelada, então uma resposta velha nunca sobrescreve a nova.
 * `path` null = não buscar nada (ex.: sem permissão).
 */
export function useApiQuery<T>(path: string | null): ApiQuery<T> {
  const [result, setResult] = useState<Result<T> | null>(null);
  const [lastData, setLastData] = useState<T | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const key = path === null ? null : `${attempt}|${path}`;

  useEffect(() => {
    if (path === null || key === null) return;
    const controller = new AbortController();
    apiFetch<T>(path, { signal: controller.signal })
      .then((data) => {
        setResult({ key, data });
        setLastData(data);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const error =
          err instanceof ApiError
            ? err
            : new ApiError(0, "UNKNOWN", "Erro inesperado. Tente de novo.");
        setResult({ key, error });
      });
    return () => controller.abort();
  }, [path, key]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const current = result && result.key === key ? result : null;
  return {
    data: lastData,
    loading: key !== null && !current,
    error: current?.error,
    reload,
  };
}
