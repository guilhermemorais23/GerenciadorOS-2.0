"use client";
import { useState } from "react";
import {
  Building2,
  ClipboardList,
  Bell,
  FileText,
  ShieldCheck,
  Save,
  UploadCloud,
  CheckCircle2,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { ReportSettingsSection } from "./_components/report-settings";

const initial = {
  name: "TechManutenção",
  trade: "Assistência técnica",
  cnpj: "12.345.678/0001-90",
  phone: "(83) 3333-0000",
  email: "contato@techmanutencao.com.br",
  website: "",
  zip: "58000-000",
  street: "Av. Empresarial",
  number: "100",
  city: "João Pessoa",
  state: "PB",
  defaultPriority: "Média",
  defaultStatus: "Aguardando triagem",
  prefix: "OS",
  nextNumber: "01483",
  slaHours: "48",
  notifyEmail: true,
  notifyOverdue: true,
  notifyNewOS: false,
};
export default function ConfiguracoesPage() {
  const { can } = useAuth();
  // "Relatório PDF" é a única seção ligada à API (as outras ainda são demonstração), por isso
  // abre primeiro. Só aparece para quem tem settings:manage (dono e administrador).
  const canManage = can("settings:manage");
  const [data, setData] = useState(initial);
  const [section, setSection] = useState(canManage ? "relatorio" : "empresa");
  // A seção do PDF tem o próprio "Salvar" (ligado à API); o da demonstração some nela.
  const isDemo = section !== "relatorio";
  type Settings = typeof initial;
  const upd = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setData((d) => ({ ...d, [key]: value }));
  const save = () =>
    alert("Configurações salvas (demonstração). A persistência será conectada ao backend.");
  return (
    <div className="settings-page">
      <div className="settings-heading">
        <div>
          <div className="settings-eyebrow">ADMINISTRAÇÃO</div>
          <h1>Configurações</h1>
          <p>Personalize os dados da empresa e os padrões de operação.</p>
        </div>
        {isDemo && (
          <button className="settings-save" onClick={save}>
            <Save size={16} /> Salvar alterações
          </button>
        )}
      </div>
      <div className="settings-layout">
        <aside className="settings-nav">
          {[
            ...(canManage
              ? [
                  {
                    id: "relatorio",
                    icon: FileText,
                    label: "Relatório PDF",
                    desc: "Modelo, cor e logo",
                  },
                ]
              : []),
            { id: "empresa", icon: Building2, label: "Dados da empresa", desc: "Perfil e contato" },
            {
              id: "os",
              icon: ClipboardList,
              label: "Ordens de serviço",
              desc: "Padrões e numeração",
            },
            { id: "notificacoes", icon: Bell, label: "Notificações", desc: "Alertas e avisos" },
          ].map((item) => {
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
          {section === "relatorio" && canManage && <ReportSettingsSection />}
          {section === "empresa" && (
            <>
              <div className="settings-section-head">
                <h2>Dados da empresa</h2>
                <p>Estas informações podem aparecer nos documentos e nas ordens de serviço.</p>
              </div>
              <div className="settings-logo-row">
                <div className="settings-logo">TM</div>
                <div>
                  <b>Logotipo da empresa</b>
                  <small>PNG, JPG ou SVG · até 2 MB</small>
                  <button
                    className="settings-upload"
                    onClick={() =>
                      alert("Upload de logo será habilitado quando conectarmos o armazenamento.")
                    }
                  >
                    <UploadCloud size={14} /> Alterar logo
                  </button>
                </div>
              </div>
              <div className="settings-fields">
                <label>
                  Nome da empresa
                  <input value={data.name} onChange={(e) => upd("name", e.target.value)} />
                </label>
                <label>
                  Segmento / atividade
                  <input value={data.trade} onChange={(e) => upd("trade", e.target.value)} />
                </label>
                <label>
                  CNPJ
                  <input value={data.cnpj} onChange={(e) => upd("cnpj", e.target.value)} />
                </label>
                <label>
                  Telefone
                  <input value={data.phone} onChange={(e) => upd("phone", e.target.value)} />
                </label>
                <label>
                  E-mail
                  <input value={data.email} onChange={(e) => upd("email", e.target.value)} />
                </label>
                <label>
                  Site
                  <input
                    placeholder="https://..."
                    value={data.website}
                    onChange={(e) => upd("website", e.target.value)}
                  />
                </label>
                <label>
                  CEP
                  <input value={data.zip} onChange={(e) => upd("zip", e.target.value)} />
                </label>
                <label>
                  Rua / Avenida
                  <input value={data.street} onChange={(e) => upd("street", e.target.value)} />
                </label>
                <label>
                  Número
                  <input value={data.number} onChange={(e) => upd("number", e.target.value)} />
                </label>
                <label>
                  Cidade
                  <input value={data.city} onChange={(e) => upd("city", e.target.value)} />
                </label>
                <label>
                  Estado
                  <input value={data.state} onChange={(e) => upd("state", e.target.value)} />
                </label>
              </div>
            </>
          )}
          {section === "os" && (
            <>
              <div className="settings-section-head">
                <h2>Padrões das ordens de serviço</h2>
                <p>Defina como novas OS serão criadas por padrão.</p>
              </div>
              <div className="settings-fields">
                <label>
                  Prefixo das OS
                  <input value={data.prefix} onChange={(e) => upd("prefix", e.target.value)} />
                </label>
                <label>
                  Próximo número
                  <input
                    value={data.nextNumber}
                    onChange={(e) => upd("nextNumber", e.target.value)}
                  />
                </label>
                <label>
                  Prioridade padrão
                  <select
                    value={data.defaultPriority}
                    onChange={(e) => upd("defaultPriority", e.target.value)}
                  >
                    <option>Baixa</option>
                    <option>Média</option>
                    <option>Alta</option>
                    <option>Urgente</option>
                  </select>
                </label>
                <label>
                  Status inicial
                  <select
                    value={data.defaultStatus}
                    onChange={(e) => upd("defaultStatus", e.target.value)}
                  >
                    <option>Aguardando triagem</option>
                    <option>Agendada</option>
                  </select>
                </label>
                <label>
                  Prazo de referência (horas)
                  <input
                    type="number"
                    value={data.slaHours}
                    onChange={(e) => upd("slaHours", e.target.value)}
                  />
                </label>
              </div>
              <div className="settings-info">
                <ShieldCheck size={18} />
                <span>
                  <b>Configuração aplicada às novas OS</b>
                  <small>Alterações não modificam ordens de serviço já registradas.</small>
                </span>
              </div>
            </>
          )}
          {section === "notificacoes" && (
            <>
              <div className="settings-section-head">
                <h2>Notificações</h2>
                <p>Escolha quais eventos devem gerar alertas.</p>
              </div>
              <div className="settings-toggle-list">
                {[
                  {
                    key: "notifyEmail" as const,
                    label: "Notificações por e-mail",
                    desc: "Receber avisos importantes no e-mail da empresa",
                  },
                  {
                    key: "notifyOverdue" as const,
                    label: "OS atrasadas",
                    desc: "Alertar quando uma ordem ultrapassar o prazo",
                  },
                  {
                    key: "notifyNewOS" as const,
                    label: "Nova ordem de serviço",
                    desc: "Avisar quando uma nova OS for cadastrada",
                  },
                ].map((item) => (
                  <label key={item.key} className="settings-toggle">
                    <span>
                      <b>{item.label}</b>
                      <small>{item.desc}</small>
                    </span>
                    <input
                      type="checkbox"
                      checked={data[item.key]}
                      onChange={(e) => upd(item.key, e.target.checked)}
                    />
                  </label>
                ))}
              </div>
            </>
          )}
          {isDemo && (
            <div className="settings-footer">
              <span>
                <CheckCircle2 size={14} /> Dados demonstrativos · sem persistência
              </span>
              <button className="settings-save" onClick={save}>
                <Save size={15} /> Salvar alterações
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
