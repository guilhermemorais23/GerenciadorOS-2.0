"use client";
import { useState } from "react";
import { ArrowLeft, Save, UserRound, Wrench, CalendarClock, MapPin } from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton } from "@/components/ui";
export default function NewOrder() {
  const [client, setClient] = useState("");
  const [summary, setSummary] = useState("");
  const [service, setService] = useState("");
  const [address, setAddress] = useState("");
  const [priority, setPriority] = useState("Média");
  const [error, setError] = useState("");
  const submit = () => {
    if (!client.trim() || !summary.trim() || !service.trim()) {
      setError("Preencha cliente, resumo do problema e tipo de serviço.");
      return;
    }
    setError("");
    alert("OS validada! O cadastro será persistido quando a API estiver conectada.");
  };
  return (
    <main className="os-page">
      <button className="text-link" onClick={() => (window.location.href = "/os")}>
        <ArrowLeft size={15} /> Voltar para ordens
      </button>
      <PageHeader
        eyebrow="ABERTURA DE ATENDIMENTO"
        title="Nova Ordem de Serviço"
        description="Preencha os dados essenciais para registrar uma nova solicitação."
      />
      <div className="new-os-layout">
        <section className="panel new-os-form">
          <h2>Dados da solicitação</h2>
          <p className="form-intro">Campos com * são obrigatórios.</p>
          <label>Cliente *</label>
          <input
            className="form-input"
            placeholder="Buscar ou selecionar cliente"
            value={client}
            onChange={(e) => setClient(e.target.value)}
          />
          <label>Resumo do problema *</label>
          <textarea
            className="form-input form-textarea"
            placeholder="Descreva brevemente o que precisa ser atendido..."
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
          <div className="form-two">
            <div>
              <label>Tipo de serviço *</label>
              <input
                className="form-input"
                placeholder="Ex.: manutenção preventiva"
                value={service}
                onChange={(e) => setService(e.target.value)}
              />
            </div>
            <div>
              <label>Prioridade</label>
              <select
                className="form-input"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              >
                <option>Baixa</option>
                <option>Média</option>
                <option>Alta</option>
                <option>Urgente</option>
              </select>
            </div>
          </div>
          <label>Endereço do atendimento</label>
          <input
            className="form-input"
            placeholder="Endereço do cliente"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <div className="form-two">
            <div>
              <label>Técnico responsável</label>
              <select className="form-input">
                <option>Selecionar técnico</option>
                <option>Carlos Silva</option>
                <option>Mariana Costa</option>
                <option>Rafael Gomes</option>
              </select>
            </div>
            <div>
              <label>Data e horário</label>
              <input className="form-input" type="datetime-local" />
            </div>
          </div>
          <div className="new-os-actions">
            <SecondaryButton onClick={() => (window.location.href = "/os")}>
              Cancelar
            </SecondaryButton>
            <PrimaryButton onClick={submit}>
              <Save size={16} /> Salvar OS
            </PrimaryButton>
          </div>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </section>
        <aside className="panel new-os-summary">
          <div className="summary-icon">
            <Wrench size={21} />
          </div>
          <h3>Resumo da nova OS</h3>
          <p>Confira os dados antes de avançar.</p>
          <div className="summary-item">
            <UserRound size={16} />
            <span>{client || "Cliente não selecionado"}</span>
          </div>
          <div className="summary-item">
            <Wrench size={16} />
            <span>{service || "Serviço não definido"}</span>
          </div>
          <div className="summary-item">
            <MapPin size={16} />
            <span>{address || "Endereço pendente"}</span>
          </div>
          <div className="summary-item">
            <CalendarClock size={16} />
            <span>Agendamento será definido</span>
          </div>
          <div className="summary-priority">
            <small>PRIORIDADE</small>
            <b>{priority}</b>
          </div>
        </aside>
      </div>
    </main>
  );
}
