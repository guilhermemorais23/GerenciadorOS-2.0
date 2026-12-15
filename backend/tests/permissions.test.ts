import { describe, expect, it } from "vitest";
import { USER_ROLES } from "../src/shared/constants.js";
import { hasPermission, PERMISSIONS, ROLE_PERMISSIONS } from "../src/shared/permissions.js";

describe("tabela de permissões", () => {
  it("todo papel existente tem permissões definidas, e só permissões conhecidas", () => {
    for (const role of USER_ROLES) {
      expect(ROLE_PERMISSIONS[role].length).toBeGreaterThan(0);
      for (const p of ROLE_PERMISSIONS[role]) expect(PERMISSIONS).toContain(p);
    }
  });

  it("papel desconhecido não tem nenhuma permissão", () => {
    expect(hasPermission("HACKER", "users:read")).toBe(false);
  });

  it("técnico não gerencia usuários nem financeiro", () => {
    expect(hasPermission("TECHNICIAN", "users:manage")).toBe(false);
    expect(hasPermission("TECHNICIAN", "finance:read")).toBe(false);
    expect(hasPermission("TECHNICIAN", "work-orders:write")).toBe(true);
  });

  it("técnico só vê o que é dele: sem clientes, técnicos e serviços; gestão e financeiro mantêm", () => {
    for (const p of ["customers:read", "technicians:read", "services:read"] as const) {
      expect(hasPermission("TECHNICIAN", p)).toBe(false);
      for (const role of ["OWNER", "ADMIN", "MANAGER", "FINANCE"]) {
        expect(hasPermission(role, p)).toBe(true);
      }
    }
    for (const p of ["equipment:read", "work-orders:read", "work-orders:write"] as const) {
      expect(hasPermission("TECHNICIAN", p)).toBe(true);
    }
  });

  it("somente OWNER e ADMIN gerenciam usuários e configurações", () => {
    const managers = USER_ROLES.filter((r) => hasPermission(r, "users:manage"));
    expect(managers).toEqual(["OWNER", "ADMIN"]);
    expect(USER_ROLES.filter((r) => hasPermission(r, "settings:manage"))).toEqual([
      "OWNER",
      "ADMIN",
    ]);
  });
});
