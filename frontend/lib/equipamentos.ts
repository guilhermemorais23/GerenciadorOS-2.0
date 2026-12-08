/**
 * Equipamentos (Fase G): tipos da API, rótulos, chamadas e regras puras do cadastro e do
 * seletor de equipamentos usado na OS, no orçamento e no contrato. As telas só montam a
 * interface; o que é regra mora aqui para ser testado em tests/equipamentos.test.ts.
 * Quem decide de verdade é sempre o servidor — aqui é conforto (avisar antes de enviar).
 *
 * Datas sem hora ("AAAA-MM-DD": instalação, garantia) são mostradas "dd/mm/aaaa" sem passar
 * por Date, para o dia não mudar com o fuso de quem olha.
 */
import { buildListQuery, crudApi, type FieldErrors, type ListStatus } from "./cadastros";
export type { Paginated } from "./cadastros";
import { formatDayShort, isValidDayKey, type WorkOrderStatus } from "./ordens";

/* ----------------------------------------------------------------------------------------
 * Tipos devolvidos pela API (base /api/v1/equipment)
 * -------------------------------------------------------------------------------------- */

/** Situação do equipamento (diferente de Ativos/Arquivados, que é o "status" da lista). */
export type EquipmentSituation = "OPERATIONAL" | "MAINTENANCE" | "INACTIVE";

export type Equipment = {
  id: string;
  /** "EQ-0001" */
  code: string;
  number: number;
  name: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
  /** "AAAA-MM-DD" ou null. */
  installedOn: string | null;
  warrantyUntil: string | null;
  status: EquipmentSituation;
  /** Só vem para quem tem equipment:write. */
  notes?: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: string; name: string; archivedAt: string | null };
  workOrderCount: number;
  /** Data e hora (ISO) da última OS concluída com o equipamento; null = nunca. */
  lastMaintenanceAt: string | null;
};

/** Linha do histórico de OS do equipamento. */
export type EquipmentHistoryRow = {
  id: string;
  /** "OS-00012" */
  code: string;
  title: string;
  status: WorkOrderStatus;
  scheduledDate: string | null;
  completedAt: string | null;
  createdAt: string;
  technicianName: string | null;
  /** OS de preventiva de contrato (null nas outras). */
  contractId: string | null;
};

export type EquipmentDetail = Equipment & {
  history: EquipmentHistoryRow[];
  /** O histórico veio cortado (só as mais recentes). */
  historyTruncated: boolean;
  /** Contratos que cobrem o equipamento (vazio para quem não tem contracts:read). */
  contracts: { id: string; code: string; title: string; endDate: string; canceled: boolean }[];
};

/** Resumo do equipamento dentro da OS, do orçamento e do contrato. */
export type EquipmentRef = {
  id: string;
  code: string;
  number: number;
  name: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
  status: EquipmentSituation;
  archivedAt: string | null;
};

/** Corpo do POST/PATCH. Texto vazio vira null no servidor; data vazia vai como null. */
export type EquipmentInput = {
  customerId: string;
  name: string;
  brand: string;
  model: string;
  serialNumber: string;
  location: string;
  installedOn: string | null;
  warrantyUntil: string | null;
  status: EquipmentSituation;
  notes: string;
};

/* ----------------------------------------------------------------------------------------
 * Rótulos e opções prontas
 * -------------------------------------------------------------------------------------- */

export const EQUIPMENT_SITUATIONS: EquipmentSituation[] = [
  "OPERATIONAL",
  "MAINTENANCE",
  "INACTIVE",
];

export const EQUIPMENT_SITUATION_LABELS: Record<EquipmentSituation, string> = {
  OPERATIONAL: "Operacional",
  MAINTENANCE: "Em manutenção",
  INACTIVE: "Desativado",
};

/** Cor do selo da situação (classes badge-* do globals.css). */
export const EQUIPMENT_SITUATION_TONES: Record<EquipmentSituation, "green" | "amber" | "gray"> = {
  OPERATIONAL: "green",
  MAINTENANCE: "amber",
  INACTIVE: "gray",
};

/** Sugestões do campo "Equipamento" (a pessoa pode digitar qualquer outro). */
export const EQUIPMENT_NAME_SUGGESTIONS = [
  "Split Hi Wall 9.000 BTUs",
  "Split Hi Wall 12.000 BTUs",
  "Split Hi Wall 18.000 BTUs",
  "Split Hi Wall 24.000 BTUs",
  "Split Piso Teto 36.000 BTUs",
  "Split Cassete 48.000 BTUs",
  "Ar-condicionado de janela",
  "Câmara fria",
  "Freezer horizontal",
  "Refrigerador comercial",
  "Bebedouro",
  "Quadro elétrico",
  "Bomba d'água",
  "Aquecedor a gás",
];

/** Limites do servidor (repetidos para avisar antes e para o maxLength dos campos). */
export const EQUIPMENT_LIMITS = {
  name: 120,
  brand: 60,
  model: 80,
  serialNumber: 80,
  location: 120,
  notes: 1000,
  /** Máximo de equipamentos marcados numa OS, orçamento ou contrato. */
  maxLinks: 20,
} as const;

/* ----------------------------------------------------------------------------------------
 * Chamadas da API
 * -------------------------------------------------------------------------------------- */

const BASE = "/api/v1/equipment";

const crud = crudApi<EquipmentDetail, EquipmentInput>(BASE);

export type EquipmentListParams = {
  page: number;
  pageSize?: number;
  search?: string;
  status?: ListStatus;
  customerId?: string;
  situation?: EquipmentSituation | "";
};

export const equipmentApi = {
  ...crud,
  /** "/api/v1/equipment?page=1&pageSize=20&status=active&customerId=...&situation=..." */
  listPath: (params: EquipmentListParams) =>
    `${BASE}${buildListQuery({
      page: params.page,
      pageSize: params.pageSize,
      search: params.search,
      status: params.status,
      filters: { customerId: params.customerId, situation: params.situation || undefined },
    })}`,
};

/** Equipamentos ATIVOS de um cliente, para o seletor (até 100, o máximo da API). */
export function customerEquipmentPath(customerId: string): string {
  return equipmentApi.listPath({ page: 1, pageSize: 100, status: "active", customerId });
}

/** Link para cadastrar equipamento já com o cliente escolhido. */
export function newEquipmentHref(customerId?: string): string {
  return customerId
    ? `/equipamentos/novo?customerId=${encodeURIComponent(customerId)}`
    : "/equipamentos/novo";
}

/* ----------------------------------------------------------------------------------------
 * Formatação
 * -------------------------------------------------------------------------------------- */

/** "LG · Dual Inverter" (marca e modelo, o que houver). Nada = "". */
export function brandModel(item: Pick<EquipmentRef, "brand" | "model">): string {
  return [item.brand, item.model]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join(" · ");
}

/** Linha de detalhes: "LG · Dual Inverter · Série ABC123 · Sala de reunião". */
export function equipmentDetails(
  item: Pick<EquipmentRef, "brand" | "model" | "serialNumber" | "location">,
  options: { location?: boolean } = {},
): string {
  const parts = [brandModel(item)];
  const serial = item.serialNumber?.trim();
  if (serial) parts.push(`Série ${serial}`);
  const location = item.location?.trim();
  if (location && options.location !== false) parts.push(location);
  return parts.filter(Boolean).join(" · ");
}

/** Data sem hora "AAAA-MM-DD" -> "dd/mm/aaaa"; vazio -> "—". Não converte fuso. */
export function formatPlainDay(day: string | null | undefined): string {
  return day ? formatDayShort(day) : "—";
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Data e hora ISO -> "dd/mm/aaaa" no dia LOCAL de quem olha; vazio -> "Nunca". */
export function formatLastMaintenance(iso: string | null | undefined): string {
  if (!iso) return "Nunca";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Nunca";
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/**
 * Situação da garantia no dia `today` ("AAAA-MM-DD"): sem data, em garantia (até o dia,
 * inclusive) ou vencida.
 */
export function warrantyState(
  warrantyUntil: string | null | undefined,
  today: string,
): "none" | "active" | "expired" {
  if (!warrantyUntil) return "none";
  return warrantyUntil >= today ? "active" : "expired";
}

/* ----------------------------------------------------------------------------------------
 * Formulário do cadastro
 * -------------------------------------------------------------------------------------- */

/** Campos como a pessoa digitou (datas do input type=date: "AAAA-MM-DD" ou ""). */
export type EquipmentFormValues = {
  customerId: string;
  name: string;
  brand: string;
  model: string;
  serialNumber: string;
  location: string;
  installedOn: string;
  warrantyUntil: string;
  status: EquipmentSituation;
  notes: string;
};

/** Valores iniciais do formulário (novo: cliente opcional vindo da URL). */
export function equipmentFormValues(item?: Equipment, customerId = ""): EquipmentFormValues {
  return {
    customerId: item?.customer.id ?? customerId,
    name: item?.name ?? "",
    brand: item?.brand ?? "",
    model: item?.model ?? "",
    serialNumber: item?.serialNumber ?? "",
    location: item?.location ?? "",
    installedOn: item?.installedOn ?? "",
    warrantyUntil: item?.warrantyUntil ?? "",
    status: item?.status ?? "OPERATIONAL",
    notes: item?.notes ?? "",
  };
}

function checkMax(value: string, max: number, field: string, errors: FieldErrors) {
  if (value.trim().length > max) errors[field] = `Use no máximo ${max} caracteres.`;
}

/**
 * Valida e converte para o corpo da API. Cliente e nome (2 a 120) obrigatórios; datas
 * opcionais, mas válidas; a garantia não termina antes da instalação. As chaves dos erros
 * são os nomes da API, para casar com os erros que o servidor devolve.
 */
export function validateEquipment(
  values: EquipmentFormValues,
): { ok: true; input: EquipmentInput } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (!values.customerId) errors.customerId = "Escolha o cliente.";
  const name = values.name.trim();
  if (!name) errors.name = "Informe o nome ou tipo do equipamento.";
  else if (name.length < 2 || name.length > EQUIPMENT_LIMITS.name) {
    errors.name = `Use de 2 a ${EQUIPMENT_LIMITS.name} caracteres.`;
  }
  checkMax(values.brand, EQUIPMENT_LIMITS.brand, "brand", errors);
  checkMax(values.model, EQUIPMENT_LIMITS.model, "model", errors);
  checkMax(values.serialNumber, EQUIPMENT_LIMITS.serialNumber, "serialNumber", errors);
  checkMax(values.location, EQUIPMENT_LIMITS.location, "location", errors);
  checkMax(values.notes, EQUIPMENT_LIMITS.notes, "notes", errors);

  const installedOn = values.installedOn.trim();
  const warrantyUntil = values.warrantyUntil.trim();
  if (installedOn && !isValidDayKey(installedOn)) errors.installedOn = "Data inválida.";
  if (warrantyUntil && !isValidDayKey(warrantyUntil)) errors.warrantyUntil = "Data inválida.";
  // "AAAA-MM-DD" compara como texto na ordem certa.
  if (!errors.installedOn && !errors.warrantyUntil && installedOn && warrantyUntil) {
    if (warrantyUntil < installedOn) {
      errors.warrantyUntil = "A garantia não pode terminar antes da instalação.";
    }
  }
  if (!EQUIPMENT_SITUATIONS.includes(values.status)) errors.status = "Situação inválida.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    input: {
      customerId: values.customerId,
      name,
      brand: values.brand.trim(),
      model: values.model.trim(),
      serialNumber: values.serialNumber.trim(),
      location: values.location.trim(),
      installedOn: installedOn || null,
      warrantyUntil: warrantyUntil || null,
      status: values.status,
      notes: values.notes.trim(),
    },
  };
}

/* ----------------------------------------------------------------------------------------
 * Seletor de equipamentos (OS, orçamento e contrato)
 * -------------------------------------------------------------------------------------- */

/**
 * Marca/desmarca um equipamento. Não passa do limite (20): ao tentar marcar o 21º, a lista
 * não muda e volta a mensagem para mostrar.
 */
export function toggleEquipment(
  selected: readonly string[],
  id: string,
  max: number = EQUIPMENT_LIMITS.maxLinks,
): { selected: string[]; error: string | null } {
  if (selected.includes(id)) return { selected: selected.filter((x) => x !== id), error: null };
  if (selected.length >= max) {
    return { selected: [...selected], error: `Marque no máximo ${max} equipamentos.` };
  }
  return { selected: [...selected, id], error: null };
}

/** Trocar de cliente limpa a seleção (equipamento é sempre do cliente da OS). */
export function selectionAfterCustomerChange(
  previousCustomerId: string,
  nextCustomerId: string,
  selected: readonly string[],
): string[] {
  return previousCustomerId === nextCustomerId ? [...selected] : [];
}

/**
 * Opções do seletor: os equipamentos ativos do cliente e, na edição, os que já estavam
 * ligados (mesmo arquivados depois), sem repetir. Os ligados só entram se o cliente ainda
 * for o mesmo do registro. Ordem: ativos (como vieram da API) e depois os ligados que faltam.
 */
export function equipmentOptions(
  active: readonly EquipmentRef[],
  linked: readonly EquipmentRef[],
  sameCustomer: boolean,
): EquipmentRef[] {
  if (!sameCustomer) return [...active];
  const seen = new Set(active.map((e) => e.id));
  return [...active, ...linked.filter((e) => !seen.has(e.id))];
}

/** A lista marcada mudou em relação à gravada? (a ordem não importa) */
export function equipmentIdsChanged(saved: readonly string[], current: readonly string[]): boolean {
  if (saved.length !== current.length) return true;
  const set = new Set(saved);
  return current.some((id) => !set.has(id));
}

/**
 * O que mandar em equipmentIds:
 * - criação: a lista, se tiver algo (vazia não precisa ir);
 * - edição: a lista completa quando mudou ou quando o cliente mudou (o servidor limparia
 *   os equipamentos se o cliente mudasse sem a lista); senão nada (não mexe).
 */
export function equipmentIdsPayload(input: {
  editing: boolean;
  saved: readonly string[];
  current: readonly string[];
  customerChanged: boolean;
}): string[] | undefined {
  if (!input.editing) return input.current.length > 0 ? [...input.current] : undefined;
  if (input.customerChanged || equipmentIdsChanged(input.saved, input.current)) {
    return [...input.current];
  }
  return undefined;
}

/** Erro do servidor para os equipamentos ("equipmentIds" ou "equipmentIds.3"). */
export function equipmentIdsError(errors: Record<string, string>): string | undefined {
  const key = Object.keys(errors).find(
    (k) => k === "equipmentIds" || k.startsWith("equipmentIds."),
  );
  return key ? errors[key] : undefined;
}
