"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Lock } from "lucide-react";
import { LoadState } from "@/components/cadastros";
import { quotePath, type QuoteDetail } from "@/lib/orcamentos";
import { useApiQuery } from "@/lib/use-api";
import { QuoteForm } from "../../_components/quote-form";

/** /orcamentos/[id]/editar — só rascunho e só a gestão (aprovado/recusado não muda mais). */
export default function EditQuotePage() {
  const { id } = useParams<{ id: string }>();
  const query = useApiQuery<QuoteDetail>(quotePath(id));
  const quote = query.data && query.data.id === id ? query.data : undefined;

  if (!quote) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/orcamentos" />
      </div>
    );
  }
  if (!quote.permissions.canEdit) {
    return (
      <div className="os-page">
        <div className="access-denied">
          <Lock size={26} />
          <h1>{quote.code} não pode ser editado</h1>
          <p>Orçamento aprovado ou recusado não muda mais, e perfis só de consulta não editam.</p>
          <Link className="btn-secondary" href={`/orcamentos/${encodeURIComponent(quote.id)}`}>
            Voltar para o orçamento
          </Link>
        </div>
      </div>
    );
  }
  // key: se o orçamento recarregar com outra versão, o formulário recomeça com os dados novos.
  return <QuoteForm key={quote.updatedAt} quote={quote} />;
}
