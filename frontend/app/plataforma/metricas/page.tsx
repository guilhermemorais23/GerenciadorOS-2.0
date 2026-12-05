"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, PauseCircle } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";

/** Resposta de GET /api/v1/platform/metrics. */
type Metrics = {
  generatedAt: string;
  companiesPerMonth: { month: string; count: number }[];
  plans: { basic: number; team: number; withTimeClock: number };
  invitations: {
    sent: number;
    accepted: number;
    expiredUnused: number;
    avgHoursToAccept: number | null;
  };
  usage: {
    id: string;
    name: string;
    plan: string;
    status: string;
    workOrdersThisMonth: number;
    lastAccessAt: string | null;
    inactive: boolean;
  }[];
  inactiveDays: number;
  errors: { open: number; groupsLast7Days: number; occurrencesLast7Days: number };
};

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2026-12" -> "dez/26". */
function monthLabel(key: string) {
  const [year, month] = key.split("-");
  return `${MONTHS[Number(month) - 1]}/${year!.slice(2)}`;
}

/** Tempo médio até ativar, em texto: "3,5 h" ou "2,1 dias". */
function formatHours(hours: number | null) {
  if (hours === null) return "—";
  if (hours < 48) return `${hours.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
  return `${(hours / 24).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias`;
}

function formatLastAccess(iso: string | null) {
  if (!iso) return "Nunca acessou";
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/** Cartão de número simples. */
function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <article className="rounded-xl border border-slate-700 bg-slate-900 p-5">
      <p className="text-sm text-slate-400">{label}</p>
      <b className="mt-2 block text-3xl">{value}</b>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </article>
  );
}

/**
 * Barras de "empresas novas por mês": uma série, uma cor (azul do sistema), cantos
 * arredondados só no topo, valor no hover e tabela escondida para leitores de tela.
 */
function CompaniesChart({ data }: { data: Metrics["companiesPerMonth"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <figure className="m-0">
      <div className="relative flex h-48 items-end gap-2 border-b border-slate-600 px-1">
        {data.map((d, i) => (
          <div
            key={d.month}
            className="relative flex h-full flex-1 cursor-default items-end justify-center"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            {hover === i && (
              <div
                role="tooltip"
                className="absolute -top-1 z-10 -translate-y-full whitespace-nowrap rounded-md border border-slate-600 bg-slate-950 px-2 py-1 text-xs shadow-lg"
              >
                <span className="text-slate-400">{monthLabel(d.month)}: </span>
                <b>
                  {d.count} {d.count === 1 ? "empresa" : "empresas"}
                </b>
              </div>
            )}
            <div
              className="w-full max-w-12 rounded-t transition-opacity"
              style={{
                height: `${(d.count / max) * 100}%`,
                minHeight: d.count ? 4 : 0,
                background: "#3a8cff",
                opacity: hover === null || hover === i ? 1 : 0.55,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-2 px-1 text-xs text-slate-400">
        {data.map((d) => (
          <span key={d.month} className="flex-1 text-center">
            {monthLabel(d.month)}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>Empresas novas por mês</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.month}>
              <th>{monthLabel(d.month)}</th>
              <td>{d.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export default function PlatformMetricsPage() {
  const [data, setData] = useState<Metrics | null>(null);
  const [error, setError] = useState("");

  // Carrega as métricas ao abrir a tela; o estado só muda no retorno da promessa.
  useEffect(() => {
    let cancelled = false;
    apiFetch<Metrics>("/api/v1/platform/metrics")
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (!cancelled)
          setError(
            err instanceof ApiError ? err.message : "Não foi possível carregar as métricas.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const inactive = data?.usage.filter((u) => u.inactive).length ?? 0;
  const newThisMonth = data?.companiesPerMonth.at(-1)?.count ?? 0;
  // Empresas paradas primeiro; depois quem mais usou no mês.
  const usage = [...(data?.usage ?? [])].sort(
    (a, b) =>
      Number(b.inactive) - Number(a.inactive) || b.workOrdersThisMonth - a.workOrdersThisMonth,
  );

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 p-6 lg:p-10">
      <header>
        <p className="text-xs font-semibold tracking-widest text-blue-400">PLATAFORMA</p>
        <h1 className="mt-2 text-3xl font-bold">Métricas</h1>
        <p className="mt-2 text-slate-400">Como as empresas estão chegando e usando o sistema.</p>
      </header>

      {error && (
        <p
          className="rounded-xl border border-rose-800 bg-rose-950/40 p-4 text-rose-300"
          role="alert"
        >
          {error}
        </p>
      )}
      {!error && !data && <p className="text-slate-400">Carregando métricas…</p>}

      {data && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Empresas novas no mês" value={newThisMonth} />
            <Stat
              label="Planos"
              value={`${data.plans.basic + data.plans.team}`}
              hint={`${data.plans.basic} Básico · ${data.plans.team} Equipe · ${data.plans.withTimeClock} com Ponto`}
            />
            <Stat
              label="Empresas paradas"
              value={inactive}
              hint={`Sem nenhum acesso há ${data.inactiveDays} dias ou mais`}
            />
            <Link href="/plataforma/erros" className="block">
              <Stat
                label="Erros em aberto"
                value={data.errors.open}
                hint={`${data.errors.occurrencesLast7Days} ocorrências (abertos e resolvidos) nos últimos 7 dias`}
              />
            </Link>
          </section>

          <section className="grid gap-4 lg:grid-cols-5">
            <article className="rounded-xl border border-slate-700 bg-slate-900 p-5 lg:col-span-3">
              <h2 className="font-semibold">Empresas novas por mês</h2>
              <p className="mb-6 text-xs text-slate-500">Últimos 6 meses</p>
              <CompaniesChart data={data.companiesPerMonth} />
            </article>
            <article className="rounded-xl border border-slate-700 bg-slate-900 p-5 lg:col-span-2">
              <h2 className="mb-4 font-semibold">Convites</h2>
              <dl className="grid grid-cols-2 gap-4">
                <div>
                  <dt className="text-sm text-slate-400">Enviados</dt>
                  <dd className="m-0 text-2xl font-bold">{data.invitations.sent}</dd>
                </div>
                <div>
                  <dt className="text-sm text-slate-400">Aceitos</dt>
                  <dd className="m-0 text-2xl font-bold">{data.invitations.accepted}</dd>
                </div>
                <div>
                  <dt className="text-sm text-slate-400">Vencidos sem uso</dt>
                  <dd className="m-0 text-2xl font-bold">{data.invitations.expiredUnused}</dd>
                </div>
                <div>
                  <dt className="text-sm text-slate-400">Tempo médio até ativar</dt>
                  <dd className="m-0 text-2xl font-bold">
                    {formatHours(data.invitations.avgHoursToAccept)}
                  </dd>
                </div>
              </dl>
              <p className="mt-4 text-xs text-slate-500">
                Cada &quot;gerar novo link&quot; conta como um convite enviado.
              </p>
            </article>
          </section>

          <section className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900">
            <div className="border-b border-slate-700 p-4">
              <h2 className="font-semibold">Uso por empresa</h2>
              <p className="text-xs text-slate-500">
                OS criadas neste mês e último acesso de qualquer usuário da empresa.
              </p>
            </div>
            {usage.length === 0 ? (
              <p className="p-5 text-slate-400">Nenhuma empresa cadastrada ainda.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase text-slate-400">
                    <tr>
                      <th className="p-4">Empresa</th>
                      <th className="p-4">Plano</th>
                      <th className="p-4">Situação</th>
                      <th className="p-4 text-right">OS no mês</th>
                      <th className="p-4">Último acesso</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.map((u) => (
                      <tr key={u.id} className="border-t border-slate-800 hover:bg-slate-800/60">
                        <td className="p-4">
                          <Link
                            className="font-semibold text-blue-300 hover:underline"
                            href={`/plataforma/empresas/${u.id}`}
                          >
                            {u.name}
                          </Link>
                        </td>
                        <td className="p-4">{u.plan === "TEAM" ? "Equipe" : "Básico"}</td>
                        <td className="p-4">
                          {u.status === "SUSPENDED" ? (
                            <span className="inline-flex items-center gap-1.5 text-slate-400">
                              <PauseCircle size={15} /> Suspensa
                            </span>
                          ) : u.inactive ? (
                            <span className="inline-flex items-center gap-1.5 text-amber-300">
                              <AlertTriangle size={15} /> Parada
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-emerald-300">
                              <CheckCircle2 size={15} /> Em uso
                            </span>
                          )}
                        </td>
                        <td className="p-4 text-right tabular-nums">{u.workOrdersThisMonth}</td>
                        <td className="p-4 text-slate-300">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock3 size={14} className="text-slate-500" />
                            {formatLastAccess(u.lastAccessAt)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
