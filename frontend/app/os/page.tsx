"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Download, Filter, Plus, Search, MoreHorizontal, ClipboardList } from "lucide-react";
import { StatusBadge, PageHeader, PrimaryButton, SecondaryButton } from "@/components/ui";

type Order = {
  code: string;
  client: string;
  service: string;
  technician: string;
  date: string;
  status: string;
  priority: string;
};
const orders: Order[] = [
  {
    code: "OS-01482",
    client: "Hospital São Lucas",
    service: "Manutenção preventiva de AC",
    technician: "Carlos Silva",
    date: "30 nov, 14:00",
    status: "Em andamento",
    priority: "Alta",
  },
  {
    code: "OS-01481",
    client: "Clínica Vida",
    service: "Instalação elétrica",
    technician: "Mariana Costa",
    date: "30 nov, 15:30",
    status: "Agendada",
    priority: "Média",
  },
  {
    code: "OS-01480",
    client: "Laboratório Central",
    service: "Revisão de equipamento",
    technician: "Rafael Gomes",
    date: "30 nov, 16:00",
    status: "Aguardando",
    priority: "Baixa",
  },
  {
    code: "OS-01479",
    client: "Hotel Boa Viagem",
    service: "Reparo de climatização",
    technician: "João Pereira",
    date: "29 nov, 11:20",
    status: "Concluída",
    priority: "Alta",
  },
  {
    code: "OS-01478",
    client: "Edifício Atlântico",
    service: "Inspeção técnica",
    technician: "Carlos Silva",
    date: "29 nov, 09:00",
    status: "Atrasada",
    priority: "Alta",
  },
  {
    code: "OS-01477",
    client: "Residencial Jardins",
    service: "Manutenção de quadro",
    technician: "Mariana Costa",
    date: "28 nov, 13:30",
    status: "Concluída",
    priority: "Média",
  },
  {
    code: "OS-01476",
    client: "Centro Empresarial",
    service: "Ar-condicionado",
    technician: "Rafael Gomes",
    date: "28 nov, 10:00",
    status: "Em andamento",
    priority: "Média",
  },
  {
    code: "OS-01475",
    client: "Mercado União",
    service: "Reparo emergencial",
    technician: "João Pereira",
    date: "27 nov, 17:00",
    status: "Aguardando",
    priority: "Alta",
  },
];
const tabs = ["Todas", "Em andamento", "Agendada", "Aguardando", "Concluída", "Atrasada"];
export default function OrdersPage() {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("Todas");
  const [priorityFilter, setPriorityFilter] = useState("Todas");
  const filtered = useMemo(
    () =>
      orders.filter(
        (o) =>
          (tab === "Todas" || o.status === tab) &&
          (priorityFilter === "Todas" || o.priority === priorityFilter) &&
          [o.code, o.client, o.service, o.technician]
            .join(" ")
            .toLowerCase()
            .includes(search.toLowerCase()),
      ),
    [tab, search, priorityFilter],
  );
  return (
    <div className="os-page">
      <PageHeader
        eyebrow="GESTÃO OPERACIONAL"
        title="Ordens de Serviço"
        description="Gerencie, acompanhe e organize os atendimentos da sua equipe."
        actions={
          <>
            <SecondaryButton
              onClick={() => {
                const rows = [
                  ["OS", "Cliente", "Serviço", "Técnico", "Data", "Status", "Prioridade"],
                  ...filtered.map((o) => [
                    o.code,
                    o.client,
                    o.service,
                    o.technician,
                    o.date,
                    o.status,
                    o.priority,
                  ]),
                ];
                const csv = rows
                  .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";"))
                  .join("\n");
                const blob = new Blob(["\\ufeff" + csv], { type: "text/csv;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "ordens-de-servico.csv";
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              <Download size={16} /> Exportar CSV
            </SecondaryButton>
            <PrimaryButton onClick={() => router.push("/os/nova")}>
              <Plus size={16} /> Nova OS
            </PrimaryButton>
          </>
        }
      />
      <div className="os-stats">
        <div>
          <small>Total de OS</small>
          <b>128</b>
          <span>no período selecionado</span>
        </div>
        <div>
          <small>Em andamento</small>
          <b className="stat-blue">24</b>
          <span>atendimentos ativos</span>
        </div>
        <div>
          <small>Aguardando</small>
          <b className="stat-amber">12</b>
          <span>precisam de agendamento</span>
        </div>
        <div>
          <small>Concluídas</small>
          <b className="stat-green">76</b>
          <span>no mês</span>
        </div>
        <div>
          <small>Atrasadas</small>
          <b className="stat-red">8</b>
          <span>fora do prazo</span>
        </div>
      </div>
      <section className="panel os-list-panel">
        <div className="os-tabs">
          {tabs.map((t) => (
            <button key={t} className={tab === t ? "selected" : ""} onClick={() => setTab(t)}>
              {t}
              {t === "Todas" && <span>128</span>}
            </button>
          ))}
        </div>
        <div className="os-toolbar">
          <div className="searchbox os-search">
            <Search size={17} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por OS, cliente, serviço ou técnico"
            />
          </div>
          <label className="btn-secondary">
            <Filter size={15} /> Prioridade{" "}
            <select
              aria-label="Filtrar por prioridade"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
            >
              <option>Todas</option>
              <option>Baixa</option>
              <option>Média</option>
              <option>Alta</option>
            </select>
          </label>
        </div>
        <div className="os-table-scroll">
          <table className="os-table">
            <thead>
              <tr>
                <th>ORDEM</th>
                <th>CLIENTE</th>
                <th>SERVIÇO</th>
                <th>TÉCNICO</th>
                <th>DATA / HORÁRIO</th>
                <th>STATUS</th>
                <th>PRIORIDADE</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((o) => (
                <tr
                  key={o.code}
                  className="os-click-row"
                  onClick={() => router.push("/os/" + o.code)}
                >
                  <td className="order-id">{o.code}</td>
                  <td>
                    <strong>{o.client}</strong>
                  </td>
                  <td>{o.service}</td>
                  <td>{o.technician}</td>
                  <td>{o.date}</td>
                  <td>
                    <StatusBadge label={o.status} />
                  </td>
                  <td>
                    <span className={`priority priority-${o.priority.toLowerCase()}`}>
                      {o.priority}
                    </span>
                  </td>
                  <td>
                    <button className="icon-btn small" aria-label="Ações">
                      <MoreHorizontal size={18} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="os-empty">
              <ClipboardList size={26} />
              <b>Nenhuma OS encontrada</b>
              <span>Tente ajustar a busca ou os filtros.</span>
            </div>
          )}
        </div>
        <div className="os-pagination">
          <span>
            Exibindo <b>{filtered.length}</b> de {orders.length} ordens demonstrativas
          </span>
          <div>
            <button disabled>Anterior</button>
            <button className="page-active" disabled>
              1
            </button>
            <button disabled>2</button>
            <button disabled>3</button>
            <button disabled>Próxima</button>
          </div>
        </div>
      </section>
    </div>
  );
}
