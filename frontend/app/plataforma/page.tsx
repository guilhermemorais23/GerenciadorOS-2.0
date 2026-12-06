"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Building2, Plus, Search } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";

type Company = {
  id: string;
  name: string;
  plan: string;
  status: string;
  addons: string[];
  owner: { name: string; email: string } | null;
  activeUsers: number;
  displayStatus: string;
  createdAt: string;
};
type Result = {
  items: Company[];
  total: number;
  page: number;
  pageSize: number;
  counters: { total: number; active: number; suspended: number; invitationsPending: number };
};

export default function PlatformOrganizationsPage() {
  const [result, setResult] = useState<Result | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  // Busca a lista sempre que a página ou a busca mudam. O estado só é alterado no retorno
  // da promessa, e respostas antigas são descartadas para não sobrescrever uma busca mais nova.
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (search.trim()) params.set("search", search.trim());
    apiFetch<Result>(`/api/v1/platform/organizations?${params}`)
      .then((data) => {
        if (cancelled) return;
        setResult(data);
        setError("");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : "Não foi possível carregar as empresas.");
      });
    return () => {
      cancelled = true;
    };
  }, [page, search]);

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 p-6 lg:p-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-widest text-blue-400">PLATAFORMA</p>
          <h1 className="mt-2 text-3xl font-bold">Empresas</h1>
          <p className="mt-2 text-slate-400">Gerencie planos, convites e acesso das empresas.</p>
        </div>
        <Link
          href="/plataforma/empresas/nova"
          className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 text-white py-2.5 font-semibold hover:bg-blue-500"
        >
          <Plus size={18} /> Nova empresa
        </Link>
      </header>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Total", result?.counters.total],
          ["Ativas", result?.counters.active],
          ["Suspensas", result?.counters.suspended],
          ["Convites pendentes", result?.counters.invitationsPending],
        ].map(([label, value]) => (
          <article
            key={String(label)}
            className="rounded-xl border border-slate-700 bg-slate-900 p-5"
          >
            <p className="text-sm text-slate-400">{label}</p>
            <b className="mt-2 block text-3xl">{value ?? "—"}</b>
          </article>
        ))}
      </section>
      <section className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 p-4">
          <h2 className="font-semibold">Contas cadastradas</h2>
          <label className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2">
            <Search size={16} className="text-slate-400" />
            <input
              className="w-56 bg-transparent outline-none"
              placeholder="Buscar nome ou e-mail"
              value={search}
              onChange={(event) => {
                setPage(1);
                setSearch(event.target.value);
              }}
            />
          </label>
        </div>
        {error && (
          <p className="p-5 text-rose-300" role="alert">
            {error}
          </p>
        )}
        {!error && !result && <p className="p-5 text-slate-400">Carregando empresas…</p>}
        {!error && result?.items.length === 0 && (
          <div className="p-10 text-center text-slate-400">
            <Building2 className="mx-auto mb-3" />
            <p>Nenhuma empresa encontrada.</p>
          </div>
        )}
        {!!result?.items.length && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-400">
                <tr>
                  <th className="p-4">Empresa</th>
                  <th className="p-4">Responsável</th>
                  <th className="p-4">Plano</th>
                  <th className="p-4">Extras</th>
                  <th className="p-4">Situação</th>
                  <th className="p-4">Usuários</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((company) => (
                  <tr key={company.id} className="border-t border-slate-800 hover:bg-slate-800/60">
                    <td className="p-4">
                      <Link
                        className="font-semibold text-blue-300 hover:underline"
                        href={`/plataforma/empresas/${company.id}`}
                      >
                        {company.name}
                      </Link>
                      <p className="mt-1 text-xs text-slate-500">
                        {new Date(company.createdAt).toLocaleDateString("pt-BR")}
                      </p>
                    </td>
                    <td className="p-4">
                      {company.owner ? (
                        <>
                          {company.owner.name}
                          <p className="text-xs text-slate-400">{company.owner.email}</p>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="p-4">{company.plan === "TEAM" ? "Equipe" : "Básico"}</td>
                    <td className="p-4">{company.addons.length ? "Ponto" : "—"}</td>
                    <td className="p-4">
                      {company.displayStatus === "INVITATION_PENDING"
                        ? "Convite pendente"
                        : company.status === "SUSPENDED"
                          ? "Suspensa"
                          : "Ativa"}
                    </td>
                    <td className="p-4">{company.activeUsers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {result && result.total > result.pageSize && (
          <div className="flex justify-end gap-2 border-t border-slate-700 p-4">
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
      </section>
    </main>
  );
}
