"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { readCustomerPrefill } from "@/lib/chamados";
import { CustomerFormPage } from "../_components/customer-form";

/**
 * /clientes/novo — cadastro de um cliente novo.
 * Aceita ?name=&phone=&returnTo= (vindo do chamado avulso): já preenche nome e telefone e,
 * ao salvar, volta para a tela de origem (só telas deste sistema).
 */
function NewClientForm() {
  const params = useSearchParams();
  return <CustomerFormPage prefill={readCustomerPrefill(params)} />;
}

export default function NewClientPage() {
  return (
    // useSearchParams exige Suspense no Next.
    <Suspense>
      <NewClientForm />
    </Suspense>
  );
}
