"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Plus,
  Search,
  Boxes,
  CheckCircle2,
  AlertTriangle,
  Wrench,
  MoreHorizontal,
} from "lucide-react";
import { PageHeader, PrimaryButton, Panel, StatusBadge } from "@/components/ui";
const equipment = [
  {
    code: "EQ-001",
    name: "Split Hi Wall 12.000 BTUs",
    brand: "LG",
    model: "Dual Inverter Voice",
    serial: "LG12INV-88421",
    client: "Clínica São Lucas",
    city: "João Pessoa",
    status: "Operacional",
    tone: "green",
    maintenance: "12/11/2026",
  },
  {
    code: "EQ-002",
    name: "Refrigerador comercial",
    brand: "Metalfrio",
    model: "VB40",
    serial: "MF-VB40-1238",
    client: "Padaria Central",
    city: "João Pessoa",
    status: "Manutenção",
    tone: "amber",
    maintenance: "03/10/2026",
  },
  {
    code: "EQ-003",
    name: "Quadro elétrico principal",
    brand: "Schneider",
    model: "QDL-24",
    serial: "SCH-2401",
    client: "Residencial Atlântico",
    city: "Cabedelo",
    status: "Operacional",
    tone: "green",
    maintenance: "20/09/2026",
  },
  {
    code: "EQ-004",
    name: "Split Hi Wall 18.000 BTUs",
    brand: "Samsung",
    model: "WindFree",
    serial: "SWF-18-9332",
    client: "Mercado Bom Preço",
    city: "João Pessoa",
    status: "Operacional",
    tone: "green",
    maintenance: "01/11/2026",
  },
  {
    code: "EQ-005",
    name: "Freezer horizontal",
    brand: "Consul",
    model: "CHB53",
    serial: "CS-539009",
    client: "Restaurante Sabor",
    city: "João Pessoa",
    status: "Atenção",
    tone: "red",
    maintenance: "18/08/2026",
  },
  {
    code: "EQ-006",
    name: "Split Hi Wall 9.000 BTUs",
    brand: "Gree",
    model: "G-Top",
    serial: "GR-09011",
    client: "Escritório Alpha",
    city: "João Pessoa",
    status: "Operacional",
    tone: "green",
    maintenance: "22/10/2026",
  },
];
export default function EquipmentPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("Todos");
  const data = useMemo(
    () =>
      equipment.filter(
        (e) =>
          [e.code, e.name, e.brand, e.model, e.serial, e.client]
            .join(" ")
            .toLowerCase()
            .includes(q.toLowerCase()) &&
          (filter === "Todos" || e.status === filter),
      ),
    [q, filter],
  );
  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CADASTRO E HISTÓRICO"
        title="Equipamentos"
        description="Equipamentos dos clientes, identificações e histórico de manutenção."
        actions={
          <PrimaryButton onClick={() => router.push("/equipamentos/novo")}>
            <Plus size={16} /> Novo equipamento
          </PrimaryButton>
        }
      />
      <div className="equipment-metrics">
        <div>
          <Boxes />
          <small>Total cadastrados</small>
          <b>86</b>
        </div>
        <div>
          <CheckCircle2 />
          <small>Operacionais</small>
          <b className="stat-green">72</b>
        </div>
        <div>
          <Wrench />
          <small>Em manutenção</small>
          <b>9</b>
        </div>
        <div>
          <AlertTriangle />
          <small>Com atenção</small>
          <b className="stat-red">5</b>
        </div>
      </div>
      <Panel
        title="Equipamentos cadastrados"
        subtitle="Localize equipamento por cliente, modelo ou número de série"
      >
        <div className="clients-toolbar">
          <div className="searchbox">
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar equipamento, cliente, série..."
            />
          </div>
          <select
            className="form-input equipment-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option>Todos</option>
            <option>Operacional</option>
            <option>Manutenção</option>
            <option>Atenção</option>
          </select>
        </div>
        <div className="os-table-scroll">
          <table className="equipment-table">
            <thead>
              <tr>
                <th>EQUIPAMENTO</th>
                <th>CLIENTE</th>
                <th>Nº DE SÉRIE</th>
                <th>STATUS</th>
                <th>ÚLTIMA MANUTENÇÃO</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.map((e) => (
                <tr key={e.code}>
                  <td>
                    <b>{e.name}</b>
                    <small>
                      {e.brand} · {e.model} · {e.code}
                    </small>
                  </td>
                  <td>
                    <b>{e.client}</b>
                    <small>{e.city}</small>
                  </td>
                  <td>
                    <span className="equipment-serial">{e.serial}</span>
                  </td>
                  <td>
                    <StatusBadge label={e.status} tone={e.tone as "green" | "amber" | "red"} />
                  </td>
                  <td>{e.maintenance}</td>
                  <td>
                    <button className="icon-btn small">
                      <MoreHorizontal size={17} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.length === 0 && <div className="os-empty">Nenhum equipamento encontrado.</div>}
        </div>
      </Panel>
    </div>
  );
}
