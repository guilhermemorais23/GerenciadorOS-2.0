"use client";

/** /chamados/[id]/editar — edição do chamado enquanto está em aberto (Novo ou Em análise). */
import Link from "next/link";
import { useParams } from "next/navigation";
import { LoadState } from "@/components/cadastros";
import { ticketPath, type TicketDetail } from "@/lib/chamados";
import { useApiQuery } from "@/lib/use-api";
import { TicketForm } from "../../_components/ticket-form";

export default function EditTicketPage() {
  const { id } = useParams<{ id: string }>();
  const query = useApiQuery<TicketDetail>(ticketPath(id));
  const ticket = query.data && query.data.id === id ? query.data : undefined;

  if (!ticket) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/chamados" />
      </div>
    );
  }
  if (!ticket.permissions.canEdit) {
    // Convertido, cancelado ou sem permissão: não dá para editar.
    return (
      <div className="os-page">
        <div className="cad-notice info" role="status">
          O chamado {ticket.code} não pode ser editado (já foi convertido ou cancelado).{" "}
          <Link href={`/chamados/${encodeURIComponent(ticket.id)}`}>Voltar ao chamado</Link>
        </div>
      </div>
    );
  }
  // key: se outro chamado abrir na mesma tela, o formulário recomeça com os dados certos.
  return <TicketForm key={ticket.id} ticket={ticket} />;
}
