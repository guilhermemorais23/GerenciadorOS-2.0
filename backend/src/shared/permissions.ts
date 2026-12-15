import type { UserRole } from "./constants.js";

/**
 * Permissões do sistema. As rotas exigem PERMISSÕES (não papéis), assim mudar o que
 * cada papel pode fazer é editar só a tabela abaixo.
 *
 * Conjunto INICIAL — validar com o produto antes de liberar para clientes.
 */
export const PERMISSIONS = [
  "users:read",
  "users:manage",
  "customers:read",
  "customers:write",
  "technicians:read",
  "technicians:write",
  "services:read",
  "services:write",
  "equipment:read",
  "equipment:write",
  "contracts:read",
  "contracts:write",
  "reports:read",
  "work-orders:read",
  "work-orders:write",
  "work-orders:assign",
  // Orçamentos (Fase F): cadastro próprio da gestão; aprovar cria a OS.
  "quotes:read",
  "quotes:write",
  // Chamados (Fase G, Etapa 5): caixa de entrada dos pedidos dos clientes (só a gestão).
  "tickets:read",
  "tickets:write",
  "finance:read",
  "finance:write",
  "settings:manage",
  "time-clock:read",
  "time-clock:write",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const all = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  // Dono da conta: tudo.
  OWNER: all,
  // Administrador: tudo (no futuro, sem cobrança/encerramento da conta).
  ADMIN: all,
  // Gestor da operação: cadastros, OS, equipe e o Financeiro (dá baixa, como já fazia na
  // Fase F); sem gestão de usuários e configurações.
  MANAGER: all.filter((p) => !["users:manage", "settings:manage"].includes(p)),
  // Técnico de campo: vê e atualiza só as OS dele. NÃO consulta os cadastros de clientes,
  // técnicos e serviços (o cliente e o serviço da OS vêm dentro da própria OS).
  // A restrição "apenas OS atribuídas a ele" é aplicada no módulo de OS (e nos equipamentos:
  // só os das OS dele). Não vê orçamentos, contratos, relatórios nem o financeiro.
  TECHNICIAN: ["equipment:read", "work-orders:read", "work-orders:write"],
  // Financeiro: consulta operação (cadastros, OS e orçamentos) e gerencia o financeiro.
  FINANCE: [
    "customers:read",
    "technicians:read",
    "services:read",
    "work-orders:read",
    "quotes:read",
    "finance:read",
    "finance:write",
  ],
};

export function permissionsFor(role: string): readonly Permission[] {
  return ROLE_PERMISSIONS[role as UserRole] ?? [];
}

export function hasPermission(role: string, permission: Permission): boolean {
  return permissionsFor(role).includes(permission);
}
