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

  it("somente OWNER e ADMIN gerenciam usuários e configurações", () => {
    const managers = USER_ROLES.filter((r) => hasPermission(r, "users:manage"));
    expect(managers).toEqual(["OWNER", "ADMIN"]);
    expect(USER_ROLES.filter((r) => hasPermission(r, "settings:manage"))).toEqual([
      "OWNER",
      "ADMIN",
    ]);
  });
});
