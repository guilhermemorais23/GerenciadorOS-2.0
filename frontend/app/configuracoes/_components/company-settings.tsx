"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { CompanyForm } from "@/components/company-form";
import { useAuth } from "@/lib/auth";
import { companyPaths, type Company } from "@/lib/empresa";
import { useApiQuery } from "@/lib/use-api";

/**
 * Configurações › Dados da empresa (GET/PATCH /api/v1/settings/company; só settings:manage).
 * Mesmo formulário das boas-vindas. Vazio fica vazio: nada aqui é dado de exemplo.
 */
export function CompanySettingsSection() {
  // Depois de salvar, relê a sessão: o nome da empresa no menu lateral muda na hora.
  const { refresh } = useAuth();
  const query = useApiQuery<Company>(companyPaths.company);
  return (
    <>
      <div className="settings-section-head">
        <h2>Dados da empresa</h2>
        <p>Estas informações aparecem nos relatórios em PDF enviados aos clientes.</p>
      </div>
      {query.data ? (
        <CompanyForm initial={query.data} mode="settings" onDone={() => void refresh()} />
      ) : query.error ? (
        <div className="cad-notice danger" role="alert">
          {query.error.status === 403
            ? "Só o proprietário e os administradores mudam os dados da empresa."
            : query.error.message}{" "}
          {query.error.status !== 403 && (
            <button type="button" className="pdf-link-btn" onClick={query.reload}>
              <RefreshCw size={14} aria-hidden /> Tentar de novo
            </button>
          )}
        </div>
      ) : (
        <div className="detail-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden /> Carregando…
        </div>
      )}
    </>
  );
}
