/**
 * Cliente HTTP central da API. Todas as chamadas ao backend passam por aqui:
 * - URL base vinda de NEXT_PUBLIC_API_URL (sem URL fixa espalhada pelas telas);
 * - envia o cookie de sessão (credentials: "include");
 * - converte erros da API em ApiError com código e mensagem legível;
 * - timeout para a tela não ficar carregando para sempre.
 */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3333").replace(
  /\/$/,
  "",
);

const DEFAULT_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Corpo em JSON. */
  body?: unknown;
  /**
   * Corpo em bytes crus (upload de foto e logo): vai como está, com o Content-Type do
   * arquivo (ex.: image/jpeg). Não é multipart nem JSON — é o formato que a API espera.
   */
  raw?: { data: Blob; type: string };
  /** Cabeçalhos extras (ex.: x-photo-caption com a legenda da foto). */
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
};

/** Faz a requisição e devolve a resposta OK; qualquer falha vira ApiError. */
async function request(path: string, options: RequestOptions): Promise<Response> {
  const { method = "GET", body, raw, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const contentType: Record<string, string> = raw
    ? { "Content-Type": raw.type }
    : body === undefined
      ? {}
      : { "Content-Type": "application/json" };
  const merged = { ...options.headers, ...contentType };
  const headers = Object.keys(merged).length > 0 ? merged : undefined;

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      credentials: "include",
      headers,
      body: raw ? raw.data : body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (options.signal?.aborted) throw err;
    const timedOut = timeout.aborted;
    throw new ApiError(
      0,
      timedOut ? "TIMEOUT" : "NETWORK_ERROR",
      timedOut
        ? "O servidor demorou para responder. Tente novamente."
        : "Não foi possível conectar ao servidor. Verifique se a API está rodando.",
    );
  }

  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const error = (data as { error?: { code?: string; message?: string; details?: unknown } })
      ?.error;
    throw new ApiError(
      response.status,
      error?.code ?? `HTTP_${response.status}`,
      error?.message ?? "Erro inesperado. Tente novamente.",
      error?.details,
    );
  }
  return response;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await request(path, options);
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  return data as T;
}

/** Arquivo baixado da API (PDF, foto, assinatura, logo). */
export type BlobResult = {
  blob: Blob;
  /** Cabeçalho Content-Disposition, quando o navegador deixa ler (pode vir null). */
  disposition: string | null;
};

/**
 * GET de um arquivo (PDF, imagem). A API não deixa outra origem usar a imagem direto num
 * <img src> (Cross-Origin-Resource-Policy), então o arquivo vem por fetch com o cookie e a
 * tela cria um endereço local (URL.createObjectURL) para mostrar.
 */
export async function apiFetchBlob(
  path: string,
  options: Pick<RequestOptions, "signal" | "timeoutMs"> = {},
): Promise<BlobResult> {
  const response = await request(path, { timeoutMs: 60_000, ...options });
  return {
    blob: await response.blob(),
    disposition: response.headers.get("Content-Disposition"),
  };
}
