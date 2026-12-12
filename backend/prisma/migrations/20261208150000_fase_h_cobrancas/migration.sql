-- Fase H: cobranças com parcelas (Receivable), condição de pagamento da OS (paymentTerms),
-- mensalidade do contrato (dia do vencimento, gerar mensalidade) e aviso de cobrança vencida.

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN "paymentTerms" TEXT;

-- CreateTable
CREATE TABLE "Receivable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "workOrderId" TEXT,
    "contractId" TEXT,
    "competence" TEXT,
    "customerId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'INSTALLMENT',
    "amountCents" INTEGER NOT NULL,
    "dueDate" TEXT,
    "dueAfterCompletionDays" INTEGER,
    "installment" INTEGER NOT NULL DEFAULT 1,
    "installmentCount" INTEGER NOT NULL DEFAULT 1,
    "cardInstallments" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "paidAt" TEXT,
    "paymentMethod" TEXT,
    "paidById" TEXT,
    "paidByName" TEXT,
    "notes" TEXT,
    "canceledAt" DATETIME,
    "overdueNotifiedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Receivable_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Receivable_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Receivable_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Receivable_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Receivable_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Contract" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "monthlyCents" INTEGER NOT NULL DEFAULT 0,
    "frequency" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "notes" TEXT,
    "billingDay" INTEGER NOT NULL DEFAULT 10,
    "generateMonthly" BOOLEAN NOT NULL DEFAULT true,
    "billingFrom" TEXT,
    "canceledAt" DATETIME,
    "cancelReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Contract_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Contract_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Contract_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Contract" ("cancelReason", "canceledAt", "createdAt", "customerId", "endDate", "frequency", "id", "monthlyCents", "notes", "number", "organizationId", "serviceId", "startDate", "title", "updatedAt") SELECT "cancelReason", "canceledAt", "createdAt", "customerId", "endDate", "frequency", "id", "monthlyCents", "notes", "number", "organizationId", "serviceId", "startDate", "title", "updatedAt" FROM "Contract";
DROP TABLE "Contract";
ALTER TABLE "new_Contract" RENAME TO "Contract";
CREATE INDEX "Contract_organizationId_endDate_idx" ON "Contract"("organizationId", "endDate");
CREATE INDEX "Contract_customerId_idx" ON "Contract"("customerId");
CREATE INDEX "Contract_serviceId_idx" ON "Contract"("serviceId");
CREATE UNIQUE INDEX "Contract_organizationId_number_key" ON "Contract"("organizationId", "number");
CREATE TABLE "new_Notification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "workOrderId" TEXT,
    "ticketId" TEXT,
    "receivableId" TEXT,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Notification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Notification_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Notification_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Notification_receivableId_fkey" FOREIGN KEY ("receivableId") REFERENCES "Receivable" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Notification" ("createdAt", "id", "level", "message", "organizationId", "readAt", "ticketId", "title", "type", "userId", "workOrderId") SELECT "createdAt", "id", "level", "message", "organizationId", "readAt", "ticketId", "title", "type", "userId", "workOrderId" FROM "Notification";
DROP TABLE "Notification";
ALTER TABLE "new_Notification" RENAME TO "Notification";
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");
CREATE INDEX "Notification_organizationId_idx" ON "Notification"("organizationId");
CREATE INDEX "Notification_workOrderId_idx" ON "Notification"("workOrderId");
CREATE INDEX "Notification_ticketId_idx" ON "Notification"("ticketId");
CREATE INDEX "Notification_receivableId_idx" ON "Notification"("receivableId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Receivable_organizationId_status_dueDate_idx" ON "Receivable"("organizationId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "Receivable_organizationId_paidAt_idx" ON "Receivable"("organizationId", "paidAt");

-- CreateIndex
CREATE INDEX "Receivable_organizationId_customerId_idx" ON "Receivable"("organizationId", "customerId");

-- CreateIndex
CREATE INDEX "Receivable_workOrderId_idx" ON "Receivable"("workOrderId");

-- CreateIndex
CREATE INDEX "Receivable_status_overdueNotifiedAt_dueDate_idx" ON "Receivable"("status", "overdueNotifiedAt", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "Receivable_contractId_competence_key" ON "Receivable"("contractId", "competence");

-- Contratos de antes da Fase H ficam com a mensalidade automática DESLIGADA: nenhuma cobrança
-- aparece de surpresa. A gestão liga em cada contrato quando quiser, e aí começa no mês em
-- que ligou (ver contracts.service.ts). O billingFrom é só uma garantia contra meses passados.
UPDATE "Contract" SET "generateMonthly" = false;
UPDATE "Contract" SET "billingFrom" = strftime('%Y-%m', 'now', '-3 hours') WHERE "billingFrom" IS NULL;
