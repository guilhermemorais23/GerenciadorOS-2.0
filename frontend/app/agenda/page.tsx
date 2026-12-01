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
    status: "Agendada",
    tone: "blue",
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
    status: "Em andamento",
    tone: "yellow",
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
    status: "Agendada",
    tone: "blue",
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
    status: "Agendada",
    tone: "blue",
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
    status: "Aguardando",
    tone: "gray",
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
    status: "Agendada",
    tone: "blue",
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
    status: "Agendada",
    tone: "blue",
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
    status: "Atrasada",
    tone: "red",
    color: "amber",
  },
];
const days = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
export default function AgendaPage() {
  const [view, setView] = useState("Semana");
  const [week, setWeek] = useState(0);
  const [filter, setFilter] = useState("Todos");
  const [selectedDay, setSelectedDay] = useState(0);
  const baseMonday = new Date(2026, 10, 30);
  const dateAt = (offset: number) => {
    const d = new Date(baseMonday);
    d.setDate(d.getDate() + offset);
    return d;
  };
  const rangeLabel = (w: number) => {
    const a = dateAt(w * 7),
      b = dateAt(w * 7 + 6),
      months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
    return `${a.getDate()} ${months[a.getMonth()]} – ${b.getDate()} ${months[b.getMonth()]}, ${b.getFullYear()}`;
  };
  const dateLabel = rangeLabel(week);
  return (
    <main className="os-page">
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
          <small>Atendimentos esta semana</small>
          <strong>18</strong>
        </div>
        <div>
          <Clock />
          <small>Horas programadas</small>
          <strong>42h</strong>
        </div>
        <div>
          <UserRound />
          <small>Técnicos em campo</small>
          <strong>3</strong>
        </div>
      </div>
      <Panel title="Agenda de atendimentos" subtitle="Programação da equipe">
        <div className="agenda-toolbar">
          <div className="agenda-date-control">
            <button onClick={() => setWeek((w) => w - 1)} aria-label="Semana anterior">
              <ChevronLeft />
            </button>
            <b>{dateLabel}</b>
            <button onClick={() => setWeek((w) => w + 1)} aria-label="Próxima semana">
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
            {["Dia", "Semana", "Mês"].map((v) => (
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
            {(() => {
              const anchor = dateAt(week * 7);
              const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
              const offset = (first.getDay() + 6) % 7;
              return Array.from({ length: 42 }, (_, cell) => {
                const date = new Date(first);
                date.setDate(cell - offset + 1);
                const outside = date.getMonth() !== first.getMonth();
                const count =
                  !outside && anchor.getMonth() === 10 && anchor.getFullYear() === 2026
                    ? events.filter(
                        (ev) =>
                          ev.day === date.getDate() && (filter === "Todos" || ev.tech === filter),
                      ).length
                    : 0;
                return (
                  <button
                    key={cell}
                    className={`agenda-month-day ${outside ? "outside" : ""}`}
                    onClick={() => {
                      const delta = Math.round(
                        (date.getTime() - new Date(2026, 10, 30).getTime()) / 86400000,
                      );
                      setWeek(Math.floor(delta / 7));
                      setSelectedDay(((delta % 7) + 7) % 7);
                      setView("Dia");
                    }}
                  >
                    <b>{date.getDate()}</b>
                    {count > 0 && (
                      <small>
                        {count} atendimento{count !== 1 ? "s" : ""}
                      </small>
                    )}
                  </button>
                );
              });
            })()}
          </div>
        ) : (
          <div className="agenda-calendar-scroll">
            <div className="agenda-calendar">
              <div className="agenda-time-column">
                <div className="agenda-time-head">GMT-3</div>
                {[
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
                ].map((t) => (
                  <div key={t} className="agenda-time">
                    {t}
                  </div>
                ))}
              </div>
              {days.map(
                (d, i) =>
                  (view === "Dia" ? i === selectedDay : true) && (
                    <div className="agenda-day-column" key={d}>
                      <div className="agenda-day-head">
                        <small>{d}</small>
                        <b>{dateAt(week * 7 + i).getDate()}</b>
                      </div>
                      <div className="agenda-day-grid">
                        {Array.from({ length: 10 }).map((_, h) => (
                          <div className="agenda-hour-line" key={h} />
                        ))}
                        {events
                          .filter(
                            (e) =>
                              week === 0 &&
                              e.day === i + 1 &&
                              (filter === "Todos" || e.tech === filter),
                          )
                          .map((e, idx) => (
                            <button
                              key={idx}
                              className={`agenda-event ${e.color}`}
                              style={{
                                top:
                                  (parseInt(e.start.slice(0, 2)) - 8) * 56 +
                                  (parseInt(e.start.slice(3, 5)) / 60) * 56,
                                left: "3%",
                                width: "94%",
                                height: Math.max(
                                  58,
                                  (parseInt(e.end.slice(0, 2)) - parseInt(e.start.slice(0, 2))) *
                                    56 -
                                    4,
                                ),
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
      </Panel>
    </main>
  );
}
