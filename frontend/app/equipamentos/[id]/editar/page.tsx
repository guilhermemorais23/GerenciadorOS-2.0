"use client";

import { useParams } from "next/navigation";
import { EquipmentFormPage } from "../../_components/equipment-form";

/** /equipamentos/[id]/editar — edição do equipamento (mesmo formulário do cadastro). */
export default function EditEquipmentPage() {
  const { id } = useParams<{ id: string }>();
  return <EquipmentFormPage id={id} />;
}
