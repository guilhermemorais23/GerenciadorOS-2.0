"use client";
import { useState } from "react";
import { ArrowLeft, Save } from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton } from "@/components/ui";
export default function NewEquipmentPage() {
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [serial, setSerial] = useState("");
  const [type, setType] = useState("Climatização");
  const [install, setInstall] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <main className="os-page">
      <button className="detail-back" onClick={() => (window.location.href = "/equipamentos")}>
        <ArrowLeft size={16} /> Voltar para equipamentos
      </button>
      <PageHeader
        eyebrow="CADASTRO"
        title="Novo equipamento"
        description="Vincule um equipamento ao cliente e mantenha seus dados de identificação."
      />
      <section className="panel new-client-panel">
        <div className="equipment-form-grid">
          <div className="client-form-field wide">
            <label>Nome / descrição do equipamento *</label>
            <input
              className="form-input"
              placeholder="Ex.: Split Hi Wall 12.000 BTUs"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Cliente *</label>
            <select
              className="form-input"
              value={client}
              onChange={(e) => setClient(e.target.value)}
            >
              <option value="">Selecione um cliente</option>
              <option>Clínica São Lucas</option>
              <option>Padaria Central</option>
              <option>Mercado Bom Preço</option>
              <option>Residencial Atlântico</option>
              <option>Escritório Alpha</option>
              <option>Restaurante Sabor</option>
            </select>
          </div>
          <div className="client-form-field">
            <label>Tipo / categoria</label>
            <select className="form-input" value={type} onChange={(e) => setType(e.target.value)}>
              <option>Climatização</option>
              <option>Refrigeração</option>
              <option>Elétrica</option>
              <option>Hidráulica</option>
              <option>Outros</option>
            </select>
          </div>
          <div className="client-form-field">
            <label>Marca</label>
            <input
              className="form-input"
              placeholder="Fabricante"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Modelo</label>
            <input
              className="form-input"
              placeholder="Modelo do equipamento"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Número de série</label>
            <input
              className="form-input"
              placeholder="Serial / identificação"
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Data de instalação</label>
            <input
              className="form-input"
              type="date"
              value={install}
              onChange={(e) => setInstall(e.target.value)}
            />
          </div>
          <div className="client-form-field wide">
            <label>Observações</label>
            <textarea
              className="form-input form-textarea"
              placeholder="Informações adicionais, local de instalação, particularidades..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <div className="new-os-actions">
          <SecondaryButton onClick={() => (window.location.href = "/equipamentos")}>
            Cancelar
          </SecondaryButton>
          <PrimaryButton
            onClick={() => {
              if (!name.trim() || !client) {
                alert("Preencha a descrição do equipamento e selecione um cliente.");
                return;
              }
              alert("Equipamento validado (demo). A persistência será conectada ao backend.");
            }}
          >
            {" "}
            <Save size={16} /> Salvar equipamento
          </PrimaryButton>
        </div>
      </section>
    </main>
  );
}
