"use client";

import { useParams } from "next/navigation";
import { CustomerFormPage } from "../_components/customer-form";

/** /clientes/[id] — edição de um cliente existente (mesmo formulário do cadastro). */
export default function EditClientPage() {
  const { id } = useParams<{ id: string }>();
  return <CustomerFormPage id={id} />;
}
