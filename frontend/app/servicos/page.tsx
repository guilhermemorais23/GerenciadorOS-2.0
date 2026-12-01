"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Plus,
  Search,
  Layers3,
  CheckCircle2,
  PauseCircle,
  MoreHorizontal,
  Clock3,
  Tag,
} from "lucide-react";
import { PageHeader, PrimaryButton, Panel, StatusBadge } from "@/components/ui";
const services = [
  {
    name: "Manutenção preventiva de ar-condicionado",
    category: "Climatização",
    desc: "Inspeção, limpeza e revisão preventiva do equipamento.",
    duration: "2h",
    price: "R$ 220,00",
    status: "Ativo",
    tone: "green",
  },
  {
    name: "Instalação elétrica residencial",
    category: "Elétrica",
    desc: "Instalação e adequação de circuitos e pontos elétricos.",
    duration: "3h",
    price: "R$ 350,00",
    status: "Ativo",
    tone: "green",
  },
  {
    name: "Reparo de refrigerador",
    category: "Refrigeração",
    desc: "Diagnóstico e reparo de falhas em refrigeradores.",
    duration: "2h 30min",
    price: "R$ 180,00",
    status: "Ativo",
    tone: "green",
  },
  {
    name: "Instalação de split",
    category: "Climatização",
    desc: "Instalação de equipamento split, incluindo testes operacionais.",
    duration: "4h",
    price: "R$ 550,00",
    status: "Ativo",
    tone: "green",
  },
  {
    name: "Revisão de quadro elétrico",
    category: "Elétrica",
    desc: "Revisão de conexões, proteções e componentes do quadro.",
    duration: "1h 30min",
    price: "R$ 160,00",
    status: "Ativo",
    tone: "green",
  },
  {
    name: "Visita técnica / diagnóstico",
    category: "Diagnóstico",
    desc: "Visita para identificar causa do problema e recomendar solução.",
    duration: "1h",
    price: "R$ 90,00",
    status: "Inativo",
    tone: "gray",
  },
];
export default function ServicesPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("Todas");
  const filtered = useMemo(
    () =>
      services.filter(
        (s) =>
          [s.name, s.category, s.desc].join(" ").toLowerCase().includes(q.toLowerCase()) &&
          (cat === "Todas" || s.category === cat),
      ),
    [q, cat],
  );
  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CATÁLOGO DE SERVIÇOS"
        title="Serviços"
        description="Organize os serviços oferecidos, valores de referência e tempo estimado."
        actions={
          <PrimaryButton onClick={() => router.push("/servicos/novo")}>
            <Plus size={16} /> Novo serviço
          </PrimaryButton>
        }
      />
      <div className="service-metrics">
        <div>
          <Layers3 />
          <small>Serviços cadastrados</small>
          <b>24</b>
        </div>
        <div>
          <CheckCircle2 />
          <small>Ativos</small>
          <b className="stat-green">21</b>
        </div>
        <div>
          <PauseCircle />
          <small>Inativos</small>
          <b>3</b>
        </div>
        <div>
          <Tag />
          <small>Categorias</small>
          <b>6</b>
        </div>
      </div>
      <Panel title="Catálogo" subtitle="Tabela de serviços e valores de referência">
        <div className="clients-toolbar">
          <div className="searchbox">
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar serviço ou categoria"
            />
          </div>
          <select
            className="form-input service-filter"
            value={cat}
            onChange={(e) => setCat(e.target.value)}
          >
            <option>Todas</option>
            <option>Climatização</option>
            <option>Elétrica</option>
            <option>Refrigeração</option>
            <option>Diagnóstico</option>
          </select>
        </div>
        <div className="os-table-scroll">
          <table className="service-table">
            <thead>
              <tr>
                <th>SERVIÇO</th>
                <th>CATEGORIA</th>
                <th>DURAÇÃO EST.</th>
                <th>PREÇO BASE</th>
                <th>STATUS</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.name}>
                  <td>
                    <b>{s.name}</b>
                    <small>{s.desc}</small>
                  </td>
                  <td>
                    <span className="service-category">{s.category}</span>
                  </td>
                  <td>
                    <span className="service-duration">
                      <Clock3 size={13} />
                      {s.duration}
                    </span>
                  </td>
                  <td>
                    <b className="service-price">{s.price}</b>
                  </td>
                  <td>
                    <StatusBadge label={s.status} tone={s.tone as "green" | "gray"} />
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
          {!filtered.length && <div className="os-empty">Nenhum serviço encontrado.</div>}
        </div>
      </Panel>
    </div>
  );
}
