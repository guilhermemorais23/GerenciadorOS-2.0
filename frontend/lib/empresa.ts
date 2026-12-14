/**
 * Dados da empresa (Configurações › Dados da empresa e tela de boas-vindas do 1º acesso).
 * GET/PATCH /api/v1/settings/company; a logo continua em /api/v1/settings/report/logo.
 * Regras puras aqui (testadas em tests/empresa.test.ts); quem decide de verdade é o servidor.
 */
import { apiFetch } from "./api";
import { isValidCnpj, isValidCpf, isValidEmail, maskPhone, onlyDigits } from "./format";
import { SETTINGS_ADDRESS_MAX, maskCpfOrCnpj } from "./relatorio";

export const COMPANY_NAME_MIN = 2;
export const COMPANY_NAME_MAX = 120;

/** Resposta da API. Campos vazios chegam como null. */
export type Company = {
  name: string;
  document: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  hasLogo: boolean;
  needsSetup: boolean;
  /** Nome da pessoa logada (a API devolve; usado nas boas-vindas). */
  userName?: string;
};

/** Valores do formulário como digitados (vazio = não informado). */
export type CompanyDraft = {
  name: string;
  document: string;
  phone: string;
  email: string;
  address: string;
};

export type CompanyPayload = Partial<{
  name: string;
  document: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  userName: string;
  finishSetup: true;
}>;

export const companyPaths = { company: "/api/v1/settings/company" };

export const companyApi = {
  get: () => apiFetch<Company>(companyPaths.company),
  save: (body: CompanyPayload) =>
    apiFetch<Company>(companyPaths.company, { method: "PATCH", body }),
};

/** Dados salvos -> formulário (documento e telefone já com máscara; nulo vira vazio). */
export function companyDraftFrom(company: Company): CompanyDraft {
  return {
    name: company.name,
    document: maskCpfOrCnpj(company.document ?? ""),
    phone: maskPhone(company.phone ?? ""),
    email: company.email ?? "",
    address: company.address ?? "",
  };
}

/** Nome da pessoa (passo 1 das boas-vindas): 2 a 120 letras, sem espaços nas pontas. */
export function validateUserName(value: string): string {
  const name = value.trim();
  if (name.length < COMPANY_NAME_MIN) return "Informe o seu nome.";
  if (name.length > COMPANY_NAME_MAX) return `Use no máximo ${COMPANY_NAME_MAX} caracteres.`;
  return "";
}

/** Erros por campo (chaves iguais às da API). */
export function validateCompany(draft: CompanyDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = draft.name.trim();
  if (name.length < COMPANY_NAME_MIN) errors.name = "Informe o nome da empresa.";
  else if (name.length > COMPANY_NAME_MAX) {
    errors.name = `Use no máximo ${COMPANY_NAME_MAX} caracteres.`;
  }
  const document = onlyDigits(draft.document);
  if (document) {
    const valid =
      (document.length === 11 && isValidCpf(document)) ||
      (document.length === 14 && isValidCnpj(document));
    if (!valid) errors.document = "CNPJ ou CPF inválido.";
  }
  const phone = onlyDigits(draft.phone);
  if (phone && (phone.length < 10 || phone.length > 11)) {
    errors.phone = "Telefone com DDD (10 ou 11 números).";
  }
  const email = draft.email.trim();
  if (email && (!isValidEmail(email) || email.length > 160)) errors.email = "E-mail inválido.";
  if (draft.address.trim().length > SETTINGS_ADDRESS_MAX) {
    errors.address = `Use no máximo ${SETTINGS_ADDRESS_MAX} caracteres.`;
  }
  return errors;
}

/**
 * Só o que mudou vai no PATCH (chamar depois de validar). Documento e telefone vão só com
 * os números; campo apagado vai como null. `finishSetup` encerra as boas-vindas.
 */
export function companyPayload(
  draft: CompanyDraft,
  saved: CompanyDraft,
  options: { finishSetup?: boolean; userName?: string } = {},
): CompanyPayload {
  const body: CompanyPayload = {};
  const digits = (v: string) => onlyDigits(v) || null;
  const text = (v: string) => v.trim() || null;
  if (draft.name.trim() !== saved.name.trim()) body.name = draft.name.trim();
  if (digits(draft.document) !== digits(saved.document)) body.document = digits(draft.document);
  if (digits(draft.phone) !== digits(saved.phone)) body.phone = digits(draft.phone);
  const email = (v: string) => text(v)?.toLowerCase() ?? null;
  if (email(draft.email) !== email(saved.email)) body.email = email(draft.email);
  if (text(draft.address) !== text(saved.address)) body.address = text(draft.address);
  if (options.userName !== undefined) body.userName = options.userName.trim();
  if (options.finishSetup) body.finishSetup = true;
  return body;
}

/** "Preencher depois": só o nome da pessoa (se veio) e o fim das boas-vindas. */
export function skipSetupPayload(userName?: string): CompanyPayload {
  return userName === undefined
    ? { finishSetup: true }
    : { userName: userName.trim(), finishSetup: true };
}

/** A tela de boas-vindas só vale para empresa com needsSetup (o servidor já filtra por permissão). */
export function needsSetupScreen(session: {
  kind: string;
  organization?: { needsSetup?: boolean };
}): boolean {
  return session.kind === "organization" && session.organization?.needsSetup === true;
}
