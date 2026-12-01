"use client";
import { useState } from "react";
import { ArrowLeft, UserPlus, Send, ShieldCheck } from "lucide-react";
export default function InviteUser() {
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [role, setRole] = useState("Técnico"),
    [notes, setNotes] = useState("");
  return (
    <main className="users-form-page">
      <header className="users-heading">
        <div>
          <button className="users-back" onClick={() => (window.location.href = "/usuarios")}>
            <ArrowLeft size={15} /> Voltar para usuários
          </button>
          <div className="users-eyebrow">USUÁRIOS / NOVO ACESSO</div>
          <h1>Convidar usuário</h1>
          <p>Adicione alguém à equipe e defina seu nível de acesso.</p>
        </div>
      </header>
      <section className="users-form-card">
        <div className="users-form-title">
          <UserPlus size={18} />
          <div>
            <b>Dados do convite</b>
            <small>O convite será enviado quando a integração de e-mail estiver disponível.</small>
          </div>
        </div>
        <div className="users-form-grid">
          <label>
            <span>Nome completo *</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome do colaborador"
            />
          </label>
          <label>
            <span>E-mail *</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colaborador@empresa.com"
            />
          </label>
          <label className="full">
            <span>Função e nível de acesso *</span>
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option>Administrador</option>
              <option>Supervisor</option>
              <option>Técnico</option>
              <option>Financeiro</option>
            </select>
          </label>
          <label className="full">
            <span>Observações</span>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Informações adicionais (opcional)"
            />
          </label>
        </div>
        <div className="users-access-preview">
          <ShieldCheck size={17} />
          <div>
            <b>Permissões do perfil: {role}</b>
            <small>
              {role === "Administrador"
                ? "Acesso completo ao sistema, configurações e gerenciamento de usuários."
                : role === "Supervisor"
                  ? "Acesso à operação, equipe, agenda e relatórios."
                  : role === "Técnico"
                    ? "Acesso às ordens atribuídas, agenda e registros de atendimento."
                    : "Acesso ao financeiro, recebimentos e relatórios financeiros."}
            </small>
          </div>
        </div>
        <footer className="users-form-footer">
          <p>Cadastro de demonstração — sem envio real de e-mail.</p>
          <button
            className="users-primary"
            onClick={() => {
              if (!name.trim() || !email.trim() || !email.includes("@")) {
                alert("Informe nome e e-mail válidos.");
                return;
              }
              alert(
                "Convite validado (demo). Envio e persistência serão conectados posteriormente.",
              );
              window.location.href = "/usuarios";
            }}
          >
            <Send size={16} /> Enviar convite
          </button>
        </footer>
      </section>
    </main>
  );
}
