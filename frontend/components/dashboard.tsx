"use client";

import Link from "next/link";
import { useState } from "react";
import { initials, useAuth } from "@/lib/auth";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock3,
  Headset,
  Plus,
  RefreshCw,
  Users,
} from "lucide-react";
import {
  PRIORITY_LABELS,
  canOpenOrders,
  chartPaths,
  displayStatus,
  donutGradient,
  orderListPath,
  priorityClass,
  statusShares,
  summaryPath,
  type DashboardSummary,
  type WorkOrderSummaryRow,
} from "@/lib/ordens";
import type { Paginated } from "@/lib/cadastros";
import { useApiQuery } from "@/lib/use-api";
import { ticketListPath, type TicketList } from "@/lib/chamados";

const PERIODS = [7, 30, 90] as const;

/** "06/12" a partir de "2026-12-06". */
const shortDay = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/**
 * Painel inicial com números reais da operação. Para o técnico, a API já devolve só as
 * OS dele (o mesmo filtro da lista), então o painel vira "meu dia".
 */
export default function Dashboard() {
  const { can, state } = useAuth();
  const session = state.status === "authenticated" ? state.session : null;
  const canReadOrders = can("work-orders:read");
  const canCreate = canOpenOrders(session?.user.role, session?.permissions ?? []);
  const isTeamView = can("work-orders:assign");
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  // Chamados novos (só quem vê chamados): pageSize=1 basta, o número vem em counts.NEW.
  const canReadTickets = can("tickets:read");
  const tickets = useApiQuery<TicketList>(
    canReadTickets ? ticketListPath({ page: 1, pageSize: 1, status: "NEW" }) : null,
  );
  const newTickets = tickets.data ? (tickets.data.counts.NEW ?? 0) : undefined;

  const summary = useApiQuery<DashboardSummary>(canReadOrders ? summaryPath(days) : null);
  const recent = useApiQuery<Paginated<WorkOrderSummaryRow>>(
    canReadOrders ? orderListPath({ page: 1, pageSize: 5 }) : null,
  );
  const s = summary.data;
  const shares = s ? statusShares(s.byStatus) : null;
  const series = s?.daily ?? [];
  const chart = chartPaths(series.map((d) => d.created));
  // Até 5 rótulos de data espalhados pelo eixo.
  const labelIdx = series.length
    ? [...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (series.length - 1))))]
    : [];
  const alerts = s
    ? [s.overdue > 0, s.upcoming > 0, isTeamView && s.unassigned > 0, (newTickets ?? 0) > 0]
    : [];
  const alertCount = alerts.filter(Boolean).length;

  if (!canReadOrders) {
    return (
      <div className="page-heading">
        <div>
          <div className="eyebrow">VISÃO GERAL</div>
          <h1>Dashboard</h1>
          <p>Seu perfil não acompanha ordens de serviço. Use o menu ao lado.</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">VISÃO GERAL DA OPERAÇÃO</div>
          <h1>Dashboard</h1>
          <p>Acompanhe o desempenho e a operação da sua empresa.</p>
        </div>
        <div className="heading-actions">
          <label className="btn-secondary dash-period">
            <CalendarDays size={16} aria-hidden />
            <select
              aria-label="Período"
              value={days}
              onChange={(e) => setDays(Number(e.target.value) as (typeof PERIODS)[number])}
            >
              {PERIODS.map((p) => (
                <option key={p} value={p}>
                  Últimos {p} dias
                </option>
              ))}
            </select>
          </label>
          {canCreate && (
            <Link className="btn-primary" href="/os/nova">
              <Plus size={17} /> Nova OS
            </Link>
          )}
        </div>
      </div>
      {summary.error && (
        <div className="cad-notice danger" role="alert">
          Não foi possível carregar os números: {summary.error.message}{" "}
          <button type="button" className="cad-act" onClick={summary.reload}>
            <RefreshCw size={13} /> Tentar de novo
          </button>
        </div>
      )}
      <section className="metric-grid" aria-busy={!s}>
        <Metric
          icon={<ClipboardList />}
          label="OS abertas"
          value={s?.open}
          note={s ? `${s.byStatus.OPEN ?? 0} sem data marcada` : ""}
          color="blue"
          href="/os"
        />
        <Metric
          icon={<Clock3 />}
          label="Em andamento"
          value={s?.inProgress}
          note="Equipe em campo"
          color="amber"
          href="/os"
        />
        <Metric
          icon={<CheckCircle2 />}
          label="Concluídas"
          value={s?.completedInPeriod}
          note={`Nos últimos ${days} dias`}
          color="green"
          href="/os"
        />
        <Metric
          icon={<AlertTriangle />}
          label="Atrasadas"
          value={s?.overdue}
          note={s?.overdue ? "Precisam de atenção" : "Nenhuma no momento"}
          color="red"
          href="/os"
        />
      </section>
      <section className="overview-grid">
        <div className="panel trend-panel">
          <div className="panel-header">
            <div>
              <h2>Volume de atendimentos</h2>
              <p>OS abertas por dia no período</p>
            </div>
          </div>
          <div className="chart-summary">
            <strong>
              {s?.createdInPeriod ?? "–"} <small>OS</small>
            </strong>
            <span className="positive">{s ? `${s.completedInPeriod} concluídas` : ""}</span>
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
              {chart.area && <path d={chart.area} fill="url(#area)" />}
              {chart.line && <path d={chart.line} fill="none" stroke="#3d96ff" strokeWidth="3" />}
            </svg>
          </div>
          <div className="chart-labels">
            {labelIdx.map((i) => (
              <span key={i}>{shortDay(series[i]!.date)}</span>
            ))}
          </div>
        </div>
        <div className="panel status-panel">
          <div className="panel-header">
            <div>
              <h2>Status das OS</h2>
              <p>Distribuição atual</p>
            </div>
          </div>
          <div className="donut-wrap">
            <div
              className="donut"
              style={shares ? { background: donutGradient([...shares.slices]) } : undefined}
            >
              <div>
                <b>{shares?.total ?? "–"}</b>
                <small>Total</small>
              </div>
            </div>
            <div className="legend">
              {shares?.slices.map((slice) => (
                <Legend
                  key={slice.key}
                  color={slice.color}
                  label={slice.label}
                  value={`${slice.percent}%`}
                />
              ))}
            </div>
          </div>
        </div>
      </section>
      <section className="lower-grid">
        <div className="panel recent-panel">
          <div className="panel-header">
            <div>
              <h2>Ordens recentes</h2>
              <p>Últimas OS abertas</p>
            </div>
            <Link className="text-link" href="/os">
              Ver todas <ChevronRight size={15} />
            </Link>
          </div>
          <div className="table-scroll">
            {recent.data && recent.data.data.length === 0 ? (
              <div className="detail-empty">
                <ClipboardList size={18} /> Nenhuma OS ainda.
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>ORDEM</th>
                    <th>CLIENTE / RESUMO</th>
                    <th>TÉCNICO</th>
                    <th>STATUS</th>
                    <th>PRIORIDADE</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.data?.data.map((r) => {
                    const status = displayStatus(r);
                    return (
                      <tr key={r.id}>
                        <td className="order-id">
                          <Link href={`/os/${encodeURIComponent(r.id)}`}>{r.code}</Link>
                        </td>
                        <td>
                          <b>{r.customer.name}</b>
                          <small>{r.title}</small>
                        </td>
                        <td>{r.technician?.name ?? "—"}</td>
                        <td>
                          <span className={`badge badge-${status.tone}`}>{status.label}</span>
                        </td>
                        <td>
                          <span className={priorityClass(r.priority)}>
                            {PRIORITY_LABELS[r.priority]}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
        {isTeamView && (
          <div className="panel team-panel">
            <div className="panel-header">
              <div>
                <h2>Equipe hoje</h2>
                <p>Atendimentos de cada técnico</p>
              </div>
              <Link className="text-link" href="/agenda">
                Agenda <ChevronRight size={15} />
              </Link>
            </div>
            {s && s.team.length === 0 && (
              <div className="detail-empty">
                <Users size={18} /> Nenhum técnico ativo cadastrado.
              </div>
            )}
            {s?.team.map((t) => (
              <TeamRow
                key={t.id}
                initials={initials(t.name)}
                name={t.name}
                role={
                  t.scheduledToday
                    ? `${t.specialty ? `${t.specialty} · ` : ""}${t.scheduledToday} hoje`
                    : (t.specialty ?? "Técnico")
                }
                status={t.inProgress ? "Em atendimento" : t.scheduledToday ? "Agendado" : "Livre"}
                tone={t.inProgress ? "blue" : t.scheduledToday ? "amber" : "green"}
              />
            ))}
          </div>
        )}
      </section>
      <section className="panel alerts-panel">
        <div className="panel-header">
          <div>
            <h2>Precisam de atenção</h2>
            <p>Itens que podem afetar a operação</p>
          </div>
          <span className={`badge badge-${alertCount ? "red" : "green"}`}>
            {alertCount
              ? `${alertCount} ${alertCount === 1 ? "alerta" : "alertas"}`
              : "Tudo em dia"}
          </span>
        </div>
        {canReadTickets && (
          <AlertItem
            tone="blue"
            icon={<Headset size={16} />}
            title="Chamados novos"
            text={
              tickets.error
                ? "Não foi possível carregar os chamados"
                : "Pedidos registrados que ainda ninguém analisou"
            }
            value={newTickets}
            href="/chamados"
          />
        )}
        <AlertItem
          tone="red"
          icon={<AlertTriangle size={16} />}
          title="OS atrasadas"
          text="A data marcada já passou e a OS não foi concluída"
          value={s?.overdue}
          href="/os"
        />
        <AlertItem
          tone="amber"
          icon={<Clock3 size={16} />}
          title="Atendimentos de hoje"
          text="OS marcadas para hoje que ainda não começaram"
          value={s?.upcoming}
          href="/agenda"
        />
        {isTeamView && (
          <AlertItem
            tone="blue"
            icon={<Users size={16} />}
            title="OS sem técnico"
            text="Ordens em aberto ainda sem responsável"
            value={s?.unassigned}
            href="/os"
          />
        )}
      </section>
      <footer className="footer-note">
        Gerenciador OS 2.0 <span>•</span> Números calculados a partir das OS da empresa
      </footer>
    </>
  );
}

function Metric({
  icon,
  label,
  value,
  note,
  color,
  href,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | undefined;
  note: string;
  color: string;
  href: string;
}) {
  return (
    <Link className="metric-card" href={href}>
      <div className={`metric-icon ${color}`}>{icon}</div>
      <div className="metric-content">
        <span>{label}</span>
        <strong>{value ?? "–"}</strong>
        <small>{note}</small>
      </div>
    </Link>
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
      <span className={`badge badge-${tone}`}>{status}</span>
    </div>
  );
}

function AlertItem({
  tone,
  icon,
  title,
  text,
  value,
  href,
}: {
  tone: string;
  icon: React.ReactNode;
  title: string;
  text: string;
  value: number | undefined;
  href: string;
}) {
  return (
    <Link className="alert-item" href={href}>
      <div className={`alert-icon ${tone}`}>{icon}</div>
      <div>
        <b>{title}</b>
        <small>{text}</small>
      </div>
      <span className="alert-number">
        {value === undefined ? "–" : String(value).padStart(2, "0")}
      </span>
    </Link>
  );
}
