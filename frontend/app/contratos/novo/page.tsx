"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ContractFormPage } from "../_components/contract-form";

/** Lê ?customerId= (atalho "Novo contrato" do detalhe do equipamento). */
function NewContract() {
  const params = useSearchParams();
  return <ContractFormPage customerId={params.get("customerId") ?? undefined} />;
}

/** /contratos/novo — cadastro de um contrato de manutenção. */
export default function NewContractPage() {
  return (
    // useSearchParams exige Suspense no Next.
    <Suspense>
      <NewContract />
    </Suspense>
  );
}
