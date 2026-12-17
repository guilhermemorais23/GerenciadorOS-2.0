"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Loader2, LogIn } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

/** Aceita só caminhos internos em ?next= (evita redirecionar para outro site). */
function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { state, login } = useAuth();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Já está logado? Vai direto para o sistema.
  // Destino depende do tipo de sessão: dono da plataforma vai para /plataforma.
  const sessionKind = state.status === "authenticated" ? state.session.kind : null;
  useEffect(() => {
    if (sessionKind) {
      router.replace(sessionKind === "platform" ? "/plataforma" : next);
    }
  }, [sessionKind, next, router]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Informe e-mail e senha.");
      return;
    }
    setSubmitting(true);
    try {
      const session = await login(email, password);
      router.replace(session.kind === "platform" ? "/plataforma" : next);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.code === "VALIDATION_ERROR"
            ? "Confira o e-mail informado."
            : err.message
          : "Erro inesperado. Tente novamente.",
      );
      setSubmitting(false);
    }
  };

  return (
    <form className="login-card" onSubmit={handleSubmit} noValidate>
      <div className="login-brand">
        <BrandLogo size={64} />
      </div>
      <div className="login-heading">
        <h1>Entrar</h1>
        <p>Acesse a gestão de ordens de serviço da sua empresa.</p>
      </div>

      {error && (
        <div className="login-error" role="alert">
          {error}
        </div>
      )}

      <label htmlFor="email">E-mail</label>
      <input
        id="email"
        className="form-input"
        type="email"
        autoComplete="username"
        placeholder="voce@empresa.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        disabled={submitting}
        autoFocus
      />

      <label htmlFor="password">Senha</label>
      <div className="login-password">
        <input
          id="password"
          className="form-input"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          placeholder="Sua senha"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={submitting}
        />
        <button
          type="button"
          className="login-toggle"
          onClick={() => setShowPassword(!showPassword)}
          aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
        >
          {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>

      <button type="submit" className="btn-primary login-submit" disabled={submitting}>
        {submitting ? <Loader2 size={17} className="spin" /> : <LogIn size={17} />}
        {submitting ? "Entrando..." : "Entrar"}
      </button>

      <Link href="/conheca" className="login-about">
        Conheça o Gerenciador OS 2.0
      </Link>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="login-page">
      {/* useSearchParams exige Suspense no Next. */}
      <Suspense>
        <LoginForm />
      </Suspense>
    </div>
  );
}
