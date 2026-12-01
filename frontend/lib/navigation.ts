import {
  Activity,
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesCombined,
  CircleDollarSign,
  ClipboardList,
  FileSignature,
  LayoutDashboard,
  MapPin,
  Settings,
  ShieldCheck,
  UserRound,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  label: string;
  icon: LucideIcon;
  /** Rota do módulo. Sem href = módulo ainda não implementado (aparece como "Em breve"). */
  href?: string;
};

export type NavGroup = { section: string; items: NavItem[] };

/** Fonte única do menu lateral. Para adicionar um módulo, inclua-o aqui. */
export const navGroups: NavGroup[] = [
  {
    section: "PRINCIPAL",
    items: [
      { label: "Dashboard", icon: LayoutDashboard, href: "/" },
      { label: "Ordens de Serviço", icon: ClipboardList, href: "/os" },
      { label: "Agenda", icon: CalendarDays, href: "/agenda" },
      { label: "Atendimentos", icon: Activity },
    ],
  },
  {
    section: "CADASTROS",
    items: [
      { label: "Clientes", icon: Users, href: "/clientes" },
      { label: "Técnicos", icon: UserRound, href: "/tecnicos" },
      { label: "Serviços", icon: Wrench, href: "/servicos" },
      { label: "Equipamentos", icon: BriefcaseBusiness, href: "/equipamentos" },
      { label: "Contratos", icon: FileSignature, href: "/contratos" },
    ],
  },
  {
    section: "GESTÃO",
    items: [
      { label: "Relatórios", icon: ChartNoAxesCombined, href: "/relatorios" },
      { label: "Financeiro", icon: CircleDollarSign, href: "/financeiro" },
      { label: "Mapas", icon: MapPin },
    ],
  },
  {
    section: "CONFIGURAÇÕES",
    items: [
      { label: "Usuários e Permissões", icon: ShieldCheck, href: "/usuarios" },
      { label: "Configurações", icon: Settings, href: "/configuracoes" },
    ],
  },
];

const modules = navGroups.flatMap((g) => g.items).filter((i) => i.href && i.href !== "/");

/** Item do menu que corresponde à rota atual (ex.: /clientes/novo -> Clientes). */
export function isNavItemActive(item: NavItem, pathname: string): boolean {
  if (!item.href) return false;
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
