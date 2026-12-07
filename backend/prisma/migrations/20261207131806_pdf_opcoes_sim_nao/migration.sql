-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Organization" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT 'TEAM',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "workOrderSeq" INTEGER NOT NULL DEFAULT 0,
    "document" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "reportTemplate" TEXT NOT NULL DEFAULT 'CLASSIC',
    "brandColor" TEXT NOT NULL DEFAULT '#1264ed',
    "logoKey" TEXT,
    "warrantyTerms" TEXT,
    "reportShowPrices" BOOLEAN NOT NULL DEFAULT true,
    "reportShowPayment" BOOLEAN NOT NULL DEFAULT true,
    "reportShowTechnicianSignature" BOOLEAN NOT NULL DEFAULT true,
    "reportShowPhotos" BOOLEAN NOT NULL DEFAULT true,
    "reportShowTechnicianNotes" BOOLEAN NOT NULL DEFAULT true,
    "reportShowCustomerDocument" BOOLEAN NOT NULL DEFAULT true,
    "reportShowTimes" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Organization" ("address", "brandColor", "createdAt", "document", "email", "id", "logoKey", "name", "phone", "plan", "reportTemplate", "slug", "status", "updatedAt", "warrantyTerms", "workOrderSeq") SELECT "address", "brandColor", "createdAt", "document", "email", "id", "logoKey", "name", "phone", "plan", "reportTemplate", "slug", "status", "updatedAt", "warrantyTerms", "workOrderSeq" FROM "Organization";
DROP TABLE "Organization";
ALTER TABLE "new_Organization" RENAME TO "Organization";
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");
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
    "warrantyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "warrantyDays" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_WorkOrder" ("address", "canceledAt", "completedAt", "createdAt", "customerId", "description", "id", "number", "organizationId", "paymentMethod", "paymentStatus", "priority", "scheduledEnd", "scheduledStart", "serviceId", "status", "technicianId", "technicianNotes", "title", "totalCents", "updatedAt", "warrantyDays", "workPerformed") SELECT "address", "canceledAt", "completedAt", "createdAt", "customerId", "description", "id", "number", "organizationId", "paymentMethod", "paymentStatus", "priority", "scheduledEnd", "scheduledStart", "serviceId", "status", "technicianId", "technicianNotes", "title", "totalCents", "updatedAt", "warrantyDays", "workPerformed" FROM "WorkOrder";
DROP TABLE "WorkOrder";
ALTER TABLE "new_WorkOrder" RENAME TO "WorkOrder";
CREATE INDEX "WorkOrder_organizationId_status_idx" ON "WorkOrder"("organizationId", "status");
CREATE INDEX "WorkOrder_organizationId_technicianId_scheduledStart_idx" ON "WorkOrder"("organizationId", "technicianId", "scheduledStart");
CREATE INDEX "WorkOrder_organizationId_scheduledStart_idx" ON "WorkOrder"("organizationId", "scheduledStart");
CREATE INDEX "WorkOrder_organizationId_completedAt_idx" ON "WorkOrder"("organizationId", "completedAt");
CREATE INDEX "WorkOrder_organizationId_createdAt_idx" ON "WorkOrder"("organizationId", "createdAt");
CREATE INDEX "WorkOrder_customerId_idx" ON "WorkOrder"("customerId");
CREATE UNIQUE INDEX "WorkOrder_organizationId_number_key" ON "WorkOrder"("organizationId", "number");

-- Preenchimento dos dados antigos: OS com prazo de garantia (mais de 0 dias) ficam com a
-- garantia LIGADA; prazo 0 vira "sem garantia" (dias nulo), como a regra nova exige
-- (ligada = 1 a 3650 dias; desligada = sem dias).
UPDATE "WorkOrder" SET "warrantyEnabled" = 1 WHERE "warrantyDays" > 0;
UPDATE "WorkOrder" SET "warrantyDays" = NULL WHERE "warrantyDays" IS NOT NULL AND "warrantyDays" <= 0;

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
