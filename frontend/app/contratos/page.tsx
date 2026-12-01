"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Plus,
  Search,
  FileText,
  CheckCircle2,
  XCircle,
  MoreHorizontal,
  CalendarClock,
} from "lucide-react";
import { PageHeader, PrimaryButton, Panel, StatusBadge } from "@/components/ui";
const records = [
  {
    id: "CT-0024",
    client: "Clínica São Lucas",
    type: "Manutenção preventiva",
    scope: "Climatização · 4 equipamentos",
    start: "01/01/2026",
    end: "31/12/2026",
    value: "R$ 890,00",
    status: "Ativo",
    tone: "green",
  },
  {
    id: "CT-0023",
    client: "Padaria Central",
    type: "Manutenção mensal",
    scope: "Refrigeração · 2 equipamentos",
    start: "15/06/2026",
    end: "15/12/2026",
    value: "R$ 450,00",
    status: "Vencendo",
    tone: "amber",
  },
  {
    id: "CT-0022",
    client: "Mercado Bom Preço",
    type: "Preventiva + corretiva",
    scope: "Climatização · 6 equipamentos",
    start: "01/03/2026",
    end: "28/02/2027",
    value: "R$ 1.250,00",
    status: "Ativo",
    tone: "green",
  },
  {
    id: "CT-0021",
    client: "Residencial Atlântico",
    type: "Plano anual",
    scope: "Climatização · 3 equipamentos",
    start: "10/01/2025",
    end: "10/01/2026",
    value: "R$ 680,00",
    status: "Vencido",
    tone: "red",
  },
  {
    id: "CT-0020",
    client: "Escritório Alpha",
    type: "Suporte técnico",
    scope: "Elétrica · serviços contratados",
    start: "01/09/2026",
    end: "01/09/2027",
    value: "R$ 300,00",
    status: "Ativo",
    tone: "green",
  },
  {
    id: "CT-0019",
    client: "Restaurante Sabor",
    type: "Manutenção preventiva",
    scope: "Refrigeração · 3 equipamentos",
    start: "05/04/2026",
    end: "05/04/2027",
    value: "R$ 720,00",
    status: "Cancelado",
    tone: "gray",
  },
];
export default function ContractsPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("Todos");
  const filtered = useMemo(
    () =>
      records.filter(
        (r) =>
          [r.id, r.client, r.type, r.scope].join(" ").toLowerCase().includes(q.toLowerCase()) &&
          (filter === "Todos" || r.status === filter),
      ),
    [q, filter],
  );
  return (
    <div className="os-page">
      <PageHeader
        eyebrow="GESTÃO DE CLIENTES"
        title="Contratos"
        description="Controle vigência, cobertura, valores e status dos contratos de serviço."
        actions={
          <PrimaryButton onClick={() => router.push("/contratos/novo")}>
            <Plus size={16} /> Novo contrato
          </PrimaryButton>
        }
      />
      <div className="contract-metrics">
        <div>
          <FileText />
          <small>Contratos registrados</small>
          <b>32</b>
        </div>
        <div>
          <CheckCircle2 />
          <small>Ativos</small>
          <b className="stat-green">24</b>
        </div>
        <div>
          <CalendarClock />
          <small>Vencendo em 30 dias</small>
          <b className="stat-yellow">5</b>
        </div>
        <div>
          <XCircle />
          <small>Vencidos</small>
          <b className="stat-red">3</b>
        </div>
      </div>
      <Panel
        title="Contratos cadastrados"
        subtitle="Acompanhe os contratos, valores e período de cobertura"
      >
        <div className="clients-toolbar">
          <div className="searchbox">
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar contrato, cliente ou tipo..."
            />
          </div>
          <select
            className="form-input contract-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option>Todos</option>
            <option>Ativo</option>
            <option>Vencendo</option>
            <option>Vencido</option>
            <option>Cancelado</option>
          </select>
        </div>
        <div className="os-table-scroll">
          <table className="contract-table">
            <thead>
              <tr>
                <th>CONTRATO / CLIENTE</th>
                <th>COBERTURA</th>
                <th>VIGÊNCIA</th>
                <th>VALOR MENSAL</th>
                <th>STATUS</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td>
                    <b>{r.id}</b>
                    <small>{r.client}</small>
                    <span className="contract-type">{r.type}</span>
                  </td>
                  <td>{r.scope}</td>
                  <td>
                    <span className="contract-dates">
                      {r.start}
                      <small>até {r.end}</small>
                    </span>
                  </td>
                  <td>
                    <b className="contract-value">{r.value}</b>
                  </td>
                  <td>
                    <StatusBadge
                      label={r.status}
                      tone={r.tone as "green" | "amber" | "red" | "gray"}
                    />
                  </td>
                  <td>
                    <button className="icon-btn small">
                      <MoreHorizontal size={17} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && <div className="os-empty">Nenhum contrato encontrado.</div>}
        </div>
      </Panel>
    </div>
  );
}
