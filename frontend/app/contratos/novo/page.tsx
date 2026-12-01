"use client";
import { useState } from "react";
import { ArrowLeft, Save } from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton } from "@/components/ui";
export default function NewContractPage() {
  const [client, setClient] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState("Manutenção preventiva");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [price, setPrice] = useState("");
  const [scope, setScope] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <main className="os-page">
      <button className="detail-back" onClick={() => (window.location.href = "/contratos")}>
        <ArrowLeft size={16} /> Voltar para contratos
      </button>
      <PageHeader
        eyebrow="GESTÃO DE CONTRATOS"
        title="Novo contrato"
        description="Registre a vigência, os serviços e o valor acordado com o cliente."
      />
      <section className="panel new-client-panel">
        <div className="contract-form-grid">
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
            <label>Nome do contrato</label>
            <input
              className="form-input"
              placeholder="Ex.: Contrato anual de manutenção"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Tipo de contrato *</label>
            <select className="form-input" value={type} onChange={(e) => setType(e.target.value)}>
              <option>Manutenção preventiva</option>
              <option>Manutenção mensal</option>
              <option>Preventiva + corretiva</option>
              <option>Plano anual</option>
              <option>Suporte técnico</option>
              <option>Outro</option>
            </select>
          </div>
          <div className="client-form-field">
            <label>Valor mensal (R$)</label>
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
            <label>Início da vigência *</label>
            <input
              className="form-input"
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div className="client-form-field">
            <label>Fim da vigência *</label>
            <input
              className="form-input"
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
          <div className="client-form-field wide">
            <label>Serviços e equipamentos cobertos</label>
            <textarea
              className="form-input form-textarea"
              placeholder="Descreva os serviços, equipamentos e limites de cobertura..."
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            />
          </div>
          <div className="client-form-field wide">
            <label>Observações</label>
            <textarea
              className="form-input form-textarea"
              placeholder="Condições acordadas, detalhes adicionais..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <div className="new-os-actions">
          <SecondaryButton onClick={() => (window.location.href = "/contratos")}>
            Cancelar
          </SecondaryButton>
          <PrimaryButton
            onClick={() => {
              if (!client || !start || !end) {
                alert("Selecione o cliente e as datas de início e fim.");
                return;
              }
              if (end < start) {
                alert("A data final não pode ser anterior à inicial.");
                return;
              }
              if (price !== "" && Number(price) < 0) {
                alert("Informe um valor válido.");
                return;
              }
              alert("Contrato validado (demo). A persistência será conectada ao backend.");
            }}
          >
            {" "}
            <Save size={16} /> Salvar contrato
          </PrimaryButton>
        </div>
      </section>
    </main>
  );
}
