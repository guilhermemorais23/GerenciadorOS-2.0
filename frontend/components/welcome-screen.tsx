"use client";

/**
 * Boas-vindas do 1º acesso da empresa: ocupa a tela inteira no lugar do sistema enquanto
 * `organization.needsSetup` for verdadeiro (o servidor só manda true para quem tem
 * settings:manage). "Salvar e começar" e "Preencher depois" encerram as boas-vindas; depois
 * a sessão é recarregada e o sistema aparece. Dá para sair (logout) sem preencher.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogOut, RefreshCw } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { CompanyForm } from "@/components/company-form";
import { useAuth } from "@/lib/auth";
import { companyPaths, validateUserName, type Company } from "@/lib/empresa";
import { firstName } from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";

export function WelcomeScreen({ userName: sessionName }: { userName: string }) {
  const { logout, refresh } = useAuth();
  const router = useRouter();
  const query = useApiQuery<Company>(companyPaths.company);
  const [leaving, setLeaving] = useState(false);
  // Passo 1: nome da pessoa. Passo 2: dados da empresa (o formulário continua montado,
  // só escondido no passo 1, para o "Voltar" não perder nada).
  const [step, setStep] = useState<1 | 2>(1);
  const [userName, setUserName] = useState(sessionName);
  const [nameError, setNameError] = useState("");
  const name = firstName(userName);

  function goNext(event: React.FormEvent) {
    event.preventDefault();
    const problem = validateUserName(userName);
    setNameError(problem);
    if (!problem) setStep(2);
  }

  const leave = async () => {
    setLeaving(true);
    await logout().catch(() => undefined);
    router.replace("/login");
  };

  return (
    <main className="welcome-screen">
      <div className="welcome-card">
        <BrandLogo showText />
        {step === 1 ? (
          <>
            <h1>Bem-vindo!</h1>
            <p>Como podemos chamar você?</p>
            <form className="company-form" onSubmit={goNext} noValidate>
              <label className="pdf-field" htmlFor="welcome-user-name">
                <span>Seu nome *</span>
                <input
                  id="welcome-user-name"
                  className="form-input"
                  autoComplete="name"
                  maxLength={240}
                  placeholder="Ex.: Mariana Souza"
                  value={userName}
                  aria-invalid={nameError ? true : undefined}
                  onChange={(e) => {
                    setUserName(e.target.value);
                    setNameError("");
                  }}
                />
                {nameError && <small className="cad-field-error">{nameError}</small>}
              </label>
              <div className="pdf-settings-actions company-actions">
                <button type="submit" className="btn-primary">
                  Continuar
                </button>
              </div>
            </form>
          </>
        ) : (
          <>
            <h1>Prazer, {name}!</h1>
            <p>
              Agora conte sobre a sua empresa. Esses dados aparecem nos relatórios em PDF enviados
              aos clientes. Só o nome é obrigatório, e você pode mudar tudo depois em Configurações.
            </p>
          </>
        )}
        <div hidden={step !== 2}>
          {query.data ? (
            <CompanyForm
              initial={query.data}
              mode="welcome"
              userName={userName}
              onBack={() => setStep(1)}
              // A sessão é recarregada: needsSetup vira false e o sistema aparece.
              onDone={() => void refresh()}
            />
          ) : query.error ? (
            <div className="cad-notice danger" role="alert">
              {query.error.message}{" "}
              <button type="button" className="pdf-link-btn" onClick={query.reload}>
                <RefreshCw size={14} aria-hidden /> Tentar de novo
              </button>
            </div>
          ) : (
            <div className="detail-empty" role="status">
              <Loader2 size={16} className="spin" aria-hidden /> Carregando…
            </div>
          )}
        </div>
        <button
          type="button"
          className="welcome-logout"
          disabled={leaving}
          onClick={() => void leave()}
        >
          <LogOut size={15} aria-hidden /> {leaving ? "Saindo…" : "Sair"}
        </button>
      </div>
    </main>
  );
}
