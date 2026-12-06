"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { canOpenOrders } from "@/lib/ordens";
import { OrderForm } from "../_components/order-form";

/** /os/nova — abertura de uma OS (gestão). Técnico e Financeiro veem o aviso de acesso. */
export default function NewOrderPage() {
  const { state } = useAuth();
  const session = state.status === "authenticated" ? state.session : null;
  if (session && !canOpenOrders(session.user.role, session.permissions)) {
    return (
      <div className="os-page">
        <div className="access-denied">
          <Lock size={26} />
          <h1>Abertura de OS é feita pela gestão</h1>
          <p>
            Seu perfil acompanha as ordens de serviço, mas não abre OS novas. Fale com o gestor da
            empresa se precisar de um atendimento.
          </p>
          <Link className="btn-secondary" href="/os">
            Voltar para a lista
          </Link>
        </div>
      </div>
    );
  }
  return <OrderForm />;
}
