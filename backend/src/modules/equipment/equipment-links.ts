// Vínculo de equipamentos com OS, orçamento e contrato (Fase G). Um lugar só para validar
// os ids enviados pela tela e regravar a lista: os três cadastros seguem a mesma regra.
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { EQUIPMENT_LIMITS, formatEquipmentCode } from "./equipment-rules.js";

/**
 * Lista de ids de equipamentos (opcional nos formulários). Repetidos são ignorados.
 * Vazia = nenhum equipamento.
 */
export const equipmentIdsSchema = z
  .array(z.string().min(1).max(64), { error: "Lista de equipamentos inválida." })
  .max(EQUIPMENT_LIMITS.maxLinks, `Marque no máximo ${EQUIPMENT_LIMITS.maxLinks} equipamentos.`)
  .transform((ids) => [...new Set(ids)]);

/** Campos do equipamento que saem junto da OS, do orçamento e do contrato. */
export const equipmentSummarySelect = {
  id: true,
  code: true,
  name: true,
  brand: true,
  model: true,
  serialNumber: true,
  location: true,
  status: true,
  archivedAt: true,
} as const satisfies Prisma.EquipmentSelect;

type SummaryRow = Prisma.EquipmentGetPayload<{ select: typeof equipmentSummarySelect }>;

/** Equipamento como a API devolve dentro da OS/orçamento/contrato (código já formatado). */
export function toEquipmentSummary(row: SummaryRow) {
  return { ...row, number: row.code, code: formatEquipmentCode(row.code) };
}

/** Ordem estável das listas: pelo código (EQ-0001, EQ-0002...). */
export function sortedSummaries(links: { equipment: SummaryRow }[]) {
  return links
    .map((link) => link.equipment)
    .sort((a, b) => a.code - b.code)
    .map(toEquipmentSummary);
}

/**
 * Confere os ids enviados: todos da MESMA empresa e do MESMO cliente, e ativos. Um
 * equipamento já vinculado que foi arquivado depois pode continuar na lista (`keepIds`):
 * editar a OS não obriga a tirá-lo. Qualquer outro caso -> 400 no campo equipmentIds
 * (não revela se o id existe em outra empresa).
 */
export async function resolveEquipmentIds(
  db: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  customerId: string,
  ids: readonly string[],
  keepIds: readonly string[] = [],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db.equipment.findMany({
    where: { organizationId, customerId, id: { in: [...ids] } },
    select: { id: true, archivedAt: true },
  });
  const ok = new Set(
    rows.filter((row) => row.archivedAt === null || keepIds.includes(row.id)).map((r) => r.id),
  );
  if (ids.some((id) => !ok.has(id))) {
    throw new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [
      {
        path: "equipmentIds",
        message: "Equipamento não encontrado, arquivado ou de outro cliente.",
      },
    ]);
  }
  return [...ids];
}

/** Mesmo conjunto de ids (ordem não importa)? */
export function sameIds(a: readonly string[], b: readonly string[]) {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/** Regrava os equipamentos da OS (apaga os antigos e grava a lista nova). */
export async function replaceWorkOrderEquipment(
  tx: Prisma.TransactionClient,
  organizationId: string,
  workOrderId: string,
  ids: readonly string[],
) {
  await tx.workOrderEquipment.deleteMany({ where: { organizationId, workOrderId } });
  if (ids.length === 0) return;
  await tx.workOrderEquipment.createMany({
    data: ids.map((equipmentId) => ({ organizationId, workOrderId, equipmentId })),
  });
}

/** Regrava os equipamentos do orçamento. */
export async function replaceQuoteEquipment(
  tx: Prisma.TransactionClient,
  organizationId: string,
  quoteId: string,
  ids: readonly string[],
) {
  await tx.quoteEquipment.deleteMany({ where: { organizationId, quoteId } });
  if (ids.length === 0) return;
  await tx.quoteEquipment.createMany({
    data: ids.map((equipmentId) => ({ organizationId, quoteId, equipmentId })),
  });
}

/** Regrava os equipamentos cobertos pelo contrato. */
export async function replaceContractEquipment(
  tx: Prisma.TransactionClient,
  organizationId: string,
  contractId: string,
  ids: readonly string[],
) {
  await tx.contractEquipment.deleteMany({ where: { organizationId, contractId } });
  if (ids.length === 0) return;
  await tx.contractEquipment.createMany({
    data: ids.map((equipmentId) => ({ organizationId, contractId, equipmentId })),
  });
}
