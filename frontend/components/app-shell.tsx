"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Bell, ChevronDown, Menu, Search, UserRound, X } from "lucide-react";
import { getBackTarget, isNavItemActive, navGroups } from "@/lib/navigation";
import { BackLink } from "@/components/ui";

/**
 * Layout global: menu lateral + barra superior + área de conteúdo.
 * Aplicado a todas as rotas pelo app/layout.tsx.
 * - Desktop: menu pode ser recolhido (só ícones).
 * - Celular (<= 760px): menu vira uma gaveta aberta pelo botão na barra superior.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const back = getBackTarget(pathname);
  // Na gaveta do celular o menu aparece sempre completo, mesmo se recolhido no desktop.
  const isCollapsed = collapsed && !drawerOpen;
  const closeDrawer = () => setDrawerOpen(false);

  return (
    <div className="app-shell">
      {drawerOpen && <div className="sidebar-backdrop" onClick={closeDrawer} aria-hidden />}
      <aside
        className={`sidebar ${isCollapsed ? "sidebar-collapsed" : ""} ${drawerOpen ? "sidebar-open" : ""}`}
        aria-label="Menu principal"
      >
        <div className="brand">
          <div className="brand-mark">
            <Activity size={22} />
          </div>
          {!isCollapsed && (
            <div className="brand-text">
              <b>Gerenciador</b>
              <span>OS 2.0</span>
            </div>
          )}
          <button
            className="sidebar-toggle"
            onClick={() => setCollapsed(!collapsed)}
            title="Recolher menu"
            aria-label="Recolher menu"
          >
            <Menu size={17} />
          </button>
          <button className="drawer-close" onClick={closeDrawer} aria-label="Fechar menu">
            <X size={18} />
          </button>
        </div>
        {!isCollapsed && (
          <div className="company-switch" title="Seleção de empresa disponível após o login">
            <div className="company-avatar">TM</div>
            <span>
              <b>TechManutenção</b>
              <small>Empresa (demonstração)</small>
            </span>
            <ChevronDown size={16} />
          </div>
        )}
        <nav>
          {navGroups.map((group) => (
            <div className="nav-group" key={group.section}>
              <div className="nav-label">{!isCollapsed && group.section}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                if (!item.href) {
                  return (
                    <span
                      key={item.label}
                      className="nav-item nav-item-disabled"
                      title={`${item.label} — em breve`}
                      aria-disabled
                    >
                      <Icon size={18} />
                      {!isCollapsed && (
                        <span>
                          {item.label} <small className="nav-soon">Em breve</small>
                        </span>
                      )}
                    </span>
                  );
                }
                const active = isNavItemActive(item, pathname);
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    className={`nav-item ${active ? "active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    title={item.label}
                    onClick={closeDrawer}
                  >
                    <Icon size={18} />
                    {!isCollapsed && <span>{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="nav-item" onClick={() => setCollapsed(!collapsed)}>
            <Menu size={18} />
            {!isCollapsed && <span>Recolher menu</span>}
          </button>
        </div>
      </aside>
      <div className="main-area">
        <header className="topbar">
          <button
            className="icon-btn mobile-menu-btn"
            onClick={() => setDrawerOpen(true)}
            aria-label="Abrir menu"
          >
            <Menu size={20} />
          </button>
          <div className="searchbox" title="Busca global disponível em uma próxima fase">
            <Search size={18} />
            <input placeholder="Buscar OS, cliente, serviço ou protocolo..." disabled />
            <kbd>Ctrl K</kbd>
          </div>
          <div className="top-actions">
            <button className="icon-btn notification" aria-label="Notificações">
              <Bell size={19} />
              <i />
            </button>
            <button className="icon-btn" aria-label="Ajuda">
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
        <main className="content-wrap">
          {back && <BackLink href={back.href} label={back.label} />}
          {children}
        </main>
      </div>
    </div>
  );
}
