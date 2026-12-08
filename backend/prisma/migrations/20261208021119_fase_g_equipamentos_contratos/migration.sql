-- Fase G: equipamentos dos clientes (EQ-0001), vínculo de equipamentos com OS, orçamento e
-- contrato, contratos de manutenção (CT-0001) com preventivas geradas sem duplicar
-- (WorkOrder.contractId + contractPeriod únicos) e o interruptor "equipamentos" do PDF.

-- CreateTable
CREATE TABLE "Equipment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "code" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "model" TEXT,
    "serialNumber" TEXT,
    "location" TEXT,
    "installedOn" TEXT,
    "warrantyUntil" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPERATIONAL',
    "notes" TEXT,
    "archivedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Equipment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Equipment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WorkOrderEquipment" (
    "organizationId" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("workOrderId", "equipmentId"),
    CONSTRAINT "WorkOrderEquipment_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderEquipment_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "QuoteEquipment" (
    "organizationId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("quoteId", "equipmentId"),
    CONSTRAINT "QuoteEquipment_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuoteEquipment_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Contract" (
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
    "canceledAt" DATETIME,
    "cancelReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Contract_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Contract_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Contract_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ContractEquipment" (
    "organizationId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("contractId", "equipmentId"),
    CONSTRAINT "ContractEquipment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ContractEquipment_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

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
    "quoteSeq" INTEGER NOT NULL DEFAULT 0,
    "equipmentSeq" INTEGER NOT NULL DEFAULT 0,
    "contractSeq" INTEGER NOT NULL DEFAULT 0,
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
    "reportShowEquipment" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Organization" ("address", "brandColor", "createdAt", "document", "email", "id", "logoKey", "name", "phone", "plan", "quoteSeq", "reportShowCustomerDocument", "reportShowPayment", "reportShowPhotos", "reportShowPrices", "reportShowTechnicianNotes", "reportShowTechnicianSignature", "reportShowTimes", "reportTemplate", "slug", "status", "updatedAt", "warrantyTerms", "workOrderSeq") SELECT "address", "brandColor", "createdAt", "document", "email", "id", "logoKey", "name", "phone", "plan", "quoteSeq", "reportShowCustomerDocument", "reportShowPayment", "reportShowPhotos", "reportShowPrices", "reportShowTechnicianNotes", "reportShowTechnicianSignature", "reportShowTimes", "reportTemplate", "slug", "status", "updatedAt", "warrantyTerms", "workOrderSeq" FROM "Organization";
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
    "scheduledDate" TEXT,
    "scheduledStart" DATETIME,
    "scheduledEnd" DATETIME,
    "completedAt" DATETIME,
    "canceledAt" DATETIME,
    "totalCents" INTEGER NOT NULL DEFAULT 0,
    "workPerformed" TEXT,
    "technicianNotes" TEXT,
    "paymentMethod" TEXT,
    "paymentStatus" TEXT,
    "paidAt" DATETIME,
    "quoteStatus" TEXT NOT NULL DEFAULT 'DRAFT',
    "quoteApprovedAt" DATETIME,
    "quoteApprovedById" TEXT,
    "quoteId" TEXT,
    "contractId" TEXT,
    "contractPeriod" TEXT,
    "warrantyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "warrantyDays" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_quoteApprovedById_fkey" FOREIGN KEY ("quoteApprovedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_WorkOrder" ("address", "canceledAt", "completedAt", "createdAt", "customerId", "description", "id", "number", "organizationId", "paidAt", "paymentMethod", "paymentStatus", "priority", "quoteApprovedAt", "quoteApprovedById", "quoteId", "quoteStatus", "scheduledDate", "scheduledEnd", "scheduledStart", "serviceId", "status", "technicianId", "technicianNotes", "title", "totalCents", "updatedAt", "warrantyDays", "warrantyEnabled", "workPerformed") SELECT "address", "canceledAt", "completedAt", "createdAt", "customerId", "description", "id", "number", "organizationId", "paidAt", "paymentMethod", "paymentStatus", "priority", "quoteApprovedAt", "quoteApprovedById", "quoteId", "quoteStatus", "scheduledDate", "scheduledEnd", "scheduledStart", "serviceId", "status", "technicianId", "technicianNotes", "title", "totalCents", "updatedAt", "warrantyDays", "warrantyEnabled", "workPerformed" FROM "WorkOrder";
DROP TABLE "WorkOrder";
ALTER TABLE "new_WorkOrder" RENAME TO "WorkOrder";
CREATE UNIQUE INDEX "WorkOrder_quoteId_key" ON "WorkOrder"("quoteId");
CREATE INDEX "WorkOrder_organizationId_status_idx" ON "WorkOrder"("organizationId", "status");
CREATE INDEX "WorkOrder_organizationId_technicianId_scheduledStart_idx" ON "WorkOrder"("organizationId", "technicianId", "scheduledStart");
CREATE INDEX "WorkOrder_organizationId_scheduledStart_idx" ON "WorkOrder"("organizationId", "scheduledStart");
CREATE INDEX "WorkOrder_organizationId_scheduledDate_idx" ON "WorkOrder"("organizationId", "scheduledDate");
CREATE INDEX "WorkOrder_organizationId_paymentStatus_idx" ON "WorkOrder"("organizationId", "paymentStatus");
CREATE INDEX "WorkOrder_organizationId_completedAt_idx" ON "WorkOrder"("organizationId", "completedAt");
CREATE INDEX "WorkOrder_organizationId_createdAt_idx" ON "WorkOrder"("organizationId", "createdAt");
CREATE INDEX "WorkOrder_customerId_idx" ON "WorkOrder"("customerId");
CREATE UNIQUE INDEX "WorkOrder_organizationId_number_key" ON "WorkOrder"("organizationId", "number");
CREATE UNIQUE INDEX "WorkOrder_contractId_contractPeriod_key" ON "WorkOrder"("contractId", "contractPeriod");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Equipment_organizationId_customerId_idx" ON "Equipment"("organizationId", "customerId");

-- CreateIndex
CREATE INDEX "Equipment_organizationId_name_idx" ON "Equipment"("organizationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Equipment_organizationId_code_key" ON "Equipment"("organizationId", "code");

-- CreateIndex
CREATE INDEX "WorkOrderEquipment_equipmentId_idx" ON "WorkOrderEquipment"("equipmentId");

-- CreateIndex
CREATE INDEX "WorkOrderEquipment_organizationId_idx" ON "WorkOrderEquipment"("organizationId");

-- CreateIndex
CREATE INDEX "QuoteEquipment_equipmentId_idx" ON "QuoteEquipment"("equipmentId");

-- CreateIndex
CREATE INDEX "QuoteEquipment_organizationId_idx" ON "QuoteEquipment"("organizationId");

-- CreateIndex
CREATE INDEX "Contract_organizationId_endDate_idx" ON "Contract"("organizationId", "endDate");

-- CreateIndex
CREATE INDEX "Contract_customerId_idx" ON "Contract"("customerId");

-- CreateIndex
CREATE INDEX "Contract_serviceId_idx" ON "Contract"("serviceId");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_organizationId_number_key" ON "Contract"("organizationId", "number");

-- CreateIndex
CREATE INDEX "ContractEquipment_equipmentId_idx" ON "ContractEquipment"("equipmentId");

-- CreateIndex
CREATE INDEX "ContractEquipment_organizationId_idx" ON "ContractEquipment"("organizationId");
