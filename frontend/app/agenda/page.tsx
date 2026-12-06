"use client";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Clock, UserRound, CalendarCheck2 } from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton, Panel } from "@/components/ui";

const events = [
  {
    day: 1,
    start: "08:00",
    end: "10:00",
    os: "OS-01482",
    client: "Clínica São Lucas",
    service: "Manutenção de ar-condicionado",
    tech: "Marcos Lima",
    color: "blue",
  },
  {
    day: 1,
    start: "10:30",
    end: "12:00",
    os: "OS-01485",
    client: "Padaria Central",
    service: "Revisão elétrica",
    tech: "Pedro Alves",
    color: "amber",
  },
  {
    day: 2,
    start: "09:00",
    end: "11:00",
    os: "OS-01488",
    client: "Mercado Bom Preço",
    service: "Reparo de refrigerador",
    tech: "Marcos Lima",
    color: "blue",
  },
  {
    day: 2,
    start: "13:00",
    end: "16:00",
    os: "OS-01491",
    client: "Residencial Atlântico",
    service: "Instalação de split",
    tech: "Carlos Souza",
    color: "purple",
  },
  {
    day: 3,
    start: "08:30",
    end: "10:00",
    os: "OS-01493",
    client: "Escritório Alpha",
    service: "Diagnóstico elétrico",
    tech: "Pedro Alves",
    color: "amber",
  },
  {
    day: 4,
    start: "14:00",
    end: "17:00",
    os: "OS-01496",
    client: "Condomínio Vista Mar",
    service: "Manutenção preventiva",
    tech: "Carlos Souza",
    color: "purple",
  },
  {
    day: 5,
    start: "09:00",
    end: "12:00",
    os: "OS-01500",
    client: "Loja Estilo",
    service: "Instalação elétrica",
    tech: "Marcos Lima",
    color: "blue",
  },
  {
    day: 5,
    start: "13:30",
    end: "15:00",
    os: "OS-01502",
    client: "Restaurante Sabor",
    service: "Visita técnica",
    tech: "Pedro Alves",
    color: "amber",
  },
];
const days = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const baseMonday = new Date(2026, 10, 30);
const dateAt = (offset: number) => {
  const d = new Date(baseMonday);
  d.setDate(d.getDate() + offset);
  return d;
};
const formatDate = (date: Date) =>
  date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
const rangeLabel = (week: number) => {
  const a = dateAt(week * 7),
    b = dateAt(week * 7 + 6);
  return `${formatDate(a)} – ${formatDate(b)}, ${b.getFullYear()}`;
};
const hours = [
  "08:00",
  "09:00",
  "10:00",
  "11:00",
  "12:00",
  "13:00",
  "14:00",
  "15:00",
  "16:00",
  "17:00",
];
const durationPx = (start: string, end: string) =>
  Math.max(58, (Number(end.slice(0, 2)) - Number(start.slice(0, 2))) * 56 - 4);
const topPx = (start: string) =>
  (Number(start.slice(0, 2)) - 8) * 56 + (Number(start.slice(3, 5)) / 60) * 56;

export default function AgendaPage() {
  const [view, setView] = useState<"Dia" | "Semana" | "Mês">("Semana");
  const [week, setWeek] = useState(0);
  const [filter, setFilter] = useState("Todos");
  const [selectedDay, setSelectedDay] = useState(0);
  const selectedEvents = events.filter(
    (e) => week === 0 && (filter === "Todos" || e.tech === filter),
  );
  const anchor = dateAt(week * 7);
  const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const monthOffset = (monthStart.getDay() + 6) % 7;
  const monthCells = Array.from({ length: 42 }, (_, cell) => {
    const d = new Date(monthStart);
    d.setDate(cell - monthOffset + 1);
    return d;
  });
  const goToDate = (date: Date) => {
    const delta = Math.round((date.getTime() - baseMonday.getTime()) / 86400000);
    setWeek(Math.floor(delta / 7));
    setSelectedDay(((delta % 7) + 7) % 7);
    setView("Dia");
  };
  return (
    <div className="os-page">
      <PageHeader
        eyebrow="PLANEJAMENTO"
        title="Agenda"
        description="Visualize os atendimentos e organize a rotina da equipe."
        actions={
          <PrimaryButton onClick={() => (window.location.href = "/os/nova")}>
            <Plus size={16} /> Agendar atendimento
          </PrimaryButton>
        }
      />
      <div className="agenda-summary">
        <div>
          <CalendarCheck2 />
          <small>Atendimentos demonstrativos</small>
          <strong>{events.length}</strong>
        </div>
        <div>
          <Clock />
          <small>Horas programadas</small>
          <strong>16h</strong>
        </div>
        <div>
          <UserRound />
          <small>Técnicos na agenda</small>
          <strong>3</strong>
        </div>
      </div>
      <Panel title="Agenda de atendimentos" subtitle="Programação demonstrativa da equipe">
        <div className="agenda-toolbar">
          <div className="agenda-date-control">
            <button onClick={() => setWeek((w) => w - 1)} aria-label="Período anterior">
              <ChevronLeft />
            </button>
            <b>
              {view === "Mês"
                ? anchor.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
                : rangeLabel(week)}
            </b>
            <button onClick={() => setWeek((w) => w + 1)} aria-label="Próximo período">
              <ChevronRight />
            </button>
            <SecondaryButton
              onClick={() => {
                setWeek(0);
                setSelectedDay(0);
              }}
            >
              Hoje
            </SecondaryButton>
          </div>
          <div className="agenda-view-switch">
            {(["Dia", "Semana", "Mês"] as const).map((v) => (
              <button key={v} className={view === v ? "active" : ""} onClick={() => setView(v)}>
                {v}
              </button>
            ))}
          </div>
        </div>
        {view === "Dia" && (
          <div className="agenda-day-selector">
            {days.map((d, i) => (
              <button
                key={d}
                className={selectedDay === i ? "selected" : ""}
                onClick={() => setSelectedDay(i)}
              >
                {d} · {dateAt(week * 7 + i).getDate()}
              </button>
            ))}
          </div>
        )}
        <div className="agenda-filter-row">
          <label>Equipe</label>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option>Todos</option>
            <option>Marcos Lima</option>
            <option>Pedro Alves</option>
            <option>Carlos Souza</option>
          </select>
          <span className="agenda-legend">
            <i className="blue" /> Agendada <i className="amber" /> Em andamento{" "}
            <i className="purple" /> Serviço técnico
          </span>
        </div>
        {view === "Mês" ? (
          <div className="agenda-month-grid">
            <div className="agenda-month-weekdays">
              {days.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            {monthCells.map((date, cell) => {
              const outside = date.getMonth() !== monthStart.getMonth();
              const demoMonth = date.getMonth() === 10 && date.getFullYear() === 2026;
              const count =
                demoMonth && !outside
                  ? events.filter(
                      (ev) =>
                        ev.day ===
                          Math.round((date.getTime() - baseMonday.getTime()) / 86400000) + 1 &&
                        (filter === "Todos" || ev.tech === filter),
                    ).length
                  : 0;
              return (
                <button
                  key={cell}
                  className={`agenda-month-day ${outside ? "outside" : ""}`}
                  onClick={() => goToDate(date)}
                >
                  <b>{date.getDate()}</b>
                  {count > 0 && (
                    <small>
                      {count} atendimento{count !== 1 ? "s" : ""}
                    </small>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="agenda-calendar-scroll">
            <div className="agenda-calendar">
              <div className="agenda-time-column">
                <div className="agenda-time-head">GMT-3</div>
                {hours.map((t) => (
                  <div key={t} className="agenda-time">
                    {t}
                  </div>
                ))}
              </div>
              {days.map(
                (day, i) =>
                  (view === "Dia" ? i === selectedDay : true) && (
                    <div className="agenda-day-column" key={day}>
                      <div className="agenda-day-head">
                        <small>{day}</small>
                        <b>{dateAt(week * 7 + i).getDate()}</b>
                      </div>
                      <div className="agenda-day-grid">
                        {hours.map((_, h) => (
                          <div className="agenda-hour-line" key={h} />
                        ))}
                        {selectedEvents
                          .filter((e) => e.day === i + 1)
                          .map((e) => (
                            <button
                              key={e.os}
                              className={`agenda-event ${e.color}`}
                              style={{
                                top: topPx(e.start),
                                left: "3%",
                                width: "94%",
                                height: durationPx(e.start, e.end),
                              }}
                              onClick={() =>
                                (window.location.href = "/os/" + e.os.replace("OS-", ""))
                              }
                            >
                              <b>
                                {e.start} · {e.os}
                              </b>
                              <span>{e.client}</span>
                              <small>{e.service}</small>
                              <small>
                                <UserRound size={10} /> {e.tech.split(" ")[0]}
                              </small>
                            </button>
                          ))}
                      </div>
                    </div>
                  ),
              )}
            </div>
          </div>
        )}
        {view !== "Mês" && selectedEvents.length === 0 && week !== 0 && (
          <div className="agenda-empty-note">Nenhum atendimento demonstrativo neste período.</div>
        )}
      </Panel>
    </div>
  );
}
