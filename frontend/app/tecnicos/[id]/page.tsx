"use client";

import { useParams } from "next/navigation";
import { TechnicianFormPage } from "../_components/technician-form";

/** /tecnicos/[id] — edição de um técnico existente (mesmo formulário do cadastro). */
export default function EditTechnicianPage() {
  const { id } = useParams<{ id: string }>();
  return <TechnicianFormPage id={id} />;
}
