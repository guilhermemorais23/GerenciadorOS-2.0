"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import { Activity, Loader2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type Invitation = { organization: { id: string; name: string }; email: string; ownerName: string };
const invalidMessage = "Convite inválido ou expirado. Peça um novo link a quem te convidou.";

export default function AcceptInvitationPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { refresh } = useAuth();
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Consulta o convite ao abrir o link; qualquer falha mostra a mesma mensagem genérica.
  useEffect(() => {
    let cancelled = false;
    apiFetch<Invitation>(`/api/v1/invitations/${encodeURIComponent(token)}`)
      .then((result) => {
        if (cancelled) return;
        setInvite(result);
        setName(result.ownerName);
      })
      .catch(() => {
        if (!cancelled) setError(invalidMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("A senha precisa ter pelo menos 8 caracteres.");
      return;
    }
    if (password !== confirmation) {
      setError("As senhas não coincidem.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/v1/invitations/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        body: { name: name.trim(), password },
      });
      await refresh();
      router.replace("/");
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === "INVITATION_INVALID"
          ? invalidMessage
          : err instanceof ApiError
            ? err.message
            : "Não foi possível aceitar o convite.",
      );
      setBusy(false);
    }
  }
  return (
    <main className="grid min-h-screen place-items-center p-5">
      <section className="w-full max-w-lg space-y-5 rounded-2xl border border-slate-700 bg-slate-900 p-7 shadow-2xl">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-950 text-blue-300">
            <Activity size={22} />
          </span>
          <div>
            <b>Gerenciador OS</b>
            <p className="text-xs text-slate-400">Ativação de acesso</p>
          </div>
        </div>
        {invite ? (
          <>
            <div>
              <h1 className="text-2xl font-bold">Ative sua conta</h1>
              <p className="mt-2 text-slate-400">
                Convite para <b className="text-slate-200">{invite.organization.name}</b>
              </p>
              <p className="mt-1 text-sm text-slate-400">{invite.email}</p>
            </div>
            <form onSubmit={submit} className="space-y-4">
              <label className="block space-y-2">
                <span>Seu nome</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                />
              </label>
              <label className="block space-y-2">
                <span>Crie uma senha</span>
                <input
                  required
                  minLength={8}
                  maxLength={128}
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                />
              </label>
              <label className="block space-y-2">
                <span>Confirme a senha</span>
                <input
                  required
                  minLength={8}
                  maxLength={128}
                  type="password"
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                />
              </label>
              {error && (
                <p role="alert" className="text-sm text-rose-300">
                  {error}
                </p>
              )}
              <button
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-white py-3 font-semibold disabled:opacity-50"
              >
                {busy && <Loader2 size={17} className="animate-spin" />}Definir senha e entrar
              </button>
            </form>
          </>
        ) : (
          <p role="alert" className="text-rose-300">
            {error || "Validando convite…"}
          </p>
        )}
      </section>
    </main>
  );
}
