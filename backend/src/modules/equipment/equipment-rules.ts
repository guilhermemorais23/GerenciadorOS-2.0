// Regras puras dos equipamentos (Fase G), sem banco: código EQ-0001, situações e o resumo de
// uma linha usado no PDF da OS e nas listas. Testadas em tests/equipment.test.ts.

/** Situação do equipamento (escolhida pela gestão). */
export const EQUIPMENT_STATUSES = ["OPERATIONAL", "MAINTENANCE", "INACTIVE"] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];

export const EQUIPMENT_STATUS_LABELS: Record<EquipmentStatus, string> = {
  OPERATIONAL: "Operacional",
  MAINTENANCE: "Em manutenção",
  INACTIVE: "Desativado",
};

/** Limites dos campos (o formulário repete os mesmos). */
export const EQUIPMENT_LIMITS = {
  name: 120,
  brand: 60,
  model: 80,
  serialNumber: 80,
  location: 120,
  notes: 1000,
  /** Equipamentos marcados numa OS, orçamento ou contrato. */
  maxLinks: 20,
} as const;

/** 7 -> "EQ-0007" (4 dígitos; passa de 9999 sem cortar: "EQ-12345"). */
export function formatEquipmentCode(code: number): string {
  return `EQ-${String(code).padStart(4, "0")}`;
}

/** "EQ-0007", "eq 7" ou "EQ7" -> 7. Outro texto -> null. */
export function parseEquipmentCode(text: string): number | null {
  const match = /^eq[\s-]*0*(\d{1,9})$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}

type EquipmentText = {
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
};

/**
 * Resumo de uma linha: "LG Dual Inverter · Série LG12-884 · Local: Sala 2". Só o que foi
 * preenchido entra (sem "não informado"). Tudo vazio -> "".
 */
export function equipmentDetails(e: EquipmentText): string {
  const brandModel = [e.brand, e.model].filter(Boolean).join(" ");
  return [
    brandModel,
    e.serialNumber ? `Série ${e.serialNumber}` : "",
    e.location ? `Local: ${e.location}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
