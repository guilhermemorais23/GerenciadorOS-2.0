"use client";

/**
 * /agenda — atendimentos marcados por dia, semana ou mês, com filtro por técnico.
 * Fase F: a OS não tem mais horário, só a data. Cada dia mostra a lista das OS marcadas para
 * ele (OS antiga com hora aparece no dia do início). Clicando na OS, a gestão muda a data e
 * o técnico (o técnico só acompanha a própria agenda).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  RefreshCw,
  UserRound,
  UserX,
  X,
} from "lucide-react";
import { PageHeader, Panel, SecondaryButton, StatusBadge } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { techniciansApi, type Paginated, type Technician } from "@/lib/cadastros";
import {
  addDays,
  agendaColor,
  agendaPath,
  canOpenOrders,
  dateToLocalDay,
  displayStatus,
  formatDay,
  formatWeekRange,
  isValidDayKey,
  orderFieldErrors,
  ordersApi,
  rowsByDay,
  sameDay,
  startOfDay,
  startOfWeek,
  type AgendaRow,
} from "@/lib/ordens";
import { useApiQuery } from "@/lib/use-api";

type View = "Dia" | "Semana" | "Mês";
const WEEKDAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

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

export default function AgendaPage() {
  const router = useRouter();
  const { can, state } = useAuth();
  const session = state.status === "authenticated" ? state.session : null;
  // Mudar a data e abrir OS são da gestão (o técnico só acompanha a própria agenda).
  const canManage = canOpenOrders(session?.user.role, session?.permissions ?? []);
  // O técnico só vê as próprias OS: filtrar por técnico não serve e expõe os colegas.
  const canSeeTeam = can("technicians:read") && session?.user.role !== "TECHNICIAN";

  const [view, setView] = useState<View>("Semana");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [technicianId, setTechnicianId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { from, to } = visibleRange(view, anchor);
  // `to` é o dia seguinte ao último visível (a API não inclui o dia de `to`).
  const agenda = useApiQuery<{ data: AgendaRow[] }>(
    agendaPath(from, to, technicianId || undefined),
  );
  const technicians = useApiQuery<Paginated<Technician>>(
    canSeeTeam ? techniciansApi.listPath({ page: 1, pageSize: 100 }) : null,
  );
  const rows = useMemo(() => agenda.data?.data ?? [], [agenda.data]);
  const byDay = useMemo(() => rowsByDay(rows), [rows]);
  const selected = rows.find((r) => r.id === selectedId) ?? null;

  const weekStart = startOfWeek(anchor);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const visibleDays = view === "Dia" ? [anchor] : weekDays;

  // Resumo do período visível.
  const withoutTech = rows.filter((r) => !r.technician).length;
  const techCount = new Set(rows.map((r) => r.technician?.id).filter(Boolean)).size;

  const move = (direction: -1 | 1) => {
    if (view === "Dia") setAnchor((d) => addDays(d, direction));
    else if (view === "Semana") setAnchor((d) => addDays(d, 7 * direction));
    else setAnchor((d) => new Date(d.getFullYear(), d.getMonth() + direction, 1));
  };

  const label =
    view === "Mês"
      ? anchor.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
      : view === "Dia"
        ? anchor.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" })
        : formatWeekRange(weekStart);

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="PLANEJAMENTO"
        title="Agenda"
        description="Veja as OS marcadas em cada dia e organize a rotina da equipe."
        actions={
          canManage && (
            <Link className="btn-primary" href="/orcamentos/novo">
              <Plus size={16} /> Novo orçamento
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
          <UserX />
          <small>Sem técnico definido</small>
          <strong className={withoutTech > 0 ? "stat-red" : undefined}>
            {agenda.data ? withoutTech : "–"}
          </strong>
        </div>
        <div>
          <UserRound />
          <small>Técnicos na agenda</small>
          <strong>{agenda.data ? techCount : "–"}</strong>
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
            <i className="purple" /> Aguardando <i className="green" /> Concluída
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
            byDay={byDay}
            onPick={(date) => {
              setAnchor(date);
              setView("Dia");
            }}
          />
        ) : (
          <div
            className={`agenda-week ${view === "Dia" ? "agenda-week-single" : ""} ${
              agenda.loading ? "cad-loading-overlay" : ""
            }`}
            aria-busy={agenda.loading}
          >
            {visibleDays.map((day) => (
              <DayList
                key={day.toISOString()}
                day={day}
                rows={byDay.get(dateToLocalDay(day)) ?? []}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
            ))}
          </div>
        )}
        {agenda.data && rows.length === 0 && (
          <div className="agenda-empty-note">
            Nenhum atendimento marcado neste período.
            {canManage &&
              " Marque a data na OS (ou ao aprovar o orçamento) para ela aparecer aqui."}
          </div>
        )}
      </Panel>

      {selected && (
        <EventPanel
          key={selected.id}
          row={selected}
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

/** Um dia: cabeçalho e a lista das OS marcadas para ele (na ordem do número da OS). */
function DayList({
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
  const today = sameDay(day, new Date());
  return (
    <section className="agenda-day-list" aria-label={formatDay(dateToLocalDay(day))}>
      <div className={`agenda-day-head ${today ? "today" : ""}`}>
        <small>{WEEKDAYS[(day.getDay() + 6) % 7]}</small>
        <b>{day.getDate()}</b>
        {rows.length > 0 && <span className="agenda-day-count">{rows.length}</span>}
      </div>
      <div className="agenda-day-items">
        {rows.length === 0 && <p className="agenda-day-empty">Livre</p>}
        {rows.map((r) => (
          <button
            key={r.id}
            type="button"
            className={`agenda-event agenda-card ${agendaColor(r.status)} ${
              selectedId === r.id ? "selected" : ""
            }`}
            title={`${r.code} · ${r.customer.name}`}
            onClick={() => onSelect(r.id)}
          >
            <b>{r.code}</b>
            <span>{r.customer.name}</span>
            <small>{r.service?.name ?? r.title}</small>
            <small>
              <UserRound size={10} aria-hidden />{" "}
              {r.technician ? r.technician.name.split(" ")[0] : "Sem técnico"}
            </small>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Mês: grade de 6 semanas com a quantidade de atendimentos por dia. */
function MonthGrid({
  anchor,
  from,
  byDay,
  onPick,
}: {
  anchor: Date;
  from: Date;
  byDay: Map<string, AgendaRow[]>;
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
        const count = byDay.get(dateToLocalDay(date))?.length ?? 0;
        return (
          <button
            key={date.toISOString()}
            className={`agenda-month-day ${outside ? "outside" : ""} ${
              sameDay(date, new Date()) ? "today" : ""
            }`}
            onClick={() => onPick(date)}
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
  );
}

/**
 * Painel do atendimento clicado: dados e troca de data e técnico.
 * O servidor confere permissões; aqui só mostramos o que o perfil pode fazer.
 */
function EventPanel({
  row,
  canManage,
  canAssign,
  technicians,
  onClose,
  onOpen,
  onSaved,
}: {
  row: AgendaRow;
  canManage: boolean;
  canAssign: boolean;
  technicians: Technician[];
  onClose: () => void;
  onOpen: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(row.scheduledDay ?? "");
  const [technicianId, setTechnicianId] = useState(row.technician?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "danger" | "info"; text: string } | null>(null);
  const editable = canManage && !["COMPLETED", "CANCELED"].includes(row.status);
  const status = displayStatus(row);

  // Esc fecha o painel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save() {
    if (date && !isValidDayKey(date)) {
      setMessage({ kind: "danger", text: "Data inválida." });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      await ordersApi.update(row.id, {
        // Mesma data = nada muda no servidor (OS antiga com hora continua igual).
        ...(date !== (row.scheduledDay ?? "") ? { scheduledDate: date || null } : {}),
        ...(canAssign ? { technicianId: technicianId || null } : {}),
      });
      setMessage({ kind: "info", text: date ? "Atendimento atualizado." : "Data removida." });
      onSaved();
    } catch (err) {
      const fields = Object.values(orderFieldErrors(err));
      setMessage({
        kind: "danger",
        text: fields[0] ?? (err instanceof ApiError ? err.message : "Não foi possível salvar."),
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
        {formatDay(row.scheduledDay)}
        {row.technician ? ` · ${row.technician.name}` : " · sem técnico"}
      </p>
      {editable && (
        <div className="agenda-reschedule">
          <label>
            Data do atendimento
            <input
              type="date"
              className="form-input"
              value={date}
              min="2000-01-01"
              max="2100-12-31"
              onChange={(e) => setDate(e.target.value)}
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
        </div>
      )}
      <div className="cad-confirm">
        <button type="button" className="btn-secondary" onClick={onOpen}>
          Abrir OS
        </button>
        {editable && (
          <button type="button" className="btn-primary" disabled={saving} onClick={save}>
            {saving ? "Salvando…" : "Salvar"}
          </button>
        )}
      </div>
    </aside>
  );
}
