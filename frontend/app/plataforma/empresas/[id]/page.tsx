"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { ArrowLeft, Copy, Loader2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";

type Detail = {
  id: string;
  name: string;
  plan: string;
  status: string;
  addons: string[];
  owner: { name: string; email: string } | null;
  activeUsers: number;
  invitationPending: boolean;
  createdAt: string;
};

/**
 * Ficha da empresa. A `key` recomeça a tela do zero quando a busca do topo leva de uma
 * empresa direto para outra: nome, plano e link de convite de uma nunca sobram na outra.
 */
export default function OrganizationDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <OrganizationDetail key={id} id={id} />;
}

function OrganizationDetail({ id }: { id: string }) {
  const [data, setData] = useState<Detail | null>(null);
  const [name, setName] = useState("");
  const [plan, setPlan] = useState("BASIC");
  const [point, setPoint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");
  const [copied, setCopied] = useState(false);
  // Carrega a empresa ao abrir a tela; o estado só muda no retorno da promessa.
  useEffect(() => {
    let cancelled = false;
    apiFetch<Detail>(`/api/v1/platform/organizations/${id}`)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setName(result.name);
        setPlan(result.plan);
        setPoint(result.addons.includes("TIME_CLOCK"));
        setError("");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : "Não foi possível carregar a empresa.");
      });
    return () => {
      cancelled = true;
    };
  }, [id]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch<Detail>(`/api/v1/platform/organizations/${id}`, {
        method: "PATCH",
        body: { name, plan, addons: point ? ["TIME_CLOCK"] : [] },
      });
      setData(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar as alterações.");
    } finally {
      setBusy(false);
    }
  }
  async function toggleStatus() {
    if (!data) return;
    setBusy(true);
    setError("");
    try {
      setData(
        await apiFetch<Detail>(`/api/v1/platform/organizations/${id}`, {
          method: "PATCH",
          body: { status: data.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" },
        }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível alterar a situação.");
    } finally {
      setBusy(false);
    }
  }
  async function generateInvite() {
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch<{ invitationUrl: string }>(
        `/api/v1/platform/organizations/${id}/invitations`,
        { method: "POST" },
      );
      setInvite(result.invitationUrl);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível gerar o convite.");
    } finally {
      setBusy(false);
    }
  }
  if (error && !data)
    return (
      <main className="p-8 text-rose-300" role="alert">
        {error}
      </main>
    );
  if (!data) return <main className="p-8 text-slate-400">Carregando empresa…</main>;
  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 p-6 lg:p-10">
      <Link
        href="/plataforma"
        className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-slate-100"
      >
        <ArrowLeft size={16} /> Voltar às empresas
      </Link>
      <header>
        <p className="text-xs font-semibold tracking-widest text-blue-400">PLATAFORMA / EMPRESAS</p>
        <h1 className="mt-2 text-3xl font-bold">{data.name}</h1>
        <p className="mt-2 text-slate-400">Dados da conta e acesso do responsável.</p>
      </header>
      <section className="grid gap-3 sm:grid-cols-3">
        <article className="rounded-xl border border-slate-700 bg-slate-900 p-4">
          <small className="text-slate-400">Plano</small>
          <p className="mt-1 font-semibold">{data.plan === "TEAM" ? "Equipe" : "Básico"}</p>
        </article>
        <article className="rounded-xl border border-slate-700 bg-slate-900 p-4">
          <small className="text-slate-400">Situação</small>
          <p className="mt-1 font-semibold">
            {data.status === "SUSPENDED"
              ? "Suspensa"
              : data.invitationPending
                ? "Convite pendente"
                : "Ativa"}
          </p>
        </article>
        <article className="rounded-xl border border-slate-700 bg-slate-900 p-4">
          <small className="text-slate-400">Usuários ativos</small>
          <p className="mt-1 font-semibold">{data.activeUsers}</p>
        </article>
      </section>
      <section className="space-y-5 rounded-xl border border-slate-700 bg-slate-900 p-6">
        <h2 className="text-xl font-semibold">Configurações da empresa</h2>
        <label className="block space-y-2">
          <span>Nome</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
          />
        </label>
        <label className="block space-y-2">
          <span>Plano</span>
          <select
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
          >
            <option value="BASIC">Básico</option>
            <option value="TEAM">Equipe</option>
          </select>
        </label>
        <label className="flex items-center gap-3 rounded-lg border border-slate-700 p-4">
          <input type="checkbox" checked={point} onChange={(e) => setPoint(e.target.checked)} />
          <span>
            <b>Extra Ponto</b>
            <small className="ml-2 text-slate-400">Em breve</small>
          </span>
        </label>
        <button
          disabled={busy}
          onClick={() => void save()}
          className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 text-white py-2.5 font-semibold disabled:opacity-50"
        >
          {busy && <Loader2 size={16} className="animate-spin" />}Salvar alterações
        </button>
      </section>
      <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-6">
        <h2 className="text-xl font-semibold">Responsável</h2>
        <p>{data.owner?.name ?? "—"}</p>
        <p className="text-slate-400">{data.owner?.email ?? "—"}</p>
        {data.invitationPending && (
          <button
            disabled={busy}
            onClick={() => void generateInvite()}
            className="rounded-lg border border-blue-500 px-4 py-2 text-blue-300 disabled:opacity-50"
          >
            Gerar novo convite
          </button>
        )}
        {invite && (
          <div className="flex gap-2">
            <input
              readOnly
              value={invite}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
            />
            <button
              onClick={() => {
                void navigator.clipboard.writeText(invite);
                setCopied(true);
              }}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 text-white"
            >
              <Copy size={16} />
              {copied ? "Copiado" : "Copiar"}
            </button>
          </div>
        )}
      </section>
      <section className="flex items-center justify-between rounded-xl border border-rose-900/70 bg-rose-950/20 p-5">
        <div>
          <h2 className="font-semibold">Acesso da empresa</h2>
          <p className="mt-1 text-sm text-slate-400">
            Suspender impede o login e invalida as sessões ativas.
          </p>
        </div>
        <button
          disabled={busy}
          onClick={() => void toggleStatus()}
          className="rounded-lg border border-rose-700 px-4 py-2 text-rose-300 disabled:opacity-50"
        >
          {data.status === "ACTIVE" ? "Suspender" : "Reativar"}
        </button>
      </section>
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
    </main>
  );
}
