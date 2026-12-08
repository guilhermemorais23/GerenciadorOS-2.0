/**
 * Cadastros (Fase C): tipos, chamadas da API e regras de validação de Clientes, Técnicos e
 * Serviços. As telas só montam a interface; o que é regra mora aqui para ser testado em
 * tests/cadastros.test.ts. A validação daqui é conforto (avisa antes de enviar) — quem
 * decide de verdade é o servidor, e os erros dele também são mostrados nos campos.
 */
import { ApiError, apiFetch } from "./api";
import {
  isValidCnpj,
  isValidCpf,
  isValidEmail,
  isValidPhone,
  joinDuration,
  parseMoneyToCents,
} from "./format";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API (base /api/v1)
 * -------------------------------------------------------------------------------------- */

export type CustomerType = "COMPANY" | "PERSON";

export type Customer = {
  id: string;
  type: CustomerType;
  name: string;
  /** Só dígitos (11 = CPF, 14 = CNPJ). */
  document: string | null;
  email: string | null;
  /** Só dígitos (10 ou 11). */
  phone: string;
  city: string | null;
  address: string | null;
  notes: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  workOrderCount: number;
};

export type Technician = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  specialty: string | null;
  city: string | null;
  notes: string | null;
  hasAccess: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  activeWorkOrders: number;
  completedWorkOrders: number;
};

export type Service = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  estimatedMinutes: number | null;
  basePriceCents: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Corpo enviado no POST/PATCH. Campos opcionais vão como "" quando vazios: o servidor grava null. */
export type CustomerInput = {
  type: CustomerType;
  name: string;
  phone: string;
  document: string;
  email: string;
  city: string;
  address: string;
  notes: string;
};

export type TechnicianInput = {
  name: string;
  phone: string;
  email: string;
  specialty: string;
  city: string;
  notes: string;
};

export type ServiceInput = {
  name: string;
  category: string;
  description: string;
  estimatedMinutes: number | null;
  basePriceCents: number;
};

export type ListStatus = "active" | "archived";

export type ListParams = {
  page: number;
  pageSize?: number;
  search?: string;
  status?: ListStatus;
  /** Filtros extras de cada cadastro (type, specialty, category). Vazio = sem filtro. */
  filters?: Record<string, string | undefined>;
};

export type Paginated<T> = {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
};

/* ----------------------------------------------------------------------------------------
 * Rótulos e opções prontas
 * -------------------------------------------------------------------------------------- */

export const CUSTOMER_TYPE_LABELS: Record<CustomerType, string> = {
  COMPANY: "Empresa",
  PERSON: "Pessoa",
};

/** Valor interno da opção "Outra…" dos selects: abre um campo para digitar. */
export const OTHER_OPTION = "__other__";

export const SERVICE_CATEGORIES = [
  "Climatização",
  "Elétrica",
  "Hidráulica",
  "Refrigeração",
  "Instalação",
  "Diagnóstico",
];

export const TECHNICIAN_SPECIALTIES = [
  "Climatização",
  "Elétrica",
  "Hidráulica",
  "Refrigeração",
  "Instalação",
  "Multifuncional",
];

/** Junta as opções prontas com as que a empresa já usa, sem repetir (ignora maiúsculas). */
export function mergeOptions(base: string[], extra: string[]): string[] {
  const seen = new Set(base.map((v) => v.toLocaleLowerCase("pt-BR")));
  const result = [...base];
  for (const value of extra) {
    const key = value.trim().toLocaleLowerCase("pt-BR");
    if (key && !seen.has(key)) {
      seen.add(key);
      result.push(value.trim());
    }
  }
  return result;
}

/** Limites do servidor, repetidos aqui para avisar antes de enviar e para o maxLength dos campos. */
export const LIMITS = {
  name: 120,
  email: 254,
  city: 80,
  address: 300,
  notes: 1000,
  specialty: 60,
  category: 60,
  description: 500,
  maxPriceCents: 100_000_000,
} as const;

/* ----------------------------------------------------------------------------------------
 * Chamadas da API
 * -------------------------------------------------------------------------------------- */

const PAGE_SIZE = 20;

/** Monta a query string da lista: "?page=1&pageSize=20&status=active&search=...". */
export function buildListQuery(params: ListParams): string {
  const query = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize ?? PAGE_SIZE),
    status: params.status ?? "active",
  });
  const search = params.search?.trim();
  if (search) query.set("search", search);
  for (const [key, value] of Object.entries(params.filters ?? {})) {
    if (value) query.set(key, value);
  }
  return `?${query.toString()}`;
}

/**
 * As APIs de cadastro têm o mesmo formato; esta fábrica cria as chamadas de cada uma
 * (também usada por Equipamentos, em lib/equipamentos.ts).
 */
export function crudApi<T, Input>(base: string) {
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  return {
    /** Caminho da lista (usado pelo hook de carregamento, que faz o GET). */
    listPath: (params: ListParams) => `${base}${buildListQuery(params)}`,
    /** Caminho de um registro. */
    itemPath: one,
    create: (body: Input) => apiFetch<T>(base, { method: "POST", body }),
    update: (id: string, body: Partial<Input>) => apiFetch<T>(one(id), { method: "PATCH", body }),
    archive: (id: string) => apiFetch<T>(`${one(id)}/archive`, { method: "POST" }),
    unarchive: (id: string) => apiFetch<T>(`${one(id)}/unarchive`, { method: "POST" }),
  };
}

export const customersApi = crudApi<Customer, CustomerInput>("/api/v1/customers");
export const techniciansApi = crudApi<Technician, TechnicianInput>("/api/v1/technicians");
export const servicesApi = crudApi<Service, ServiceInput>("/api/v1/services");

/** Especialidades e categorias que a empresa já usa (alimentam filtros e selects). */
export const TECHNICIAN_SPECIALTIES_PATH = "/api/v1/technicians/specialties";
export const SERVICE_CATEGORIES_PATH = "/api/v1/services/categories";

/* ----------------------------------------------------------------------------------------
 * Erros do servidor -> mensagens na tela
 * -------------------------------------------------------------------------------------- */

export type FieldErrors = Record<string, string>;

/**
 * 400 VALIDATION_ERROR: details = [{ path, message }]. O path pode vir como texto ("phone")
 * ou lista (["phone"]); usamos o primeiro nível, que é o nome do campo do corpo enviado.
 */
export function fieldErrorsFromApi(err: unknown): FieldErrors {
  if (!(err instanceof ApiError) || err.code !== "VALIDATION_ERROR") return {};
  if (!Array.isArray(err.details)) return {};
  const errors: FieldErrors = {};
  for (const item of err.details as { path?: unknown; message?: unknown }[]) {
    const path = Array.isArray(item?.path) ? item.path[0] : item?.path;
    const key = typeof path === "string" ? path.split(".")[0] : undefined;
    if (key && typeof item.message === "string" && !errors[key]) errors[key] = item.message;
  }
  return errors;
}

export type Conflict = { id: string; name: string; archived: boolean };

/** 409 (documento ou nome repetido): devolve o cadastro que já existe, para abrir o link. */
export function conflictFromApi(err: unknown, code: string): Conflict | null {
  if (!(err instanceof ApiError) || err.status !== 409 || err.code !== code) return null;
  const d = err.details as Partial<Conflict> | undefined;
  if (!d || typeof d.id !== "string") return null;
  return {
    id: d.id,
    name: typeof d.name === "string" ? d.name : "",
    archived: d.archived === true,
  };
}

/* ----------------------------------------------------------------------------------------
 * Validação dos formulários (antes de enviar)
 * -------------------------------------------------------------------------------------- */

function checkName(name: string, errors: FieldErrors, label = "o nome") {
  const value = name.trim();
  if (!value) errors.name = `Informe ${label}.`;
  else if (value.length < 2 || value.length > LIMITS.name) {
    errors.name = `Use de 2 a ${LIMITS.name} caracteres.`;
  }
}

function checkPhone(phone: string, errors: FieldErrors) {
  if (!phone.trim()) errors.phone = "Informe o telefone.";
  else if (!isValidPhone(phone)) {
    errors.phone = "Telefone com DDD: 10 dígitos (fixo) ou 11 (celular).";
  }
}

function checkEmail(email: string, errors: FieldErrors) {
  const value = email.trim();
  if (!value) return;
  if (value.length > LIMITS.email || !isValidEmail(value)) {
    errors.email = "E-mail inválido. Ex.: nome@empresa.com.br";
  }
}

function checkMax(value: string, max: number, field: string, errors: FieldErrors) {
  if (value.trim().length > max) errors[field] = `Use no máximo ${max} caracteres.`;
}

/** Cliente: nome e telefone obrigatórios; CPF/CNPJ e e-mail só são conferidos se preenchidos. */
export function validateCustomer(input: CustomerInput): FieldErrors {
  const errors: FieldErrors = {};
  checkName(input.name, errors);
  checkPhone(input.phone, errors);
  const document = input.document.trim();
  if (document) {
    if (input.type === "COMPANY" && !isValidCnpj(document)) {
      errors.document = "CNPJ inválido. Confira os números.";
    }
    if (input.type === "PERSON" && !isValidCpf(document)) {
      errors.document = "CPF inválido. Confira os números.";
    }
  }
  checkEmail(input.email, errors);
  checkMax(input.city, LIMITS.city, "city", errors);
  checkMax(input.address, LIMITS.address, "address", errors);
  checkMax(input.notes, LIMITS.notes, "notes", errors);
  return errors;
}

/** Técnico: nome e telefone obrigatórios; e-mail conferido se preenchido. */
export function validateTechnician(input: TechnicianInput): FieldErrors {
  const errors: FieldErrors = {};
  checkName(input.name, errors);
  checkPhone(input.phone, errors);
  checkEmail(input.email, errors);
  checkMax(input.specialty, LIMITS.specialty, "specialty", errors);
  checkMax(input.city, LIMITS.city, "city", errors);
  checkMax(input.notes, LIMITS.notes, "notes", errors);
  return errors;
}

/** Campos do formulário de serviço como a pessoa digitou (duração e preço ainda em texto). */
export type ServiceFormValues = {
  name: string;
  category: string;
  description: string;
  hours: string;
  minutes: string;
  price: string;
};

/**
 * Serviço: valida e converte para o corpo da API. Nome e categoria obrigatórios; preço em
 * texto ("1.234,56") vira centavos — vazio conta como R$ 0,00 (preço "a combinar").
 * As chaves dos erros usam os nomes da API (estimatedMinutes, basePriceCents) para casar
 * com os erros que o servidor devolve.
 */
export function validateService(
  values: ServiceFormValues,
): { ok: true; input: ServiceInput } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  checkName(values.name, errors, "o nome do serviço");
  const category = values.category.trim();
  if (!category) errors.category = "Escolha ou digite a categoria.";
  else checkMax(category, LIMITS.category, "category", errors);
  checkMax(values.description, LIMITS.description, "description", errors);

  const duration = joinDuration(values.hours, values.minutes);
  if (!duration.ok) errors.estimatedMinutes = duration.message;

  let cents: number | null = 0;
  if (values.price.trim()) {
    cents = parseMoneyToCents(values.price);
    if (cents === null) errors.basePriceCents = "Preço inválido. Use o formato 150,00.";
    else if (cents > LIMITS.maxPriceCents) {
      errors.basePriceCents = "O preço máximo é R$ 1.000.000,00.";
    }
  }

  if (Object.keys(errors).length > 0 || !duration.ok || cents === null) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    input: {
      name: values.name.trim(),
      category,
      description: values.description.trim(),
      estimatedMinutes: duration.minutes,
      basePriceCents: cents,
    },
  };
}

/* ----------------------------------------------------------------------------------------
 * Cliente rápido (Orçamento e Nova OS)
 * -------------------------------------------------------------------------------------- */

/** Endereço completo do cadastro do cliente: "Rua das Flores, 10 - Recife". */
export function customerAddress(customer: Pick<Customer, "address" | "city">): string {
  const address = customer.address?.trim() ?? "";
  const city = customer.city?.trim() ?? "";
  if (address && city && !address.toLowerCase().includes(city.toLowerCase())) {
    return `${address} - ${city}`;
  }
  return address || city;
}

/**
 * Endereço do atendimento depois de escolher o cliente. Preenche com o do cadastro quando o
 * campo está vazio ou ainda tem o endereço sugerido do cliente anterior (a pessoa só trocou
 * de cliente). Se ela digitou outro endereço, mantém o que ela digitou.
 * `suggestion` = o endereço que a tela preencheu sozinha da última vez (para comparar).
 */
export function addressAfterCustomerPick(
  current: string,
  suggestion: string,
  customer: Pick<Customer, "address" | "city"> | null,
): { address: string; suggestion: string } {
  const next = customer ? customerAddress(customer) : "";
  const untouched = !current.trim() || current.trim() === suggestion.trim();
  if (!untouched) return { address: current, suggestion };
  return { address: next, suggestion: next };
}
