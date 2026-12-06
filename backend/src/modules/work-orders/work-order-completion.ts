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
 * Hoje: avisa dono, administradores e gestores no sino.
 *
 * Próxima fase (já desenhada, não implementada aqui): gerar o PDF da OS no modelo escolhido
 * pela empresa e enviar ao cliente por e-mail (WhatsApp depois). Como gerar PDF e mandar
 * e-mail são lentos e podem falhar, eles NÃO devem rodar dentro desta transação: a ideia
 * é gravar aqui um pedido de envio (fila) e um job processar depois, chamando
 * notifyWorkOrderSent quando o envio der certo.
 */
export async function onWorkOrderCompleted(
  tx: Prisma.TransactionClient,
  context: CompletionContext,
): Promise<void> {
  await notifyWorkOrderCompleted(tx, context);
}
