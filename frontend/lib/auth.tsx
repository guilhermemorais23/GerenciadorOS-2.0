"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { ApiError, apiFetch } from "./api";

/** Mesmas permissões do backend (backend/src/shared/permissions.ts). */
export type Permission =
  | "users:read"
  | "users:manage"
  | "customers:read"
  | "customers:write"
  | "technicians:read"
  | "technicians:write"
  | "services:read"
  | "services:write"
  | "equipment:read"
  | "equipment:write"
  | "contracts:read"
  | "contracts:write"
  | "reports:read"
  | "work-orders:read"
  | "work-orders:write"
  | "work-orders:assign"
  | "quotes:read"
  | "quotes:write"
  | "tickets:read"
  | "tickets:write"
  | "finance:read"
  | "finance:write"
  | "time-clock:read"
  | "time-clock:write"
  | "settings:manage";

type SessionBase = {
  user: { id: string; name: string; email: string; role: string };
  permissions: Permission[];
};

export type Session =
  | (SessionBase & { kind: "platform" })
  | (SessionBase & {
      kind: "organization";
      organization: {
        id: string;
        name: string;
        slug: string;
        /** 1º acesso: a empresa ainda não passou pelas boas-vindas (só vem true para quem gerencia). */
        needsSetup?: boolean;
      };
      plan: "BASIC" | "TEAM";
      addons: string[];
    });

type AuthState =
  | { status: "loading" }
  | { status: "authenticated"; session: Session }
  | { status: "unauthenticated" }
  | { status: "error"; error: ApiError };

type AuthContextValue = {
  state: AuthState;
  login: (email: string, password: string) => Promise<Session>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: Permission) => boolean;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function toApiError(err: unknown): ApiError {
  return err instanceof ApiError ? err : new ApiError(0, "UNKNOWN", "Erro inesperado.");
}

/**
 * Guarda a sessão atual. A fonte de verdade é o servidor (GET /auth/me):
 * o frontend nunca lê o cookie (ele é httpOnly) nem decide sozinho quem é o usuário.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  const refresh = useCallback(async () => {
    try {
      const session = await apiFetch<Session>("/api/v1/auth/me");
      setState({ status: "authenticated", session });
    } catch (err) {
      const error = toApiError(err);
      setState(error.status === 401 ? { status: "unauthenticated" } : { status: "error", error });
    }
  }, []);

  useEffect(() => {
    // Verificação inicial da sessão ao abrir o sistema.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const session = await apiFetch<Session>("/api/v1/auth/login", {
      method: "POST",
      body: { email, password },
    });
    setState({ status: "authenticated", session });
    return session;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch<void>("/api/v1/auth/logout", { method: "POST" });
    } finally {
      setState({ status: "unauthenticated" });
    }
  }, []);

  const can = useCallback(
    (permission: Permission) =>
      state.status === "authenticated" && state.session.permissions.includes(permission),
    [state],
  );

  return (
    <AuthContext.Provider value={{ state, login, logout, refresh, can }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth precisa estar dentro de <AuthProvider>.");
  return ctx;
}

export const ROLE_LABELS: Record<string, string> = {
  OWNER: "Proprietário",
  PLATFORM_ADMIN: "Dono da plataforma",
  ADMIN: "Administrador",
  MANAGER: "Gestor",
  TECHNICIAN: "Técnico",
  FINANCE: "Financeiro",
};

export function initials(name: string): string {
  const parts = name
    .replace(/\(.*?\)/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  // "Ana Souza" -> "AS"; uma palavra só ("TechManutenção") -> "TE".
  const letters =
    parts.length > 1
      ? (parts[0]?.[0] ?? "") + (parts.at(-1)?.[0] ?? "")
      : (parts[0] ?? "").slice(0, 2);
  return letters.toUpperCase();
}
