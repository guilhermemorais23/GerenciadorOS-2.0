"use client";

/** /chamados/novo — registro rápido de um chamado (só quem tem tickets:write). */
import { ReadOnlyNotice } from "@/components/cadastros";
import { useAuth } from "@/lib/auth";
import { TicketForm } from "../_components/ticket-form";

export default function NewTicketPage() {
  const { can } = useAuth();
  if (!can("tickets:write")) {
    return (
      <div className="os-page">
        <ReadOnlyNotice listHref="/chamados" noun="chamados" />
      </div>
    );
  }
  return <TicketForm />;
}
