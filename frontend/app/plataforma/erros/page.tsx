"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Loader2, TriangleAlert } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";

/** Grupo de erro como vem de GET /api/v1/platform/errors. */
type SystemError = {
  id: string;
  method: string;
  route: string;
  errorName: string;
  message: string;
  organizationName: string | null;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
};
type ErrorList = {
  items: SystemError[];
  total: number;
  /** null quando a tela mostra um erro só (aberto pela busca). */
  open: number | null;
  page: number;
  pageSize: number;
};
type Status = "open" | "resolved" | "all";

const TABS: { id: Status; label: string }[] = [
  { id: "open", label: "Em aberto" },
  { id: "resolved", label: "Resolvidos" },
  { id: "all", label: "Todos" },
];

const when = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** Um erro só, com o stack, como vem de GET /api/v1/platform/errors/:id. */
type SystemErrorDetail = SystemError & { stack: string | null };

const NO_STACK = "(sem detalhes técnicos)";

export default function PlatformErrorsPage() {
  return (
    // useSearchParams exige Suspense no Next.
    <Suspense fallback={null}>
      <ErrorsFromUrl />
    </Suspense>
  );
}

/** ?erro=id (vem da busca do topo) abre a tela só com aquele erro, já com os detalhes. */
function ErrorsFromUrl() {
  const focusId = useSearchParams().get("erro");
  return <PlatformErrors key={focusId ?? "lista"} focusId={focusId} />;
}

/** Painel de erros inesperados do sistema, agrupados, para o dono da plataforma. */
function PlatformErrors({ focusId }: { focusId: string | null }) {
  const [status, setStatus] = useState<Status>("open");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ErrorList | null>(null);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(focusId);
  const [stack, setStack] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  // Muda para forçar recarregar a lista depois de resolver um erro.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const request: Promise<ErrorList> = focusId
      ? apiFetch<SystemErrorDetail>(`/api/v1/platform/errors/${encodeURIComponent(focusId)}`).then(
          (item) => {
            if (!cancelled) setStack({ [item.id]: item.stack ?? NO_STACK });
            return { items: [item], total: 1, open: null, page: 1, pageSize: 20 };
          },
        )
      : apiFetch<ErrorList>(`/api/v1/platform/errors?status=${status}&page=${page}&pageSize=20`);
    request
      .then((data) => {
        if (cancelled) return;
        setResult(data);
        setError("");
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof ApiError ? err.message : "Não foi possível carregar os erros.");
      });
    return () => {
      cancelled = true;
    };
  }, [focusId, status, page, reloadKey]);

  // Abre/fecha os detalhes; busca o stack só na primeira vez.
  async function toggle(id: string) {
    if (expanded === id) return setExpanded(null);
    setExpanded(id);
    if (stack[id] !== undefined) return;
    try {
      const detail = await apiFetch<{ stack: string | null }>(`/api/v1/platform/errors/${id}`);
      setStack((s) => ({ ...s, [id]: detail.stack ?? NO_STACK }));
    } catch {
      setStack((s) => ({ ...s, [id]: "Não foi possível carregar os detalhes." }));
    }
  }

  async function resolve(id: string) {
    setBusy(id);
    try {
      await apiFetch(`/api/v1/platform/errors/${id}/resolve`, { method: "POST" });
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível marcar como resolvido.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 p-6 lg:p-10">
      <header>
        <p className="text-xs font-semibold tracking-widest text-blue-400">PLATAFORMA</p>
        <h1 className="mt-2 text-3xl font-bold">Erros do sistema</h1>
        <p className="mt-2 text-slate-400">
          Falhas inesperadas, agrupadas. Você recebe um e-mail quando um erro novo aparece ou quando
          um erro resolvido volta.
        </p>
      </header>

      {focusId ? (
        <p className="text-sm text-slate-400">
          Mostrando só o erro escolhido na busca.{" "}
          <Link href="/plataforma/erros" className="font-semibold text-blue-300 hover:underline">
            Ver todos os erros
          </Link>
        </p>
      ) : (
        <div className="flex flex-wrap gap-2" role="tablist">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={status === tab.id}
              onClick={() => {
                setStatus(tab.id);
                setPage(1);
              }}
              className={`rounded-lg border px-4 py-2 text-sm ${
                status === tab.id
                  ? "border-blue-500 bg-blue-600/20 text-blue-200"
                  : "border-slate-700 text-slate-300 hover:bg-slate-800"
              }`}
            >
              {tab.label}
              {tab.id === "open" && result && result.open !== null ? ` (${result.open})` : ""}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p
          className="rounded-xl border border-rose-800 bg-rose-950/40 p-4 text-rose-300"
          role="alert"
        >
          {error}
        </p>
      )}
      {!error && !result && <p className="text-slate-400">Carregando erros…</p>}

      {result && result.items.length === 0 && (
        <div className="rounded-xl border border-slate-700 bg-slate-900 p-10 text-center text-slate-400">
          <CheckCircle2 className="mx-auto mb-3 text-emerald-400" />
          <p>{status === "open" ? "Nenhum erro em aberto. Tudo certo!" : "Nenhum erro aqui."}</p>
        </div>
      )}

      {!!result?.items.length && (
        <ul className="space-y-3">
          {result.items.map((item) => (
            <li
              key={item.id}
              className={`rounded-xl border bg-slate-900 p-4 ${
                item.resolvedAt ? "border-slate-700 opacity-75" : "border-rose-900/70"
              }`}
            >
              <div className="flex flex-wrap items-start gap-3">
                {item.resolvedAt ? (
                  <CheckCircle2
                    size={20}
                    className="mt-0.5 text-emerald-400"
                    aria-label="Resolvido"
                  />
                ) : (
                  <TriangleAlert
                    size={20}
                    className="mt-0.5 text-rose-400"
                    aria-label="Em aberto"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm text-slate-300">
                    {item.method} {item.route}
                  </p>
                  <p className="mt-1 break-words font-semibold">
                    {item.errorName}: {item.message}
                  </p>
                  <p className="mt-2 text-xs text-slate-400">
                    {item.count}× · primeira vez {when(item.firstSeenAt)} · última{" "}
                    {when(item.lastSeenAt)}
                    {item.organizationName ? ` · empresa: ${item.organizationName}` : ""}
                    {item.resolvedAt ? ` · resolvido em ${when(item.resolvedAt)}` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => void toggle(item.id)}
                    className="flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800"
                    aria-expanded={expanded === item.id}
                  >
                    Detalhes{" "}
                    {expanded === item.id ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>
                  {!item.resolvedAt && (
                    <button
                      onClick={() => void resolve(item.id)}
                      disabled={busy === item.id}
                      className="flex items-center gap-1 rounded-lg bg-emerald-700 px-3 text-white py-1.5 text-sm font-semibold hover:bg-emerald-600 disabled:opacity-50"
                    >
                      {busy === item.id ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <CheckCircle2 size={15} />
                      )}
                      Marcar resolvido
                    </button>
                  )}
                </div>
              </div>
              {expanded === item.id && (
                <pre className="mt-3 max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-300">
                  {stack[item.id] ?? "Carregando…"}
                </pre>
              )}
            </li>
          ))}
        </ul>
      )}

      {result && result.total > result.pageSize && (
        <div className="flex justify-end gap-2">
          <button
            className="rounded border border-slate-600 px-3 py-1 disabled:opacity-40"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Anterior
          </button>
          <span className="px-2 py-1 text-slate-400">Página {page}</span>
          <button
            className="rounded border border-slate-600 px-3 py-1 disabled:opacity-40"
            disabled={page * result.pageSize >= result.total}
            onClick={() => setPage(page + 1)}
          >
            Próxima
          </button>
        </div>
      )}
    </main>
  );
}
