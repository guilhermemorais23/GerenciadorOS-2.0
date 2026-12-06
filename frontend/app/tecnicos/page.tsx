"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Plus,
  Search,
  Users,
  CheckCircle2,
  Clock3,
  AlertCircle,
  MapPin,
  MoreHorizontal,
} from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton, Panel, StatusBadge } from "@/components/ui";
const technicians = [
  {
    name: "Carlos Silva",
    initials: "CS",
    role: "Climatização",
    phone: "(83) 98888-1234",
    city: "João Pessoa · PB",
    status: "Em atendimento",
    tone: "blue",
    orders: 3,
    completed: 142,
  },
  {
    name: "Mariana Costa",
    initials: "MC",
    role: "Elétrica",
    phone: "(83) 98888-4567",
    city: "João Pessoa · PB",
    status: "Disponível",
    tone: "green",
    orders: 0,
    completed: 118,
  },
  {
    name: "Rafael Gomes",
    initials: "RG",
    role: "Refrigeração",
    phone: "(83) 98888-7890",
    city: "Cabedelo · PB",
    status: "Em atendimento",
    tone: "blue",
    orders: 2,
    completed: 96,
  },
  {
    name: "João Pereira",
    initials: "JP",
    role: "Instalação",
    phone: "(83) 98888-0123",
    city: "João Pessoa · PB",
    status: "Offline",
    tone: "gray",
    orders: 0,
    completed: 87,
  },
  {
    name: "Ana Souza",
    initials: "AS",
    role: "Elétrica · Climatização",
    phone: "(83) 98888-3322",
    city: "Bayeux · PB",
    status: "Disponível",
    tone: "green",
    orders: 0,
    completed: 64,
  },
  {
    name: "Pedro Lima",
    initials: "PL",
    role: "Refrigeração",
    phone: "(83) 98888-5544",
    city: "João Pessoa · PB",
    status: "Em atendimento",
    tone: "blue",
    orders: 1,
    completed: 52,
  },
];
export default function TechniciansPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const filtered = useMemo(
    () =>
      technicians.filter((t) =>
        [t.name, t.role, t.city, t.phone].join(" ").toLowerCase().includes(q.toLowerCase()),
      ),
    [q],
  );
  return (
    <div className="os-page">
      <PageHeader
        eyebrow="GESTÃO DE EQUIPE"
        title="Técnicos"
        description="Organize sua equipe de campo, especialidades e disponibilidade."
        actions={
          <PrimaryButton onClick={() => router.push("/tecnicos/novo")}>
            <Plus size={16} /> Novo técnico
          </PrimaryButton>
        }
      />
      <div className="tech-metrics">
        <div>
          <Users />
          <small>Técnicos cadastrados</small>
          <b>18</b>
        </div>
        <div>
          <CheckCircle2 />
          <small>Disponíveis</small>
          <b className="stat-green">7</b>
        </div>
        <div>
          <Clock3 />
          <small>Em atendimento</small>
          <b className="stat-blue">9</b>
        </div>
        <div>
          <AlertCircle />
          <small>Offline</small>
          <b>2</b>
        </div>
      </div>
      <Panel title="Equipe técnica" subtitle="Status, especialidades e produtividade">
        <div className="clients-toolbar">
          <div className="searchbox">
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar técnico, especialidade, telefone ou cidade"
            />
          </div>
          <SecondaryButton>Filtros</SecondaryButton>
        </div>
        <div className="os-table-scroll">
          <table className="tech-table">
            <thead>
              <tr>
                <th>TÉCNICO</th>
                <th>ESPECIALIDADE</th>
                <th>LOCALIZAÇÃO</th>
                <th>STATUS</th>
                <th>OS ATIVAS</th>
                <th>CONCLUÍDAS</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.name}>
                  <td>
                    <div className="tech-table-person">
                      <span className="tech-avatar">{t.initials}</span>
                      <div>
                        <b>{t.name}</b>
                        <small>{t.phone}</small>
                      </div>
                    </div>
                  </td>
                  <td>{t.role}</td>
                  <td>
                    <span className="client-location">
                      <MapPin size={13} />
                      {t.city}
                    </span>
                  </td>
                  <td>
                    <StatusBadge label={t.status} tone={t.tone as "blue" | "green" | "gray"} />
                  </td>
                  <td>
                    <b className="tech-active-count">{t.orders}</b>
                  </td>
                  <td>{t.completed}</td>
                  <td>
                    <button className="icon-btn small">
                      <MoreHorizontal size={17} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && <div className="os-empty">Nenhum técnico encontrado.</div>}
        </div>
      </Panel>
    </div>
  );
}
