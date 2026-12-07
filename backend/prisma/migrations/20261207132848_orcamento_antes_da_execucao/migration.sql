-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_WorkOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "serviceId" TEXT,
    "technicianId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "address" TEXT,
    "scheduledStart" DATETIME,
    "scheduledEnd" DATETIME,
    "completedAt" DATETIME,
    "canceledAt" DATETIME,
    "totalCents" INTEGER NOT NULL DEFAULT 0,
    "workPerformed" TEXT,
    "technicianNotes" TEXT,
    "paymentMethod" TEXT,
    "paymentStatus" TEXT,
    "quoteStatus" TEXT NOT NULL DEFAULT 'DRAFT',
    "quoteApprovedAt" DATETIME,
    "quoteApprovedById" TEXT,
    "warrantyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "warrantyDays" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_quoteApprovedById_fkey" FOREIGN KEY ("quoteApprovedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
-- Preenchimento dos dados antigos: as OS que já existem ficam com quoteStatus = 'NONE'
-- (fluxo antigo, sem orçamento: continuam agendando, iniciando e concluindo como antes).
-- O padrão 'DRAFT' da coluna vale só para as OS criadas depois desta migração.
INSERT INTO "new_WorkOrder" ("quoteStatus", "address", "canceledAt", "completedAt", "createdAt", "customerId", "description", "id", "number", "organizationId", "paymentMethod", "paymentStatus", "priority", "scheduledEnd", "scheduledStart", "serviceId", "status", "technicianId", "technicianNotes", "title", "totalCents", "updatedAt", "warrantyDays", "warrantyEnabled", "workPerformed") SELECT 'NONE', "address", "canceledAt", "completedAt", "createdAt", "customerId", "description", "id", "number", "organizationId", "paymentMethod", "paymentStatus", "priority", "scheduledEnd", "scheduledStart", "serviceId", "status", "technicianId", "technicianNotes", "title", "totalCents", "updatedAt", "warrantyDays", "warrantyEnabled", "workPerformed" FROM "WorkOrder";
DROP TABLE "WorkOrder";
ALTER TABLE "new_WorkOrder" RENAME TO "WorkOrder";
CREATE INDEX "WorkOrder_organizationId_status_idx" ON "WorkOrder"("organizationId", "status");
CREATE INDEX "WorkOrder_organizationId_technicianId_scheduledStart_idx" ON "WorkOrder"("organizationId", "technicianId", "scheduledStart");
CREATE INDEX "WorkOrder_organizationId_scheduledStart_idx" ON "WorkOrder"("organizationId", "scheduledStart");
CREATE INDEX "WorkOrder_organizationId_completedAt_idx" ON "WorkOrder"("organizationId", "completedAt");
CREATE INDEX "WorkOrder_organizationId_createdAt_idx" ON "WorkOrder"("organizationId", "createdAt");
CREATE INDEX "WorkOrder_customerId_idx" ON "WorkOrder"("customerId");
CREATE UNIQUE INDEX "WorkOrder_organizationId_number_key" ON "WorkOrder"("organizationId", "number");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
