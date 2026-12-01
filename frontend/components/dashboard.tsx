"use client";
import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock3,
  LayoutDashboard,
  MapPin,
  Menu,
  Search,
  Settings,
  Users,
  Wrench,
  CircleDollarSign,
  ChartNoAxesCombined,
  UserRound,
  BriefcaseBusiness,
  ChevronRight,
  Plus,
  MoreHorizontal,
} from "lucide-react";

const nav = [
  {
    section: "PRINCIPAL",
    items: [
      { label: "Dashboard", icon: LayoutDashboard },
      { label: "Ordens de Serviço", icon: ClipboardList },
      { label: "Agenda", icon: CalendarDays },
      { label: "Atendimentos", icon: Activity },
    ],
  },
  {
    section: "CADASTROS",
    items: [
      { label: "Clientes", icon: Users },
      { label: "Técnicos", icon: UserRound },
      { label: "Serviços", icon: Wrench },
      { label: "Equipamentos", icon: BriefcaseBusiness },
      { label: "Contratos", icon: ClipboardList },
    ],
  },
  {
    section: "GESTÃO",
    items: [
      { label: "Relatórios", icon: ChartNoAxesCombined },
      { label: "Financeiro", icon: CircleDollarSign },
      { label: "Mapas", icon: MapPin },
    ],
  },
  {
    section: "CONFIGURAÇÕES",
    items: [
      { label: "Usuários e Permissões", icon: Users },
      { label: "Configurações", icon: Settings },
    ],
  },
];
const recent = [
  {
    id: "OS-01482",
    client: "Hospital São Lucas",
    service: "Manutenção preventiva de AC",
    tech: "Carlos Silva",
    date: "Hoje, 14:00",
    status: "Em andamento",
    tone: "blue",
    priority: "Alta",
  },
  {
    id: "OS-01481",
    client: "Clínica Vida",
    service: "Instalação elétrica",
    tech: "Mariana Costa",
    date: "Hoje, 15:30",
    status: "Agendada",
    tone: "amber",
    priority: "Média",
  },
  {
    id: "OS-01480",
    client: "Laboratório Central",
    service: "Revisão de equipamento",
    tech: "Rafael Gomes",
    date: "Hoje, 16:00",
    status: "Aguardando",
    tone: "gray",
    priority: "Baixa",
  },
  {
    id: "OS-01479",
    client: "Hotel Boa Viagem",
    service: "Reparo de climatização",
    tech: "João Pereira",
    date: "Ontem, 11:20",
    status: "Concluída",
    tone: "green",
    priority: "Alta",
  },
];
function Badge({ label, tone }: { label: string; tone: string }) {
  return <span className={`badge badge-${tone}`}>{label}</span>;
}
export default function Dashboard() {
  const [active, setActive] = useState("Dashboard");
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  return (
    <div className="app-shell">
      <aside className={`sidebar ${collapsed ? "sidebar-collapsed" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <Activity size={22} />
          </div>
          {!collapsed && (
            <div className="brand-text">
              <b>Gerenciador</b>
              <span>OS 2.0</span>
            </div>
          )}
          <button
            className="sidebar-toggle"
            onClick={() => setCollapsed(!collapsed)}
            title="Recolher menu"
          >
            <Menu size={17} />
          </button>
        </div>
        {!collapsed && (
          <button className="company-switch">
            <div className="company-avatar">TM</div>
            <span>
              <b>TechManutenção</b>
              <small>Empresa</small>
            </span>
            <ChevronDown size={16} />
          </button>
        )}
        {nav.map((group) => (
          <div className="nav-group" key={group.section}>
            <div className="nav-label">{!collapsed && group.section}</div>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  className={`nav-item ${active === item.label ? "active" : ""}`}
                  onClick={() => {
                    setActive(item.label);
                    if (item.label === "Ordens de Serviço" || item.label === "Atendimentos")
                      window.location.href = "/os";
                    if (item.label === "Clientes") window.location.href = "/clientes";
                    if (item.label === "Técnicos") window.location.href = "/tecnicos";
                    if (item.label === "Serviços") window.location.href = "/servicos";
                    if (item.label === "Agenda") window.location.href = "/agenda";
                    if (item.label === "Equipamentos") window.location.href = "/equipamentos";
                    if (item.label === "Contratos") window.location.href = "/contratos";
                    if (item.label === "Relatórios") window.location.href = "/relatorios";
                    if (item.label === "Financeiro") window.location.href = "/financeiro";
                    if (item.label === "Usuários e Permissões") window.location.href = "/usuarios";
                    if (item.label === "Configurações") window.location.href = "/configuracoes";
                  }}
                  title={item.label}
                >
                  <Icon size={18} />
                  {!collapsed && <span>{item.label}</span>}
                </button>
              );
            })}
          </div>
        ))}
        <div className="sidebar-bottom">
          <button className="nav-item" onClick={() => setCollapsed(!collapsed)}>
            <Menu size={18} />
            {!collapsed && "Recolher menu"}
          </button>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="searchbox">
            <Search size={18} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar OS, cliente, serviço ou protocolo..."
            />
            <kbd>Ctrl K</kbd>
          </div>
          <div className="top-actions">
            <button className="icon-btn notification">
              <Bell size={19} />
              <i />
            </button>
            <button className="icon-btn">
              <span className="help-mark">?</span>
            </button>
            <div className="user-chip">
              <div className="user-avatar">
                <UserRound size={19} />
              </div>
              <div>
                <b>Guilherme Morais</b>
                <small>Administrador</small>
              </div>
              <ChevronDown size={16} />
            </div>
          </div>
        </header>
        <div className="content-wrap">
          <div className="page-heading">
            <div>
              <div className="eyebrow">VISÃO GERAL DA OPERAÇÃO</div>
              <h1>{active}</h1>
              <p>Acompanhe o desempenho e a operação da sua empresa.</p>
            </div>
            <div className="heading-actions">
              <button className="btn-secondary">
                <CalendarDays size={16} /> Últimos 30 dias <ChevronDown size={15} />
              </button>
              <button className="btn-primary" onClick={() => (window.location.href = "/os/nova")}>
                <Plus size={17} /> Nova OS
              </button>
            </div>
          </div>
          <section className="metric-grid">
            <Metric
              icon={<ClipboardList />}
              label="OS abertas"
              value="24"
              note="4 aguardando triagem"
              color="blue"
            />
            <Metric
              icon={<Clock3 />}
              label="Em andamento"
              value="12"
              note="Equipe em campo"
              color="amber"
            />
            <Metric
              icon={<CheckCircle2 />}
              label="Concluídas"
              value="86"
              note="+12% neste mês"
              color="green"
            />
            <Metric
              icon={<AlertTriangle />}
              label="Atrasadas"
              value="4"
              note="Precisam de atenção"
              color="red"
            />
          </section>
          <section className="overview-grid">
            <div className="panel trend-panel">
              <div className="panel-header">
                <div>
                  <h2>Volume de atendimentos</h2>
                  <p>Ordens de serviço ao longo do período</p>
                </div>
                <button className="icon-btn small">
                  <MoreHorizontal size={18} />
                </button>
              </div>
              <div className="chart-summary">
                <strong>
                  128 <small>OS</small>
                </strong>
                <span className="positive">
                  <ArrowUpRight size={14} /> 8,4% vs. mês anterior
                </span>
              </div>
              <div className="chart-area">
                <div className="chart-gridlines">
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
                <svg viewBox="0 0 720 190" preserveAspectRatio="none" className="line-chart">
                  <defs>
                    <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0" stopColor="#2486ff" stopOpacity=".28" />
                      <stop offset="1" stopColor="#2486ff" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M0 152 C42 137 50 143 80 126 S134 145 170 104 S221 117 255 96 S305 117 345 81 S398 98 430 67 S483 91 525 59 S575 73 610 43 S674 57 720 20 L720 190 L0 190Z"
                    fill="url(#area)"
                  />
                  <path
                    d="M0 152 C42 137 50 143 80 126 S134 145 170 104 S221 117 255 96 S305 117 345 81 S398 98 430 67 S483 91 525 59 S575 73 610 43 S674 57 720 20"
                    fill="none"
                    stroke="#3d96ff"
                    strokeWidth="3"
                  />
                </svg>
              </div>
              <div className="chart-labels">
                <span>01 Nov</span>
                <span>07 Nov</span>
                <span>14 Nov</span>
                <span>21 Nov</span>
                <span>30 Nov</span>
              </div>
            </div>
            <div className="panel status-panel">
              <div className="panel-header">
                <div>
                  <h2>Status das OS</h2>
                  <p>Distribuição atual</p>
                </div>
                <button className="icon-btn small">
                  <MoreHorizontal size={18} />
                </button>
              </div>
              <div className="donut-wrap">
                <div className="donut">
                  <div>
                    <b>126</b>
                    <small>Total</small>
                  </div>
                </div>
                <div className="legend">
                  <Legend color="green" label="Concluídas" value="68%" />
                  <Legend color="blue" label="Em andamento" value="19%" />
                  <Legend color="amber" label="Aguardando" value="9%" />
                  <Legend color="red" label="Atrasadas" value="4%" />
                </div>
              </div>
            </div>
          </section>
          <section className="lower-grid">
            <div className="panel recent-panel">
              <div className="panel-header">
                <div>
                  <h2>Ordens recentes</h2>
                  <p>Últimas movimentações de atendimento</p>
                </div>
                <button className="text-link" onClick={() => (window.location.href = "/os")}>
                  Ver todas <ChevronRight size={15} />
                </button>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>ORDEM</th>
                      <th>CLIENTE / SERVIÇO</th>
                      <th>TÉCNICO</th>
                      <th>STATUS</th>
                      <th>PRIORIDADE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent
                      .filter((r) =>
                        [r.id, r.client, r.service, r.tech]
                          .join(" ")
                          .toLowerCase()
                          .includes(search.toLowerCase()),
                      )
                      .map((r) => (
                        <tr key={r.id}>
                          <td className="order-id">{r.id}</td>
                          <td>
                            <b>{r.client}</b>
                            <small>{r.service}</small>
                          </td>
                          <td>{r.tech}</td>
                          <td>
                            <Badge label={r.status} tone={r.tone} />
                          </td>
                          <td>
                            <span className={`priority priority-${r.priority.toLowerCase()}`}>
                              {r.priority}
                            </span>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="panel team-panel">
              <div className="panel-header">
                <div>
                  <h2>Equipe hoje</h2>
                  <p>Disponibilidade dos técnicos</p>
                </div>
                <button className="text-link" onClick={() => (window.location.href = "/tecnicos")}>
                  Equipe <ChevronRight size={15} />
                </button>
              </div>
              <TeamRow
                initials="CS"
                name="Carlos Silva"
                role="Climatização"
                status="Em atendimento"
                tone="blue"
              />
              <TeamRow
                initials="MC"
                name="Mariana Costa"
                role="Elétrica"
                status="Disponível"
                tone="green"
              />
              <TeamRow
                initials="RG"
                name="Rafael Gomes"
                role="Refrigeração"
                status="Em atendimento"
                tone="blue"
              />
              <TeamRow
                initials="JP"
                name="João Pereira"
                role="Instalação"
                status="Offline"
                tone="gray"
              />
            </div>
          </section>
          <section className="panel alerts-panel">
            <div className="panel-header">
              <div>
                <h2>Precisam de atenção</h2>
                <p>Itens que podem afetar a operação</p>
              </div>
              <Badge label="3 alertas" tone="red" />
            </div>
            <div className="alert-item">
              <div className="alert-icon red">
                <AlertTriangle size={16} />
              </div>
              <div>
                <b>OS atrasadas</b>
                <small>4 ordens ultrapassaram o prazo previsto</small>
              </div>
              <span className="alert-number">04</span>
            </div>
            <div className="alert-item">
              <div className="alert-icon amber">
                <Clock3 size={16} />
              </div>
              <div>
                <b>Agendamentos próximos</b>
                <small>3 atendimentos nas próximas 2 horas</small>
              </div>
              <span className="alert-number">03</span>
            </div>
            <div className="alert-item">
              <div className="alert-icon blue">
                <Users size={16} />
              </div>
              <div>
                <b>Técnicos com agenda cheia</b>
                <small>2 profissionais sem janela disponível</small>
              </div>
              <span className="alert-number">02</span>
            </div>
          </section>
          <footer className="footer-note">
            Gerenciador OS 2.0 <span>•</span> Ambiente de desenvolvimento <span>•</span> Dados
            demonstrativos
          </footer>
        </div>
      </main>
    </div>
  );
}
function Metric({
  icon,
  label,
  value,
  note,
  color,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  note: string;
  color: string;
}) {
  return (
    <div className="metric-card">
      <div className={`metric-icon ${color}`}>{icon}</div>
      <div className="metric-content">
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{note}</small>
      </div>
    </div>
  );
}
function Legend({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div className="legend-row">
      <span className={`legend-dot ${color}`} />
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}
function TeamRow({
  initials,
  name,
  role,
  status,
  tone,
}: {
  initials: string;
  name: string;
  role: string;
  status: string;
  tone: string;
}) {
  return (
    <div className="team-row">
      <div className="team-avatar">{initials}</div>
      <div className="team-info">
        <b>{name}</b>
        <small>{role}</small>
      </div>
      <Badge label={status} tone={tone} />
    </div>
  );
}
