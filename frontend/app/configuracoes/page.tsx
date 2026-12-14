"use client";
import { useState } from "react";
import { Building2, FileText, ShieldAlert } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { CompanySettingsSection } from "./_components/company-settings";
import { ReportSettingsSection } from "./_components/report-settings";

/**
 * Configurações: só "Dados da empresa" e "Relatório PDF", os dois ligados à API. Só quem tem
 * settings:manage (dono e administrador) entra; quem decide de verdade é o servidor.
 */
export default function ConfiguracoesPage() {
  const { can } = useAuth();
  const [section, setSection] = useState<"empresa" | "relatorio">("empresa");
  if (!can("settings:manage")) {
    return (
      <div className="access-denied">
        <ShieldAlert size={26} />
        <h1>Acesso não permitido</h1>
        <p>Só o proprietário e os administradores mudam as configurações da empresa.</p>
      </div>
    );
  }
  const sections = [
    {
      id: "empresa" as const,
      icon: Building2,
      label: "Dados da empresa",
      desc: "Perfil e contato",
    },
    { id: "relatorio" as const, icon: FileText, label: "Relatório PDF", desc: "Modelo e cor" },
  ];
  return (
    <div className="settings-page">
      <div className="settings-heading">
        <div>
          <div className="settings-eyebrow">ADMINISTRAÇÃO</div>
          <h1>Configurações</h1>
          <p>Dados da empresa e o relatório PDF enviado aos clientes.</p>
        </div>
      </div>
      <div className="settings-layout">
        <aside className="settings-nav">
          {sections.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={section === item.id ? "selected" : ""}
                aria-current={section === item.id ? "page" : undefined}
                onClick={() => setSection(item.id)}
              >
                <Icon size={17} />
                <span>
                  <b>{item.label}</b>
                  <small>{item.desc}</small>
                </span>
              </button>
            );
          })}
        </aside>
        <section className="settings-content">
          {section === "empresa" && <CompanySettingsSection />}
          {section === "relatorio" && (
            <ReportSettingsSection onEditCompany={() => setSection("empresa")} />
          )}
        </section>
      </div>
    </div>
  );
}
