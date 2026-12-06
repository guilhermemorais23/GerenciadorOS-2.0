import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Reserva o próximo número de OS da empresa.
 *
 * Deve ser chamado DENTRO da mesma transação que cria a OS:
 *
 *   await prisma.$transaction(async (tx) => {
 *     const number = await nextWorkOrderNumber(tx, organizationId);
 *     return tx.workOrder.create({ data: { number, organizationId, ... } });
 *   });
 *
 * Por que é seguro: o incremento é um único UPDATE atômico no contador da própria
 * empresa (Organization.workOrderSeq). Se a criação da OS falhar, a transação inteira
 * é desfeita e o número não é "queimado". A constraint única (organizationId, number)
 * no banco é a última barreira contra duplicidade.
 */
export async function nextWorkOrderNumber(
  tx: Prisma.TransactionClient,
  organizationId: string,
): Promise<number> {
  const org = await tx.organization.update({
    where: { id: organizationId },
    data: { workOrderSeq: { increment: 1 } },
    select: { workOrderSeq: true },
  });
  return org.workOrderSeq;
}

/** Formato exibido ao usuário: 42 -> "OS-00042". */
export function formatWorkOrderNumber(number: number): string {
  return `OS-${String(number).padStart(5, "0")}`;
}
