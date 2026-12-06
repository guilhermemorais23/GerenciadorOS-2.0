"use client";

import { useParams } from "next/navigation";
import { ServiceFormPage } from "../_components/service-form";

/** /servicos/[id] — edição de um serviço existente (mesmo formulário do cadastro). */
export default function EditServicePage() {
  const { id } = useParams<{ id: string }>();
  return <ServiceFormPage id={id} />;
}
