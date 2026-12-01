"use client";
import { useState } from "react";
import { ArrowLeft, Save, UserRound, Building2 } from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton } from "@/components/ui";
export default function NewClientPage() {
  const [kind, setKind] = useState("Empresa");
  const [name, setName] = useState("");
  const [doc, setDoc] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  return (
    <main className="os-page">
      <button className="detail-back" onClick={() => (window.location.href = "/clientes")}>
        <ArrowLeft size={16} /> Voltar para clientes
      </button>
      <PageHeader
        eyebrow="CADASTRO"
        title="Novo cliente"
        description="Cadastre os dados principais para iniciar o relacionamento e os atendimentos."
      />
      <section className="panel new-client-panel">
        <div className="client-type-selector">
          <button className={kind === "Empresa" ? "chosen" : ""} onClick={() => setKind("Empresa")}>
            <Building2 size={17} /> Empresa
          </button>
          <button
            className={kind === "Pessoa física" ? "chosen" : ""}
            onClick={() => setKind("Pessoa física")}
          >
            <UserRound size={17} /> Pessoa física
          </button>
        </div>
        <div className="client-form-grid">
          <div className="client-form-field wide">
            <label>
              {kind === "Empresa" ? "Razão social / Nome fantasia *" : "Nome completo *"}
            </label>
            <input
              className="form-input"
              placeholder="Nome do cliente"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>{kind === "Empresa" ? "CNPJ" : "CPF"}</label>
            <input
              className="form-input"
              placeholder="Documento"
              value={doc}
              onChange={(e) => setDoc(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Telefone</label>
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
              placeholder="contato@empresa.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Cidade</label>
            <input
              className="form-input"
              placeholder="Cidade / UF"
              value={city}
              onChange={(e) => setCity(e.target.value)}
            />
          </div>
          <div className="client-form-field wide">
            <label>Endereço</label>
            <input
              className="form-input"
              placeholder="Rua, número, complemento e bairro"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>
        </div>
        <div className="new-os-actions">
          <SecondaryButton onClick={() => (window.location.href = "/clientes")}>
            Cancelar
          </SecondaryButton>
          <PrimaryButton
            onClick={() => {
              if (!name.trim()) {
                alert("Informe o nome do cliente.");
                return;
              }
              if (email && !email.includes("@")) {
                alert("Informe um e-mail válido.");
                return;
              }
              if (doc.trim() && doc.replace(/\D/g, "").length !== (kind === "Empresa" ? 14 : 11)) {
                alert(
                  kind === "Empresa" ? "CNPJ deve ter 14 números." : "CPF deve ter 11 números.",
                );
                return;
              }
              alert("Cliente validado (demo). A persistência será conectada ao backend.");
            }}
          >
            {" "}
            <Save size={16} /> Salvar cliente
          </PrimaryButton>
        </div>
      </section>
    </main>
  );
}
