/**
 * Acesso do técnico ao aplicativo (plano Equipe): tipos, chamadas e regras puras do convite.
 * A tela (app/tecnicos/_components/technician-access.tsx) só monta a interface; quem decide
 * de verdade é o servidor (permissão users:manage). Testes em tests/acesso-tecnico.test.ts.
 */
import { apiFetch } from "./api";
import { isValidEmail, onlyDigits } from "./format";
import { formatDateTime } from "./ordens";

export type AccessStatus = "NONE" | "PENDING" | "EXPIRED" | "ACTIVE" | "REMOVED";

export type TechnicianAccess = {
  status: AccessStatus;
  /** E-mail de login. */
  email: string | null;
  /** Só quando PENDING. */
  expiresAt: string | null;
  /** Só quando ACTIVE. */
  lastLoginAt: string | null;
};

/** Resposta do convite. O link só vem aqui: o servidor não o devolve de novo. */
export type InviteResult = {
  access: TechnicianAccess;
  invitationUrl: string;
  emailSent: boolean;
};

/** Caminhos da API de acesso de um técnico. */
export function accessPaths(technicianId: string) {
  const base = `/api/v1/technicians/${encodeURIComponent(technicianId)}/access`;
  return { get: base, invite: `${base}/invite`, remove: base };
}

export const accessApi = {
  invite: (technicianId: string, email: string) =>
    apiFetch<InviteResult>(accessPaths(technicianId).invite, { method: "POST", body: { email } }),
  remove: (technicianId: string) =>
    apiFetch<TechnicianAccess>(accessPaths(technicianId).remove, { method: "DELETE" }),
};

/** Texto do botão principal de cada estado. */
export function accessActionLabel(status: AccessStatus): string {
  switch (status) {
    case "EXPIRED":
      return "Gerar novo convite";
    case "REMOVED":
      return "Liberar acesso de novo";
    case "PENDING":
      return "Gerar novo link";
    default:
      return "Convidar técnico";
  }
}

export function isPendingInvite(access: TechnicianAccess): boolean {
  return access.status === "PENDING";
}

/** Frase que resume a situação do acesso. */
export function accessSummary(access: TechnicianAccess): string {
  switch (access.status) {
    case "PENDING":
      return `Convite enviado, esperando ${access.email ?? "o técnico"} criar a senha. O link vale até ${formatDateTime(access.expiresAt)}.`;
    case "ACTIVE":
      return access.lastLoginAt
        ? `Acesso ativo com ${access.email ?? "o e-mail cadastrado"}. Último acesso: ${formatDateTime(access.lastLoginAt)}.`
        : `Acesso ativo com ${access.email ?? "o e-mail cadastrado"}. O técnico ainda não entrou.`;
    case "EXPIRED":
      return "O convite venceu sem o técnico criar a senha. Gere um novo para ele entrar.";
    case "REMOVED":
      return "O acesso deste técnico foi removido. Ele não consegue mais entrar.";
    default:
      return "Este técnico não tem acesso. Convide por e-mail para ele ver só as OS dele no celular.";
  }
}

/** Erro do campo de e-mail do convite ("" = ok). */
export function inviteEmailError(email: string): string {
  const value = email.trim();
  if (!value) return "Informe o e-mail do técnico.";
  if (!isValidEmail(value)) return "E-mail inválido.";
  return "";
}

/** Link absoluto: se o servidor mandar só o caminho, completa com a origem do site. */
export function fullInvitationUrl(url: string, origin: string): string {
  return /^https?:\/\//i.test(url) ? url : `${origin}${url.startsWith("/") ? "" : "/"}${url}`;
}

/** Link do WhatsApp com a mensagem pronta; null se o telefone não serve (sem botão). */
export function whatsappInviteUrl(
  phone: string,
  link: string,
  technicianName: string,
  companyName: string,
): string | null {
  let digits = onlyDigits(phone);
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  if (!/^55\d{10,11}$/.test(digits)) return null;
  const text = `Olá, ${technicianName}! ${companyName} te convidou para acessar o Gerenciador OS. Crie sua senha por este link: ${link}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Aviso sobre o e-mail logo depois de convidar. */
export function emailSentNotice(emailSent: boolean, email: string): string {
  return emailSent
    ? `Também enviamos o convite para ${email}.`
    : "O e-mail não foi enviado: mande o link abaixo para o técnico.";
}
