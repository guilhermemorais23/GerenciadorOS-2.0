import type { Prisma } from "../../generated/prisma/client.js";
import { notifyWorkOrderCompleted } from "../notifications/notifications.service.js";

export type CompletionContext = {
  organizationId: string;
  workOrderId: string;
  /** Quem concluiu (não recebe o próprio aviso). */
  actorUserId: string;
};

/**
 * Ponto ÚNICO de "OS concluída". Roda DENTRO da transação que grava o status COMPLETED,
 * então só acontece se a conclusão foi de fato gravada.
 *
 * Aqui: avisa dono, administradores e gestores no sino.
 *
 * Depois que a transação termina, o WorkOrdersService chama o gancho afterCompleted, que
 * gera o PDF da OS (ReportsService.generateAfterCompletion). Gerar PDF é lento e pode
 * falhar, por isso fica FORA desta transação: a conclusão vale mesmo se o PDF falhar (fica
 * uma versão FAILED e a tela oferece "Gerar de novo"). O envio ao cliente é feito por quem
 * concluiu, na janela de envio (e chama notifyWorkOrderSent).
 */
export async function onWorkOrderCompleted(
  tx: Prisma.TransactionClient,
  context: CompletionContext,
): Promise<void> {
  await notifyWorkOrderCompleted(tx, context);
}
