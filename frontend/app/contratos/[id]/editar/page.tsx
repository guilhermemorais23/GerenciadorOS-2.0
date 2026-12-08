"use client";

import { useParams } from "next/navigation";
import { ContractFormPage } from "../../_components/contract-form";

/** /contratos/[id]/editar — edição do contrato (mesmo formulário do cadastro). */
export default function EditContractPage() {
  const { id } = useParams<{ id: string }>();
  return <ContractFormPage id={id} />;
}
