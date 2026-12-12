"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCircle2, Info, XCircle } from "lucide-react";
import { apiFetch } from "@/lib/api";

/** Aviso como vem da API (GET /api/v1/notifications). */
type AppNotification = {
  id: string;
  type: string;
  level: "SUCCESS" | "ERROR" | "INFO";
  title: string;
  message: string;
  workOrderId: string | null;
  /** Chamado ligado ao aviso (ex.: TICKET_URGENT, chamado urgente registrado). */
  ticketId?: string | null;
  /** Cobrança ligada ao aviso (RECEIVABLE_OVERDUE, cobrança vencida — Fase H). */
  receivableId?: string | null;
  readAt: string | null;
  createdAt: string;
};
type NotificationList = { items: AppNotification[]; unread: number };

/** De quanto em quanto tempo o sino busca avisos novos. */
const POLL_MS = 60_000;

/** "agora", "há 5 min", "há 2 h", "há 3 dias". */
function timeAgo(iso: string) {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return `há ${days} ${days === 1 ? "dia" : "dias"}`;
}

/**
 * Sino do topo: busca os avisos do usuário na API, mostra o ponto vermelho quando há
 * não lidos e abre a lista ao clicar. Verde = deu certo, vermelho = erro, azul = informação
 * (ex.: OS atribuída a você). Aviso ligado a uma OS abre a OS ao ser clicado; aviso de
 * chamado (ex.: chamado urgente) abre o chamado.
 * `enabled` fica falso para o dono da plataforma, que não tem avisos de empresa.
 */
export function NotificationMenu({ enabled = true }: { enabled?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<NotificationList>({ items: [], unread: 0 });
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Busca os avisos; o estado só muda no retorno da promessa.
  const fetchNotifications = useCallback(() => {
    return apiFetch<NotificationList>("/api/v1/notifications?limit=20")
      .then((result) => {
        setData(result);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);

  // Carrega ao abrir o sistema e atualiza a cada minuto.
  useEffect(() => {
    if (!enabled) return;
    const first = setTimeout(() => void fetchNotifications(), 0);
    const timer = setInterval(() => void fetchNotifications(), POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [enabled, fetchNotifications]);

  // Fecha a lista ao clicar fora dela ou ao apertar Esc.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Ao abrir a lista, busca de novo para mostrar o que chegou desde o último minuto.
  const toggle = () => {
    if (!open && enabled) void fetchNotifications();
    setOpen(!open);
  };

  // Marca um aviso como lido: atualiza a tela na hora e avisa a API.
  const markRead = (item: AppNotification) => {
    if (item.readAt) return;
    const now = new Date().toISOString();
    setData((current) => ({
      items: current.items.map((n) => (n.id === item.id ? { ...n, readAt: now } : n)),
      unread: Math.max(0, current.unread - 1),
    }));
    apiFetch(`/api/v1/notifications/${encodeURIComponent(item.id)}/read`, { method: "POST" }).catch(
      () => void fetchNotifications(),
    );
  };

  const markAllRead = () => {
    const now = new Date().toISOString();
    setData((current) => ({
      items: current.items.map((n) => ({ ...n, readAt: n.readAt ?? now })),
      unread: 0,
    }));
    apiFetch("/api/v1/notifications/read-all", { method: "POST" }).catch(
      () => void fetchNotifications(),
    );
  };

  const unread = enabled ? data.unread : 0;

  return (
    <div className="notification-menu" ref={ref}>
      <button
        className="icon-btn notification"
        onClick={toggle}
        aria-label={unread ? `Notificações (${unread} não lidas)` : "Notificações"}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Bell size={19} />
        {unread > 0 && <i />}
      </button>
      {open && (
        <div className="notification-dropdown" role="menu">
          <div className="notification-head">
            <b>Notificações</b>
            {unread > 0 && (
              <button type="button" onClick={markAllRead}>
                Marcar todas como lidas
              </button>
            )}
          </div>
          {failed && data.items.length === 0 ? (
            <p className="notification-empty">Não foi possível carregar as notificações.</p>
          ) : !enabled || data.items.length === 0 ? (
            <p className="notification-empty">Nenhuma notificação por enquanto.</p>
          ) : (
            <ul>
              {data.items.map((item) => {
                const kind =
                  item.level === "ERROR" ? "error" : item.level === "INFO" ? "info" : "success";
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      role="menuitem"
                      className={`notification-item ${kind} ${item.readAt ? "read" : ""}`}
                      onClick={() => {
                        markRead(item);
                        if (item.receivableId) {
                          // Cobrança vencida: abre o Financeiro na aba Vencidas.
                          setOpen(false);
                          router.push("/financeiro?aba=vencidas");
                        } else if (item.workOrderId) {
                          setOpen(false);
                          router.push(`/os/${encodeURIComponent(item.workOrderId)}`);
                        } else if (item.ticketId) {
                          setOpen(false);
                          router.push(`/chamados/${encodeURIComponent(item.ticketId)}`);
                        }
                      }}
                    >
                      <span className="notification-icon">
                        {kind === "success" ? (
                          <CheckCircle2 size={18} />
                        ) : kind === "info" ? (
                          <Info size={18} />
                        ) : (
                          <XCircle size={18} />
                        )}
                      </span>
                      <span className="notification-body">
                        <b>{item.title}</b>
                        <small>{item.message}</small>
                        <em>{timeAgo(item.createdAt)}</em>
                      </span>
                      {!item.readAt && (
                        <span className="notification-unread" aria-label="Não lida" />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
