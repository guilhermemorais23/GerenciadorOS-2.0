import {
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesCombined,
  Clock3,
  CircleDollarSign,
  ClipboardList,
  FileSignature,
  FileText,
  Headset,
  LayoutDashboard,
  MapPin,
  Settings,
  ShieldCheck,
  UserRound,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "./auth";

export type NavItem = {
  label: string;
  icon: LucideIcon;
  /** Rota do módulo. Sem href = módulo ainda não implementado (aparece como "Em breve"). */
  href?: string;
  /** Permissão necessária para ver o item e abrir a tela. Sem permissão = todos logados. */
  permission?: Permission;
  /**
   * Quando informado, o item fica destacado só na própria rota e nestes prefixos (evita que
   * "/plataforma" acenda junto com "/plataforma/metricas").
   */
  activePrefixes?: string[];
};

export type NavGroup = { section: string; items: NavItem[] };

/** Fonte única do menu lateral. Para adicionar um módulo, inclua-o aqui. */
export const navGroups: NavGroup[] = [
  {
    section: "PRINCIPAL",
    items: [
      { label: "Dashboard", icon: LayoutDashboard, href: "/" },
      // Chamados logo depois do Dashboard: é a porta de entrada dos pedidos (Fase G).
      { label: "Chamados", icon: Headset, href: "/chamados", permission: "tickets:read" },
      {
        label: "Ordens de Serviço",
        icon: ClipboardList,
        href: "/os",
        permission: "work-orders:read",
      },
      // Orçamento vem antes da Agenda: é por onde o serviço começa (Fase F).
      { label: "Orçamentos", icon: FileText, href: "/orcamentos", permission: "quotes:read" },
      { label: "Agenda", icon: CalendarDays, href: "/agenda", permission: "work-orders:read" },
    ],
  },
  {
    section: "CADASTROS",
    items: [
      { label: "Clientes", icon: Users, href: "/clientes", permission: "customers:read" },
      { label: "Técnicos", icon: UserRound, href: "/tecnicos", permission: "technicians:read" },
      { label: "Serviços", icon: Wrench, href: "/servicos", permission: "services:read" },
      {
        label: "Equipamentos",
        icon: BriefcaseBusiness,
        href: "/equipamentos",
        permission: "equipment:read",
      },
      { label: "Contratos", icon: FileSignature, href: "/contratos", permission: "contracts:read" },
    ],
  },
  {
    section: "GESTÃO",
    items: [
      {
        label: "Relatórios",
        icon: ChartNoAxesCombined,
        href: "/relatorios",
        permission: "reports:read",
      },
      { label: "Ponto", icon: Clock3, permission: "time-clock:read" },
      {
        label: "Financeiro",
        icon: CircleDollarSign,
        href: "/financeiro",
        permission: "finance:read",
      },
      { label: "Mapas", icon: MapPin },
    ],
  },
  {
    section: "CONFIGURAÇÕES",
    items: [
      {
        label: "Usuários e Permissões",
        icon: ShieldCheck,
        href: "/usuarios",
        permission: "users:read",
      },
      {
        label: "Configurações",
        icon: Settings,
        href: "/configuracoes",
        permission: "settings:manage",
      },
    ],
  },
];

const modules = navGroups.flatMap((g) => g.items).filter((i) => i.href && i.href !== "/");

/** Permissão exigida pela rota atual (ex.: /orcamentos/novo -> quotes:read). */
export function requiredPermission(pathname: string): Permission | undefined {
  return modules.find((m) => pathname === m.href || pathname.startsWith(m.href + "/"))?.permission;
}

/** Item do menu que corresponde à rota atual (ex.: /clientes/novo -> Clientes). */
export function isNavItemActive(item: NavItem, pathname: string): boolean {
  if (!item.href) return false;
  if (item.activePrefixes) {
    return (
      pathname === item.href ||
      item.activePrefixes.some((prefix) => pathname === prefix || pathname.startsWith(prefix + "/"))
    );
  }
  if (item.href === "/") return pathname === "/";
  return pathname === item.href || pathname.startsWith(item.href + "/");
}

export type BackTarget = { href: string; label: string };

/**
 * Para onde o botão "Voltar" leva em cada rota.
 * - Tela de módulo (/clientes) -> Dashboard
 * - Subtela (/clientes/novo, /os/123) -> tela do módulo
 * Usa a hierarquia de rotas (e não o histórico do navegador) para ser previsível
 * mesmo quando a pessoa abre a página direto por um link.
 */
export function getBackTarget(pathname: string): BackTarget | null {
  if (pathname === "/") return null;
  const parent = modules.find((m) => pathname.startsWith(m.href + "/"));
  if (parent?.href) return { href: parent.href, label: `Voltar para ${parent.label}` };
  return { href: "/", label: "Voltar para o Dashboard" };
}
