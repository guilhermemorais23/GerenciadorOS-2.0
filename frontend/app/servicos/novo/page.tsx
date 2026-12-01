"use client";
import { useState } from "react";
import { ArrowLeft, Save } from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton } from "@/components/ui";
export default function NewServicePage() {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Climatização");
  const [desc, setDesc] = useState("");
  const [duration, setDuration] = useState("");
  const [price, setPrice] = useState("");
  const [status, setStatus] = useState("Ativo");
  return (
    <main className="os-page">
      <button className="detail-back" onClick={() => (window.location.href = "/servicos")}>
        <ArrowLeft size={16} /> Voltar para serviços
      </button>
      <PageHeader
        eyebrow="CATÁLOGO"
        title="Novo serviço"
        description="Defina as informações que serão usadas nas ordens de serviço."
      />
      <section className="panel new-client-panel">
        <div className="service-form-grid">
          <div className="client-form-field wide">
            <label>Nome do serviço *</label>
            <input
              className="form-input"
              placeholder="Ex.: Manutenção preventiva de ar-condicionado"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Categoria *</label>
            <select
              className="form-input"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option>Climatização</option>
              <option>Elétrica</option>
              <option>Refrigeração</option>
              <option>Hidráulica</option>
              <option>Instalação</option>
              <option>Diagnóstico</option>
              <option>Outros</option>
            </select>
          </div>
          <div className="client-form-field">
            <label>Duração estimada</label>
            <input
              className="form-input"
              placeholder="Ex.: 2 horas"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Preço base (R$)</label>
            <input
              className="form-input"
              type="number"
              min="0"
              placeholder="0,00"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Status</label>
            <select
              className="form-input"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option>Ativo</option>
              <option>Inativo</option>
            </select>
          </div>
          <div className="client-form-field wide">
            <label>Descrição</label>
            <textarea
              className="form-input form-textarea"
              placeholder="Detalhes do que está incluído neste serviço..."
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </div>
        </div>
        <div className="new-os-actions">
          <SecondaryButton onClick={() => (window.location.href = "/servicos")}>
            Cancelar
          </SecondaryButton>
          <PrimaryButton
            onClick={() => {
              if (!name.trim()) {
                alert("Informe o nome do serviço.");
                return;
              }
              if (price !== "" && (!Number.isFinite(Number(price)) || Number(price) < 0)) {
                alert("Informe um preço válido.");
                return;
              }
              alert("Serviço validado (demo). A persistência será conectada ao backend.");
            }}
          >
            {" "}
            <Save size={16} /> Salvar serviço
          </PrimaryButton>
        </div>
      </section>
    </main>
  );
}
