// Migração das OS da Fase F para cobranças (Fase H): executa o arquivo SQL da migração de
// verdade sobre OS "antigas" (gravadas direto, sem cobrança) e confere que nada se perde:
// o total recebido e o total a receber batem antes e depois, a data e a forma do pagamento
// são as mesmas e rodar de novo não duplica.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/database.js";
import { localDayKey } from "../src/shared/day.js";
import { FinanceService } from "../src/modules/finance/finance.service.js";
import { ROLE_PERMISSIONS } from "../src/shared/permissions.js";
import { createTestOrganization, createTestUser, testPrisma } from "./helpers.js";

let prisma: PrismaClient;
beforeAll(() => {
  prisma = testPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const migrationFile = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../prisma/migrations/20261208150100_fase_h_migra_cobrancas/migration.sql",
);

/** Executa o SQL da migração, comando por comando (sem os comentários). */
async function runMigration() {
  const sql = readFileSync(migrationFile, "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  for (const statement of sql.split(";").map((s) => s.trim())) {
    if (statement) await prisma.$executeRawUnsafe(statement);
  }
}

describe("migração das OS existentes para cobranças", () => {
  it("pagas viram 1 cobrança paga, pendentes 1 aberta; totais batem; idempotente", async () => {
    const org = await createTestOrganization(prisma, "Empresa Antiga");
    const customer = await prisma.customer.create({
      data: { organizationId: org.id, type: "PERSON", name: "Cliente Antigo" },
    });
    let number = 0;
    const legacy = (data: Record<string, unknown>) =>
      prisma.workOrder.create({
        data: {
          organizationId: org.id,
          number: ++number,
          customerId: customer.id,
          title: "OS antiga",
          priority: "MEDIUM",
          status: "OPEN",
          quoteStatus: "NONE",
          totalCents: 10000,
          ...data,
        },
      });
    const paidAt = new Date("2026-11-20T02:30:00.000Z"); // 19/11 em Brasília
    const paid = await legacy({
      status: "COMPLETED",
      completedAt: paidAt,
      paymentStatus: "PAID",
      paymentMethod: "PIX",
      paidAt,
      totalCents: 45000,
    });
    const pendingDone = await legacy({
      status: "COMPLETED",
      completedAt: new Date("2026-11-30T15:00:00.000Z"),
      paymentStatus: "PENDING",
      totalCents: 30000,
    });
    const noStatus = await legacy({ paymentStatus: null, totalCents: 12345 });
    await legacy({ status: "CANCELED", paymentStatus: "PENDING" }); // cancelada: fica fora
    await legacy({ paymentStatus: null, totalCents: 0 }); // sem valor: fica fora
    await legacy({ quoteStatus: "DRAFT", paymentStatus: null }); // rascunho: na aprovação

    // Totais da Fase F (as mesmas regras de antes) para comparar.
    const orgId = org.id;
    const before = {
      received: await prisma.workOrder.aggregate({
        where: { organizationId: orgId, status: { not: "CANCELED" }, paymentStatus: "PAID" },
        _sum: { totalCents: true },
      }),
      receivable: await prisma.workOrder.aggregate({
        where: {
          organizationId: orgId,
          status: { not: "CANCELED" },
          quoteStatus: { in: ["APPROVED", "NONE"] },
          totalCents: { gt: 0 },
          OR: [{ paymentStatus: null }, { paymentStatus: { not: "PAID" } }],
        },
        _sum: { totalCents: true },
      }),
    };

    await runMigration();
    await runMigration(); // de novo: não duplica

    const rows = await prisma.receivable.findMany({ where: { organizationId: orgId } });
    expect(rows).toHaveLength(3);
    const receivedAfter = rows
      .filter((r) => r.status === "PAID")
      .reduce((s, r) => s + r.amountCents, 0);
    const openAfter = rows
      .filter((r) => r.status === "OPEN")
      .reduce((s, r) => s + r.amountCents, 0);
    expect(receivedAfter).toBe(before.received._sum.totalCents);
    expect(openAfter).toBe(before.receivable._sum.totalCents);
    expect(receivedAfter).toBe(45000);
    expect(openAfter).toBe(42345);

    expect(rows.find((r) => r.workOrderId === paid.id)).toMatchObject({
      status: "PAID",
      paidAt: "2026-11-19",
      paymentMethod: "PIX",
      amountCents: 45000,
      description: "OS-00001",
      installment: 1,
      installmentCount: 1,
    });
    // Concluída e não paga: vence no dia da conclusão; já vencida não vira aviso no sino.
    const late = rows.find((r) => r.workOrderId === pendingDone.id)!;
    expect(late).toMatchObject({ status: "OPEN", dueDate: "2026-11-30" });
    expect(late.overdueNotifiedAt === null).toBe(late.dueDate! >= localDayKey(new Date()));
    // Não concluída: vence na conclusão.
    expect(rows.find((r) => r.workOrderId === noStatus.id)).toMatchObject({
      status: "OPEN",
      dueDate: null,
      dueAfterCompletionDays: 0,
    });
    // A situação da OS sem situação passa a "PENDING" (derivada da cobrança aberta).
    const os = await prisma.workOrder.findUniqueOrThrow({ where: { id: noStatus.id } });
    expect(os.paymentStatus).toBe("PENDING");

    // Cobrança migrada funciona como as outras: baixa, desfazer e editar. (A baixa confere o
    // updatedAt lido; com a data gravada em outro formato, daria 409 para sempre.)
    const user = await createTestUser(prisma, orgId, { role: "OWNER" });
    const actor = {
      organizationId: orgId,
      userId: user.id,
      userName: "Dona Ana",
      role: "OWNER",
      permissions: ROLE_PERMISSIONS.OWNER,
    } as unknown as Parameters<FinanceService["settle"]>[0];
    const finance = new FinanceService(prisma);
    expect((await finance.update(actor, late.id, { notes: "Combinado" })).notes).toBe("Combinado");
    const open = rows.find((r) => r.workOrderId === noStatus.id)!;
    expect((await finance.settle(actor, open.id, { paymentMethod: "PIX" })).status).toBe("PAID");
    const oldPaid = rows.find((r) => r.workOrderId === paid.id)!;
    expect((await finance.unsettle(actor, oldPaid.id)).status).toBe("OPEN");
  });
});
