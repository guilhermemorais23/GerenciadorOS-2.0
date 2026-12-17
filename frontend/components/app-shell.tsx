"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  Check,
  ChartNoAxesCombined,
  ChevronDown,
  Loader2,
  LogOut,
  Menu,
  Monitor,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sun,
  TriangleAlert,
  UserRound,
  WifiOff,
  X,
} from "lucide-react";
import { getBackTarget, isNavItemActive, navGroups, requiredPermission } from "@/lib/navigation";
import { initials, ROLE_LABELS, useAuth, type Session } from "@/lib/auth";
import { BackLink } from "@/components/ui";
import { BrandLogo } from "@/components/brand-logo";
import { NotificationMenu } from "@/components/notification-menu";
import { WelcomeScreen } from "@/components/welcome-screen";
import { needsSetupScreen } from "@/lib/empresa";
import { GlobalSearch } from "@/components/global-search";
import { useThemePreference } from "@/components/theme-sync";
import { THEME_OPTIONS, type ThemePreference } from "@/lib/theme";

/** Rotas abertas, sem login e sem o layout do sistema. */
const PUBLIC_ROUTES = ["/login", "/conheca"];

/**
 * Porteiro do sistema: decide o que mostrar conforme a sessão.
 * Atenção: isto é conforto de navegação — a proteção real dos dados é feita pela API,
 * que recusa qualquer requisição sem sessão válida ou sem permissão.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { state, refresh } = useAuth();
  // /v/CODIGO = verificação pública do PDF (QR code): qualquer pessoa abre, sem login.
  const isPublic =
    PUBLIC_ROUTES.includes(pathname) ||
    pathname.startsWith("/convite/") ||
    pathname.startsWith("/v/");

  useEffect(() => {
    if (state.status === "authenticated" && !isPublic) {
      if (state.session.kind === "platform" && !pathname.startsWith("/plataforma")) {
        router.replace("/plataforma");
      }
      if (state.session.kind === "organization" && pathname.startsWith("/plataforma")) {
        router.replace("/");
      }
    }
    if (!isPublic && state.status === "unauthenticated") {
      const next = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
      router.replace(`/login${next}`);
    }
  }, [isPublic, state, pathname, router]);

  if (isPublic) return <>{children}</>;

  if (state.status === "error") {
    return (
      <FullScreenMessage
        icon={<WifiOff size={26} />}
        title="Servidor indisponível"
        text={state.error.message}
        action={
          <button className="btn-primary" onClick={() => void refresh()}>
            <RefreshCw size={16} /> Tentar novamente
          </button>
        }
      />
    );
  }

  if (state.status !== "authenticated") {
    return (
      <FullScreenMessage icon={<Loader2 size={26} className="spin" />} title="Carregando..." />
    );
  }

  // 1º acesso da empresa: tela de boas-vindas no lugar do sistema (o servidor só manda
  // needsSetup para quem pode gerenciar; técnico, gestor e plataforma nunca veem).
  if (needsSetupScreen(state.session)) {
    return <WelcomeScreen userName={state.session.user.name} />;
  }

  return <ShellLayout session={state.session}>{children}</ShellLayout>;
}

function ShellLayout({ session, children }: { session: Session; children: ReactNode }) {
  const pathname = usePathname();
  const { can } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Na plataforma, só as telas de empresa (cadastro/detalhe) têm "Voltar".
  const back =
    session.kind === "platform" && pathname.startsWith("/plataforma")
      ? pathname.startsWith("/plataforma/empresas")
        ? { href: "/plataforma", label: "Voltar para Empresas" }
        : null
      : getBackTarget(pathname);
  // Na gaveta do celular o menu aparece sempre completo, mesmo se recolhido no desktop.
  const isCollapsed = collapsed && !drawerOpen;
  const closeDrawer = () => setDrawerOpen(false);
  const needed = session.kind === "organization" ? requiredPermission(pathname) : undefined;
  const wrongArea =
    (session.kind === "platform" && !pathname.startsWith("/plataforma")) ||
    (session.kind === "organization" && pathname.startsWith("/plataforma"));
  const allowed = !wrongArea && (!needed || can(needed));
  const groups =
    session.kind === "platform"
      ? [
          {
            section: "PLATAFORMA",
            items: [
              {
                label: "Empresas",
                icon: Building2,
                href: "/plataforma",
                activePrefixes: ["/plataforma/empresas"],
              },
              { label: "Métricas", icon: ChartNoAxesCombined, href: "/plataforma/metricas" },
              { label: "Erros", icon: TriangleAlert, href: "/plataforma/erros" },
            ],
          },
        ]
      : navGroups;

  return (
    <div className="app-shell">
      {drawerOpen && <div className="sidebar-backdrop" onClick={closeDrawer} aria-hidden />}
      <aside
        className={`sidebar ${isCollapsed ? "sidebar-collapsed" : ""} ${drawerOpen ? "sidebar-open" : ""}`}
        aria-label="Menu principal"
      >
        <div className="brand">
          <BrandLogo showText={!isCollapsed} />
          <button
            className="sidebar-toggle"
            onClick={() => setCollapsed(!collapsed)}
            title={isCollapsed ? "Expandir menu" : "Recolher menu"}
            aria-label={isCollapsed ? "Expandir menu" : "Recolher menu"}
          >
            <Menu size={17} />
          </button>
          <button className="drawer-close" onClick={closeDrawer} aria-label="Fechar menu">
            <X size={18} />
          </button>
        </div>
        {!isCollapsed && session.kind === "organization" && (
          <div className="company-switch" title={session.organization.name}>
            <div className="company-avatar">{initials(session.organization.name)}</div>
            <span>
              <b>{session.organization.name}</b>
              <small>Empresa</small>
            </span>
          </div>
        )}
        <nav>
          {groups.map((group) => {
            const items = group.items.filter((item) => !item.permission || can(item.permission));
            if (items.length === 0) return null;
            return (
              <div className="nav-group" key={group.section}>
                <div className="nav-label">{!isCollapsed && group.section}</div>
                {items.map((item) => {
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
            );
          })}
        </nav>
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
          {/* Busca global (Ctrl+K): na plataforma procura empresas e erros. */}
          <GlobalSearch scope={session.kind} />
          <div className="top-actions">
            <NotificationMenu enabled={session.kind === "organization"} />
            <button className="icon-btn" aria-label="Ajuda">
              <span className="help-mark">?</span>
            </button>
            <UserMenu session={session} />
          </div>
        </header>
        <main className="content-wrap">
          {back && <BackLink href={back.href} label={back.label} />}
          {allowed ? (
            children
          ) : (
            <div className="access-denied">
              <ShieldAlert size={26} />
              <h1>Acesso não permitido</h1>
              <p>
                Seu perfil ({ROLE_LABELS[session.user.role] ?? session.user.role}) não tem acesso a
                esta área. Fale com o administrador da empresa se precisar.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

/** Ícone de cada opção de tema no menu do usuário. */
const THEME_ICONS: Record<ThemePreference, typeof Moon> = {
  dark: Moon,
  light: Sun,
  system: Monitor,
};

function UserMenu({ session }: { session: Session }) {
  const { logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [theme, setTheme] = useThemePreference();
  const ref = useRef<HTMLDivElement>(null);

  // Fecha o menu ao clicar fora.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const handleLogout = async () => {
    setLeaving(true);
    await logout().catch(() => undefined);
    router.replace("/login");
  };

  return (
    <div className="user-menu" ref={ref}>
      <button
        className="user-chip"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <div className="user-avatar">
          <UserRound size={19} />
        </div>
        <div>
          <b>{session.user.name}</b>
          <small>{ROLE_LABELS[session.user.role] ?? session.user.role}</small>
        </div>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="user-dropdown" role="menu">
          <div className="user-dropdown-head">
            <b>{session.user.name}</b>
            <small>{session.user.email}</small>
          </div>
          {/* Tema da tela: a escolha fica salva neste navegador e vale também no login. */}
          <div className="theme-picker" role="group" aria-label="Tema">
            <span className="theme-picker-label">Tema</span>
            {THEME_OPTIONS.map((option) => {
              const Icon = THEME_ICONS[option.value];
              const selected = theme === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={`theme-option ${selected ? "selected" : ""}`}
                  onClick={() => setTheme(option.value)}
                >
                  <Icon size={16} />
                  <span>{option.label}</span>
                  {selected && <Check size={15} className="theme-option-check" />}
                </button>
              );
            })}
          </div>
          <button
            role="menuitem"
            className="user-logout"
            onClick={() => void handleLogout()}
            disabled={leaving}
          >
            <LogOut size={16} /> {leaving ? "Saindo..." : "Sair"}
          </button>
        </div>
      )}
    </div>
  );
}

function FullScreenMessage({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="fullscreen-message" role="status">
      <div className="fullscreen-icon">{icon}</div>
      <h1>{title}</h1>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}
