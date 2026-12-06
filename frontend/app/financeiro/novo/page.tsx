"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Save } from "lucide-react";
export default function NewFinanceTransaction() {
  const router = useRouter();
  const [type, setType] = useState<"receita" | "despesa">("receita");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("2026-11-30");
  const [due, setDue] = useState("");
  const [status, setStatus] = useState("Pendente");
  const [related, setRelated] = useState("");
  return (
    <div className="finance-form-page">
      <header className="finance-heading">
        <div>
          <div className="finance-eyebrow">FINANCEIRO / NOVA TRANSAÇÃO</div>
          <h1>Adicionar movimentação</h1>
          <p>Registre uma receita ou despesa da empresa.</p>
        </div>
      </header>
      <section className="finance-form-card">
        <div className="transaction-type-choice">
          <button
            className={type === "receita" ? "active-income" : ""}
            onClick={() => {
              setType("receita");
              setStatus("Pendente");
            }}
          >
            <ArrowDownLeft size={18} /> Receita
          </button>
          <button
            className={type === "despesa" ? "active-expense" : ""}
            onClick={() => {
              setType("despesa");
              setStatus("Pendente");
            }}
          >
            <ArrowUpRight size={18} /> Despesa
          </button>
        </div>
        <div className="finance-form-grid">
          <label className="finance-field full">
            <span>Descrição *</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex.: Manutenção preventiva, compra de materiais"
            />
          </label>
          <label className="finance-field">
            <span>Categoria *</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">Selecione</option>
              {(type === "receita"
                ? ["Serviços", "Instalação", "Contrato", "Outros"]
                : ["Materiais", "Combustível", "Contas fixas", "Equipe", "Operacional", "Outros"]
              ).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="finance-field">
            <span>Valor (R$) *</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0,00"
            />
          </label>
          <label className="finance-field">
            <span>Data da movimentação</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="finance-field">
            <span>Vencimento</span>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className="finance-field">
            <span>Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option>Pendente</option>
              <option>{type === "receita" ? "Recebido" : "Pago"}</option>
              <option>Atrasado</option>
            </select>
          </label>
          <label className="finance-field">
            <span>Cliente / fornecedor / referência</span>
            <input
              value={related}
              onChange={(e) => setRelated(e.target.value)}
              placeholder="Opcional"
            />
          </label>
          <label className="finance-field full">
            <span>Observações</span>
            <textarea rows={3} placeholder="Detalhes adicionais (opcional)" />
          </label>
        </div>
        <div className="finance-form-footer">
          <p>O registro será demonstrativo até a integração com o banco de dados.</p>
          <button
            className="finance-primary"
            onClick={() => {
              if (
                !description.trim() ||
                !category ||
                !amount ||
                !Number.isFinite(Number(amount)) ||
                Number(amount) <= 0
              ) {
                alert("Preencha descrição, categoria e valor válido.");
                return;
              }
              alert("Movimentação validada (demo). Persistência será implementada com o backend.");
              router.push("/financeiro");
            }}
          >
            <Save size={16} /> Salvar movimentação
          </button>
        </div>
      </section>
    </div>
  );
}
