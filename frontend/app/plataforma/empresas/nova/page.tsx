"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ArrowLeft, Copy, Loader2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";

export default function NewOrganizationPage() {
  const [name, setName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [plan, setPlan] = useState("BASIC");
  const [point, setPoint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [copied, setCopied] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch<{ organization: { id: string }; invitationUrl: string }>(
        "/api/v1/platform/organizations",
        {
          method: "POST",
          body: { name, ownerName, ownerEmail, plan, addons: point ? ["TIME_CLOCK"] : [] },
        },
      );
      setInvite(result.invitationUrl);
      setOrganizationId(result.organization.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível cadastrar a empresa.");
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    await navigator.clipboard.writeText(invite);
    setCopied(true);
  }
  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-6 lg:p-10">
      <Link
        href="/plataforma"
        className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-slate-100"
      >
        <ArrowLeft size={16} /> Voltar às empresas
      </Link>
      <div>
        <p className="text-xs font-semibold tracking-widest text-blue-400">PLATAFORMA / EMPRESAS</p>
        <h1 className="mt-2 text-3xl font-bold">Nova empresa</h1>
        <p className="mt-2 text-slate-400">Cadastre a conta e gere o convite do responsável.</p>
      </div>
      {invite ? (
        <section className="space-y-3 rounded-xl border border-emerald-800 bg-emerald-950/40 p-6">
          <h2 className="text-xl font-semibold">Empresa cadastrada</h2>
          <p className="text-slate-300">
            Copie e envie este link ao responsável. Ele vale por 7 dias e pode ser usado uma vez.
          </p>
          <div className="flex gap-2">
            <input
              readOnly
              value={invite}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
            />
            <button
              onClick={() => void copy()}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 text-white"
            >
              {" "}
              <Copy size={16} />
              {copied ? "Copiado" : "Copiar"}
            </button>
          </div>
          <div className="flex gap-4">
            <Link className="text-blue-300 underline" href="/plataforma">
              Voltar à lista
            </Link>
            <Link
              className="text-blue-300 underline"
              href={`/plataforma/empresas/${organizationId}`}
            >
              Abrir empresa
            </Link>
          </div>
        </section>
      ) : (
        <form
          onSubmit={submit}
          className="space-y-5 rounded-xl border border-slate-700 bg-slate-900 p-6"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2">
              <span>Nome da empresa</span>
              <input
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
              />
            </label>
            <label className="space-y-2">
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
            <label className="space-y-2">
              <span>Nome do responsável</span>
              <input
                required
                maxLength={120}
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
              />
            </label>
            <label className="space-y-2">
              <span>E-mail do responsável</span>
              <input
                type="email"
                required
                maxLength={254}
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
              />
            </label>
          </div>
          <label className="flex items-start gap-3 rounded-lg border border-slate-700 p-4">
            <input
              type="checkbox"
              checked={point}
              onChange={(e) => setPoint(e.target.checked)}
              className="mt-1"
            />
            <span>
              <b>Extra Ponto</b>
              <small className="mt-1 block text-slate-400">
                Ativa a opção no menu como “Em breve”.
              </small>
            </span>
          </label>
          {error && (
            <p role="alert" className="text-rose-300">
              {error}
            </p>
          )}
          <button
            disabled={busy}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 text-white py-2.5 font-semibold disabled:opacity-50"
          >
            {busy && <Loader2 size={16} className="animate-spin" />}Criar empresa e gerar convite
          </button>
        </form>
      )}
    </main>
  );
}
