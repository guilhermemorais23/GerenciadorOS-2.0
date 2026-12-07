"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { canWriteQuotes } from "@/lib/orcamentos";
import { QuoteForm } from "../_components/quote-form";

/** /orcamentos/novo — novo orçamento (gestão). Outros perfis veem o aviso de acesso. */
export default function NewQuotePage() {
  const { state } = useAuth();
  const session = state.status === "authenticated" ? state.session : null;
  // Quem cria orçamento é a gestão com quotes:write (o servidor confere de novo).
  if (session && !canWriteQuotes(session.user.role, session.permissions)) {
    return (
      <div className="os-page">
        <div className="access-denied">
          <Lock size={26} />
          <h1>Orçamentos são feitos pela gestão</h1>
          <p>Seu perfil pode consultar os orçamentos, mas não criar novos.</p>
          <Link className="btn-secondary" href="/orcamentos">
            Voltar para a lista
          </Link>
        </div>
      </div>
    );
  }
  return <QuoteForm />;
}
