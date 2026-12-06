"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Lock } from "lucide-react";
import { LoadState } from "@/components/cadastros";
import { orderPath, type WorkOrderDetail } from "@/lib/ordens";
import { useApiQuery } from "@/lib/use-api";
import { OrderForm } from "../../_components/order-form";

/** /os/[id]/editar — edição da OS (a gestão edita tudo; o técnico, descrição e itens). */
export default function EditOrderPage() {
  const { id } = useParams<{ id: string }>();
  const query = useApiQuery<WorkOrderDetail>(orderPath(id));
  const order = query.data && query.data.id === id ? query.data : undefined;

  if (!order) {
    return (
      <div className="os-page">
        <LoadState error={query.error} onRetry={query.reload} listHref="/os" />
      </div>
    );
  }
  if (!order.permissions.canEdit) {
    return (
      <div className="os-page">
        <div className="access-denied">
          <Lock size={26} />
          <h1>{order.code} não pode ser editada</h1>
          <p>OS concluída ou cancelada não muda mais, e perfis só de consulta não editam OS.</p>
          <Link className="btn-secondary" href={`/os/${encodeURIComponent(order.id)}`}>
            Voltar para a OS
          </Link>
        </div>
      </div>
    );
  }
  // key: se a OS recarregar com outra versão, o formulário recomeça com os dados novos.
  return <OrderForm key={order.updatedAt} order={order} />;
}
