"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Plus,
  RefreshCw,
  UserRound,
  X,
} from "lucide-react";
import { PageHeader, Panel, SecondaryButton, StatusBadge } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { techniciansApi, type Paginated, type Technician } from "@/lib/cadastros";
import {
  AGENDA_FIRST_HOUR,
  AGENDA_HOUR_PX,
  AGENDA_LAST_HOUR,
  addDays,
  agendaBlock,
  agendaColor,
  agendaPath,
  canOpenOrders,
  dateToLocalInput,
  displayStatus,
  formatHours,
  formatSchedule,
  formatWeekRange,
  layoutLanes,
  localInputToDate,
  orderFieldErrors,
  ordersApi,
  sameDay,
  startOfDay,
  startOfWeek,
  touchesDay,
  type AgendaRow,
  type ScheduleConflict,
} from "@/lib/ordens";
import { useApiQuery } from "@/lib/use-api";

type View = "Dia" | "Semana" | "Mês";
const WEEKDAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const HOURS = Array.from(
  { length: AGENDA_LAST_HOUR - AGENDA_FIRST_HOUR },
  (_, i) => `${String(AGENDA_FIRST_HOUR + i).padStart(2, "0")}:00`,
);
const GRID_HEIGHT = HOURS.length * AGENDA_HOUR_PX;

/** Período buscado na API conforme a visão: a semana inteira ou as 6 semanas do mês. */
function visibleRange(view: View, anchor: Date) {
  if (view === "Mês") {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const from = startOfWeek(first);
    return { from, to: addDays(from, 42) };
  }
  const from = startOfWeek(anchor);
  return { from, to: addDays(from, 7) };
}

/** /agenda — atendimentos marcados por dia, semana ou mês, com filtro por técnico. */
export default function AgendaPage() {
  const router = useRouter();
  const { can, state } = useAuth();
  const session = state.status === "authenticated" ? state.session : null;
  // Reagendar e abrir OS são da gestão (o técnico só acompanha a própria agenda).
  const canManage = canOpenOrders(session?.user.role, session?.permissions ?? []);
  const canSeeTeam = can("technicians:read");

  const [view, setView] = useState<View>("Semana");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [technicianId, setTechnicianId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { from, to } = visibleRange(view, anchor);
  const agenda = useApiQuery<{ data: AgendaRow[] }>(
    agendaPath(from, to, technicianId || undefined),
  );
  const technicians = useApiQuery<Paginated<Technician>>(
    canSeeTeam ? techniciansApi.listPath({ page: 1, pageSize: 100 }) : null,
  );
  const rows = useMemo(() => agenda.data?.data ?? [], [agenda.data]);
  const selected = rows.find((r) => r.id === selectedId) ?? null;

  const weekStart = startOfWeek(anchor);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const visibleDays = view === "Dia" ? [anchor] : weekDays;

  // Resumo do período visível.
  const minutes = rows.reduce(
    (sum, r) =>
      sum + (new Date(r.scheduledEnd!).getTime() - new Date(r.scheduledStart!).getTime()) / 60_000,
    0,
  );
  const techCount = new Set(rows.map((r) => r.technician?.id).filter(Boolean)).size;
  const conflictCount = rows.filter((r) => r.conflictIds.length > 0).length;

  const move = (direction: -1 | 1) => {
    if (view === "Dia") setAnchor((d) => addDays(d, direction));
    else if (view === "Semana") setAnchor((d) => addDays(d, 7 * direction));
    else setAnchor((d) => new Date(d.getFullYear(), d.getMonth() + direction, 1));
  };

  const label =
    view === "Mês"
      ? anchor.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
      : view === "Dia"
        ? anchor.toLocaleDateString("pt-BR", {
            weekday: "long",
            day: "2-digit",
            month: "long",
          })
        : formatWeekRange(weekStart);

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="PLANEJAMENTO"
        title="Agenda"
        description="Visualize os atendimentos marcados e organize a rotina da equipe."
        actions={
          canManage && (
            <Link className="btn-primary" href="/os/nova">
              <Plus size={16} /> Agendar atendimento
            </Link>
          )
        }
      />
      <div className="agenda-summary">
        <div>
          <CalendarCheck2 />
          <small>Atendimentos no período</small>
          <strong>{agenda.data ? rows.length : "–"}</strong>
        </div>
        <div>
          <Clock />
          <small>Horas programadas</small>
          <strong>{agenda.data ? formatHours(minutes) : "–"}</strong>
        </div>
        <div>
          {conflictCount > 0 ? <AlertTriangle /> : <UserRound />}
          <small>{conflictCount > 0 ? "OS com conflito de horário" : "Técnicos na agenda"}</small>
          <strong className={conflictCount > 0 ? "stat-red" : undefined}>
            {agenda.data ? (conflictCount > 0 ? conflictCount : techCount) : "–"}
          </strong>
        </div>
      </div>
      <Panel title="Agenda de atendimentos" subtitle="OS com data marcada (sem as canceladas)">
        <div className="agenda-toolbar">
          <div className="agenda-date-control">
            <button onClick={() => move(-1)} aria-label="Período anterior">
              <ChevronLeft />
            </button>
            <b>{label}</b>
            <button onClick={() => move(1)} aria-label="Próximo período">
              <ChevronRight />
            </button>
            <SecondaryButton onClick={() => setAnchor(startOfDay(new Date()))}>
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
            {weekDays.map((d, i) => (
              <button
                key={d.toISOString()}
                className={sameDay(d, anchor) ? "selected" : ""}
                onClick={() => setAnchor(d)}
              >
                {WEEKDAYS[i]} · {d.getDate()}
              </button>
            ))}
          </div>
        )}
        <div className="agenda-filter-row">
          {canSeeTeam && (
            <>
              <label htmlFor="agenda-tech">Equipe</label>
              <select
                id="agenda-tech"
                value={technicianId}
                onChange={(e) => setTechnicianId(e.target.value)}
              >
                <option value="">Todos</option>
                {technicians.data?.data.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <span className="agenda-legend">
            <i className="blue" /> Agendada <i className="amber" /> Em andamento{" "}
            <i className="purple" /> Aguardando <i className="green" /> Concluída{" "}
            <i className="conflict" /> Conflito
          </span>
        </div>

        {agenda.error ? (
          <div className="cad-state" role="alert">
            <b>Não foi possível carregar a agenda.</b>
            <p>{agenda.error.message}</p>
            <button type="button" className="btn-secondary" onClick={agenda.reload}>
              <RefreshCw size={15} /> Tentar de novo
            </button>
          </div>
        ) : !agenda.data ? (
          <div className="cad-state" role="status">
            <Loader2 size={22} className="spin" />
            <span>Carregando agenda…</span>
          </div>
        ) : view === "Mês" ? (
          <MonthGrid
            anchor={anchor}
            from={from}
            rows={rows}
            onPick={(date) => {
              setAnchor(date);
              setView("Dia");
            }}
          />
        ) : (
          <div
            className={`agenda-calendar-scroll ${agenda.loading ? "cad-loading-overlay" : ""}`}
            aria-busy={agenda.loading}
          >
            <div className={`agenda-calendar ${view === "Dia" ? "agenda-single" : ""}`}>
              <div className="agenda-time-column">
                <div className="agenda-time-head">Hora</div>
                {HOURS.map((t) => (
                  <div key={t} className="agenda-time">
                    {t}
                  </div>
                ))}
              </div>
              {visibleDays.map((day) => (
                <DayColumn
                  key={day.toISOString()}
                  day={day}
                  rows={rows.filter((r) =>
                    touchesDay(new Date(r.scheduledStart!), new Date(r.scheduledEnd!), day),
                  )}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
              ))}
            </div>
          </div>
        )}
        {agenda.data && rows.length === 0 && (
          <div className="agenda-empty-note">
            Nenhum atendimento marcado neste período.
            {canManage && " Abra uma OS com data e horário para ela aparecer aqui."}
          </div>
        )}
      </Panel>

      {selected && (
        <EventPanel
          key={selected.id}
          row={selected}
          conflicts={rows.filter((r) => selected.conflictIds.includes(r.id))}
          canManage={canManage}
          canAssign={can("work-orders:assign")}
          technicians={technicians.data?.data ?? []}
          onClose={() => setSelectedId(null)}
          onOpen={() => router.push(`/os/${encodeURIComponent(selected.id)}`)}
          onSaved={agenda.reload}
        />
      )}
    </div>
  );
}

/** Coluna de um dia com os blocos posicionados pela hora (encavalados ficam lado a lado). */
function DayColumn({
  day,
  rows,
  selectedId,
  onSelect,
}: {
  day: Date;
  rows: AgendaRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const lanes = layoutLanes(
    rows.map((r) => ({
      id: r.id,
      start: new Date(r.scheduledStart!),
      end: new Date(r.scheduledEnd!),
    })),
  );
  const today = sameDay(day, new Date());
  return (
    <div className="agenda-day-column">
      <div className={`agenda-day-head ${today ? "today" : ""}`}>
        <small>{WEEKDAYS[(day.getDay() + 6) % 7]}</small>
        <b>{day.getDate()}</b>
      </div>
      <div className="agenda-day-grid" style={{ height: GRID_HEIGHT }}>
        {HOURS.map((h) => (
          <div className="agenda-hour-line" key={h} />
        ))}
        {rows.map((r) => {
          const start = new Date(r.scheduledStart!);
          const end = new Date(r.scheduledEnd!);
          const block = agendaBlock(start, end, day);
          if (!block) return null;
          const lane = lanes.get(r.id) ?? { lane: 0, lanes: 1 };
          const width = 94 / lane.lanes;
          const conflict = r.conflictIds.length > 0;
          return (
            <button
              key={r.id}
              type="button"
              className={`agenda-event ${agendaColor(r.status)} ${conflict ? "conflict" : ""} ${
                selectedId === r.id ? "selected" : ""
              }`}
              style={{
                top: block.top,
                height: block.height,
                left: `${3 + lane.lane * width}%`,
                width: `${width}%`,
              }}
              title={`${r.code} · ${r.customer.name}${conflict ? " · conflito de horário" : ""}`}
              onClick={() => onSelect(r.id)}
            >
              <b>
                {conflict && <AlertTriangle size={10} aria-label="Conflito" />}
                {start.getHours().toString().padStart(2, "0")}:
                {start.getMinutes().toString().padStart(2, "0")} · {r.code}
              </b>
              <span>{r.customer.name}</span>
              <small>{r.service?.name ?? r.title}</small>
              {r.technician && (
                <small>
                  <UserRound size={10} /> {r.technician.name.split(" ")[0]}
                </small>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Mês: grade de 6 semanas com a quantidade de atendimentos por dia. */
function MonthGrid({
  anchor,
  from,
  rows,
  onPick,
}: {
  anchor: Date;
  from: Date;
  rows: AgendaRow[];
  onPick: (date: Date) => void;
}) {
  return (
    <div className="agenda-month-grid">
      <div className="agenda-month-weekdays">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      {Array.from({ length: 42 }, (_, i) => {
        const date = addDays(from, i);
        const outside = date.getMonth() !== anchor.getMonth();
        const dayRows = rows.filter((r) =>
          touchesDay(new Date(r.scheduledStart!), new Date(r.scheduledEnd!), date),
        );
        const conflicts = dayRows.some((r) => r.conflictIds.length > 0);
        return (
          <button
            key={date.toISOString()}
            className={`agenda-month-day ${outside ? "outside" : ""} ${
              sameDay(date, new Date()) ? "today" : ""
            }`}
            onClick={() => onPick(date)}
          >
            <b>{date.getDate()}</b>
            {dayRows.length > 0 && (
              <small className={conflicts ? "stat-red" : undefined}>
                {dayRows.length} atendimento{dayRows.length !== 1 ? "s" : ""}
                {conflicts ? " · conflito" : ""}
              </small>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Painel do atendimento clicado: dados, conflitos e reagendamento (data, hora e técnico).
 * O servidor confere permissões; aqui só mostramos o que o perfil pode fazer.
 */
function EventPanel({
  row,
  conflicts,
  canManage,
  canAssign,
  technicians,
  onClose,
  onOpen,
  onSaved,
}: {
  row: AgendaRow;
  conflicts: AgendaRow[];
  canManage: boolean;
  canAssign: boolean;
  technicians: Technician[];
  onClose: () => void;
  onOpen: () => void;
  onSaved: () => void;
}) {
  const [start, setStart] = useState(dateToLocalInput(row.scheduledStart));
  const [end, setEnd] = useState(dateToLocalInput(row.scheduledEnd));
  const [technicianId, setTechnicianId] = useState(row.technician?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "danger" | "info"; text: string } | null>(null);
  const [warnings, setWarnings] = useState<ScheduleConflict[]>([]);
  const editable = canManage && !["COMPLETED", "CANCELED"].includes(row.status);
  const status = displayStatus(row);

  // Esc fecha o painel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save() {
    const s = localInputToDate(start);
    const e = localInputToDate(end);
    if (!s || !e || e <= s) {
      setMessage({
        kind: "danger",
        text: "Informe início e término (o término depois do início).",
      });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const saved = await ordersApi.update(row.id, {
        scheduledStart: s.toISOString(),
        scheduledEnd: e.toISOString(),
        ...(canAssign ? { technicianId: technicianId || null } : {}),
      });
      const found = saved.scheduleConflicts ?? [];
      setWarnings(found);
      setMessage({
        kind: "info",
        text: found.length
          ? "Reagendado, mas o técnico já tem outro atendimento nesse horário."
          : "Reagendado.",
      });
      onSaved();
    } catch (err) {
      const fields = Object.values(orderFieldErrors(err));
      setMessage({
        kind: "danger",
        text: fields[0] ?? (err instanceof ApiError ? err.message : "Não foi possível reagendar."),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <aside className="panel agenda-event-panel" aria-label={`Atendimento ${row.code}`}>
      <div className="detail-panel-title">
        <h2>
          {row.code} · {row.customer.name}
        </h2>
        <button type="button" className="icon-btn small" aria-label="Fechar" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <p className="agenda-event-meta">
        <StatusBadge label={status.label} tone={status.tone} /> {row.title} ·{" "}
        {formatSchedule(row.scheduledStart, row.scheduledEnd)}
        {row.technician ? ` · ${row.technician.name}` : " · sem técnico"}
      </p>
      {conflicts.length > 0 && (
        <div className="cad-notice warning" role="status">
          <AlertTriangle size={15} aria-hidden /> Mesmo técnico e mesmo horário de{" "}
          {conflicts.map((c) => c.code).join(", ")}.
        </div>
      )}
      {editable && (
        <div className="agenda-reschedule">
          <label>
            Início
            <input
              type="datetime-local"
              className="form-input"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            Término
            <input
              type="datetime-local"
              className="form-input"
              value={end}
              min={start || undefined}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
          {canAssign && (
            <label>
              Técnico
              <select
                className="form-input"
                value={technicianId}
                onChange={(e) => setTechnicianId(e.target.value)}
              >
                <option value="">Sem técnico</option>
                {row.technician?.archived && (
                  <option value={row.technician.id}>{row.technician.name} (arquivado)</option>
                )}
                {technicians.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {message && (
        <div
          className={`cad-notice ${message.kind}`}
          role={message.kind === "danger" ? "alert" : "status"}
        >
          {message.text}
          {warnings.length > 0 && ` (${warnings.map((w) => w.code).join(", ")})`}
        </div>
      )}
      <div className="cad-confirm">
        <button type="button" className="btn-secondary" onClick={onOpen}>
          Abrir OS
        </button>
        {editable && (
          <button type="button" className="btn-primary" disabled={saving} onClick={save}>
            {saving ? "Salvando…" : "Salvar reagendamento"}
          </button>
        )}
      </div>
    </aside>
  );
}
