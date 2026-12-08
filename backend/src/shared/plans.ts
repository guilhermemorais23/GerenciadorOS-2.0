import type { Permission } from "./permissions.js";

export const PLANS = ["BASIC", "TEAM"] as const;
export type OrganizationPlan = (typeof PLANS)[number];
export const ADDONS = ["TIME_CLOCK"] as const;
export type OrganizationAddon = (typeof ADDONS)[number];
export const ORGANIZATION_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];

/** Funções de produto liberadas em cada plano ou extra. */
const PLAN_FEATURES: Record<OrganizationPlan, ReadonlySet<string>> = {
  BASIC: new Set(["FIELD", "FINANCE"]),
  TEAM: new Set(["FIELD", "FINANCE", "TEAM"]),
};

const ADDON_FEATURES: Record<OrganizationAddon, string> = {
  TIME_CLOCK: "TIME_CLOCK",
};

const FEATURE_PERMISSIONS: Record<string, readonly Permission[]> = {
  FIELD: [
    "customers:read",
    "customers:write",
    "services:read",
    "services:write",
    "work-orders:read",
    "work-orders:write",
    // Orçamentos existem nos dois planos (no Básico o dono orça e faz).
    "quotes:read",
    "quotes:write",
    "equipment:read",
    "equipment:write",
    "contracts:read",
    "contracts:write",
    "reports:read",
    // Chamados existem nos dois planos.
    "tickets:read",
    "tickets:write",
  ],
  FINANCE: ["finance:read", "finance:write"],
  TEAM: [
    "users:read",
    "users:manage",
    "technicians:read",
    "technicians:write",
    "work-orders:assign",
  ],
  TIME_CLOCK: ["time-clock:read", "time-clock:write"],
};

/** Interseção das permissões do papel com as funções contratadas pela empresa. */
export function effectivePermissions(
  rolePermissions: readonly Permission[],
  plan: string,
  addons: readonly string[],
): readonly Permission[] {
  const features = PLAN_FEATURES[plan as OrganizationPlan];
  if (!features) return [];
  const enabledFeatures = new Set(features);
  for (const addon of addons) {
    const feature = ADDON_FEATURES[addon as OrganizationAddon];
    if (feature) enabledFeatures.add(feature);
  }
  const allowed = new Set<Permission>();
  for (const feature of enabledFeatures) {
    for (const permission of FEATURE_PERMISSIONS[feature] ?? []) allowed.add(permission);
  }
  // Settings é comum a todos os planos, mas segue dependendo do papel.
  allowed.add("settings:manage");
  return rolePermissions.filter((permission) => allowed.has(permission));
}
