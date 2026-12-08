"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { EquipmentFormPage } from "../_components/equipment-form";

/** Lê ?customerId= (atalho "Cadastrar" do seletor de equipamentos da OS e do orçamento). */
function NewEquipment() {
  const params = useSearchParams();
  return <EquipmentFormPage customerId={params.get("customerId") ?? undefined} />;
}

/** /equipamentos/novo — cadastro de um equipamento (já com o cliente, se veio na URL). */
export default function NewEquipmentPage() {
  return (
    // useSearchParams exige Suspense no Next.
    <Suspense>
      <NewEquipment />
    </Suspense>
  );
}
