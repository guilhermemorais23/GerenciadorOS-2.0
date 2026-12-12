-- Fase H: migra o pagamento das OS existentes (Fase F) para cobranças (Receivable).
-- Regras (as mesmas do Financeiro da Fase F, para os totais baterem antes e depois):
-- - OS PAGA e não cancelada -> 1 cobrança PAGA, com o dia do pagamento (fuso de Brasília)
--   e a mesma forma de pagamento. OS paga antes de a data existir (paidAt nulo): o dia da
--   conclusão ou, sem ela, o da última alteração.
-- - OS não paga (PENDING ou sem situação), não cancelada, com orçamento aprovado (ou antiga,
--   sem orçamento) e total maior que zero -> 1 cobrança ABERTA. Concluída: vence no dia da
--   conclusão; ainda não concluída: vence na conclusão (dueDate nulo).
-- - Idempotente: OS que já tem cobrança fica como está.
-- - Cobranças migradas já vencidas não geram aviso no sino (overdueNotifiedAt preenchido):
--   não eram "novidade" para a gestão.
-- - Datas e horas no MESMO formato que o Prisma grava ("2026-12-08T14:38:44.063+00:00"): a
--   baixa confere o "updatedAt" lido, e com CURRENT_TIMESTAMP (outro formato) nunca bateria.
-- Testado em tests/receivables-migration.test.ts (executa este arquivo).

-- Datas da OS no banco: texto ISO ("2026-12-08T14:38:44.063+00:00"); o "-3 hours" leva ao
-- dia de Brasília. Por garantia, aceita também milissegundos (inteiro).
INSERT INTO "Receivable" (
    "id", "organizationId", "source", "workOrderId", "customerId", "description", "kind",
    "amountCents", "dueDate", "dueAfterCompletionDays", "installment", "installmentCount",
    "status", "paidAt", "paymentMethod", "createdAt", "updatedAt"
)
SELECT
    'c' || lower(hex(randomblob(12))),
    w."organizationId",
    'WORK_ORDER',
    w."id",
    w."customerId",
    'OS-' || printf('%05d', w."number"),
    'INSTALLMENT',
    w."totalCents",
    CASE
        WHEN typeof(COALESCE(w."paidAt", w."completedAt", w."updatedAt")) = 'integer'
            THEN date(COALESCE(w."paidAt", w."completedAt", w."updatedAt") / 1000, 'unixepoch', '-3 hours')
        ELSE date(COALESCE(w."paidAt", w."completedAt", w."updatedAt"), '-3 hours')
    END,
    NULL,
    1,
    1,
    'PAID',
    CASE
        WHEN typeof(COALESCE(w."paidAt", w."completedAt", w."updatedAt")) = 'integer'
            THEN date(COALESCE(w."paidAt", w."completedAt", w."updatedAt") / 1000, 'unixepoch', '-3 hours')
        ELSE date(COALESCE(w."paidAt", w."completedAt", w."updatedAt"), '-3 hours')
    END,
    w."paymentMethod",
    strftime('%Y-%m-%dT%H:%M:%f', 'now') || '+00:00',
    strftime('%Y-%m-%dT%H:%M:%f', 'now') || '+00:00'
FROM "WorkOrder" w
WHERE w."paymentStatus" = 'PAID'
  AND w."status" <> 'CANCELED'
  AND NOT EXISTS (SELECT 1 FROM "Receivable" r WHERE r."workOrderId" = w."id");

INSERT INTO "Receivable" (
    "id", "organizationId", "source", "workOrderId", "customerId", "description", "kind",
    "amountCents", "dueDate", "dueAfterCompletionDays", "installment", "installmentCount",
    "status", "createdAt", "updatedAt"
)
SELECT
    'c' || lower(hex(randomblob(12))),
    w."organizationId",
    'WORK_ORDER',
    w."id",
    w."customerId",
    'OS-' || printf('%05d', w."number"),
    'INSTALLMENT',
    w."totalCents",
    CASE
        WHEN w."status" <> 'COMPLETED' OR w."completedAt" IS NULL THEN NULL
        WHEN typeof(w."completedAt") = 'integer' THEN date(w."completedAt" / 1000, 'unixepoch', '-3 hours')
        ELSE date(w."completedAt", '-3 hours')
    END,
    0,
    1,
    1,
    'OPEN',
    strftime('%Y-%m-%dT%H:%M:%f', 'now') || '+00:00',
    strftime('%Y-%m-%dT%H:%M:%f', 'now') || '+00:00'
FROM "WorkOrder" w
WHERE (w."paymentStatus" IS NULL OR w."paymentStatus" <> 'PAID')
  AND w."status" <> 'CANCELED'
  AND w."quoteStatus" IN ('APPROVED', 'NONE')
  AND w."totalCents" > 0
  AND NOT EXISTS (SELECT 1 FROM "Receivable" r WHERE r."workOrderId" = w."id");

-- As migradas que já estão vencidas não viram aviso no sino.
UPDATE "Receivable" SET "overdueNotifiedAt" = strftime('%Y-%m-%dT%H:%M:%f', 'now') || '+00:00'
WHERE "overdueNotifiedAt" IS NULL
  AND "status" = 'OPEN'
  AND "dueDate" IS NOT NULL
  AND "dueDate" < date('now', '-3 hours');

-- A situação da OS passa a ser derivada das cobranças: as abertas ficam "PENDING".
UPDATE "WorkOrder" SET "paymentStatus" = 'PENDING'
WHERE "paymentStatus" IS NULL
  AND EXISTS (
    SELECT 1 FROM "Receivable" r WHERE r."workOrderId" = "WorkOrder"."id" AND r."status" = 'OPEN'
  );
