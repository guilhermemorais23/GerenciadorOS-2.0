"use client";
import { useState } from "react";
import { ArrowLeft, Save } from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton } from "@/components/ui";
export default function NewTechnicianPage() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const [specialty, setSpecialty] = useState("Climatização");
  const [notes, setNotes] = useState("");
  return (
    <main className="os-page">
      <button className="detail-back" onClick={() => (window.location.href = "/tecnicos")}>
        <ArrowLeft size={16} /> Voltar para técnicos
      </button>
      <PageHeader
        eyebrow="CADASTRO DE EQUIPE"
        title="Novo técnico"
        description="Cadastre um profissional e defina suas áreas de atuação."
      />
      <section className="panel new-client-panel">
        <div className="tech-form-grid">
          <div className="client-form-field wide">
            <label>Nome completo *</label>
            <input
              className="form-input"
              placeholder="Nome do técnico"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Telefone *</label>
            <input
              className="form-input"
              placeholder="(00) 00000-0000"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>E-mail</label>
            <input
              className="form-input"
              type="email"
              placeholder="profissional@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Especialidade principal *</label>
            <select
              className="form-input"
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
            >
              <option>Climatização</option>
              <option>Elétrica</option>
              <option>Refrigeração</option>
              <option>Instalação</option>
              <option>Hidráulica</option>
              <option>Multifuncional</option>
            </select>
          </div>
          <div className="client-form-field">
            <label>Cidade / Região</label>
            <input
              className="form-input"
              placeholder="Cidade e estado"
              value={city}
              onChange={(e) => setCity(e.target.value)}
            />
          </div>
          <div className="client-form-field wide">
            <label>Outras habilidades / observações</label>
            <textarea
              className="form-input form-textarea"
              placeholder="Certificações, outras especialidades, observações..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <div className="new-os-actions">
          <SecondaryButton onClick={() => (window.location.href = "/tecnicos")}>
            Cancelar
          </SecondaryButton>
          <PrimaryButton
            onClick={() => {
              if (!name.trim() || !phone.trim()) {
                alert("Preencha nome e telefone do técnico.");
                return;
              }
              if (email && !email.includes("@")) {
                alert("Informe um e-mail válido.");
                return;
              }
              alert("Técnico validado (demo). A persistência será conectada ao backend.");
            }}
          >
            {" "}
            <Save size={16} /> Salvar técnico
          </PrimaryButton>
        </div>
      </section>
    </main>
  );
}
