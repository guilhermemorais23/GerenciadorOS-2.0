-- Fase F: Orçamentos (cadastro próprio que gera a OS ao ser aprovado), data do atendimento
-- sem hora (scheduledDate "AAAA-MM-DD") e data do pagamento (paidAt) para o Financeiro.
-- As OS antigas mantêm scheduledStart/scheduledEnd (a tela mostra o dia delas).

-- CreateTable
CREATE TABLE "Quote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "address" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL,
    "totalCents" INTEGER NOT NULL DEFAULT 0,
    "approvedAt" DATETIME,
    "rejectedAt" DATETIME,
    "rejectionReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Quote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Quote_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "QuoteItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "serviceId" TEXT,
    "kind" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantityMilli" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QuoteItem_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuoteItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "QuoteEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QuoteEvent_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuoteEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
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
INSERT INTO "new_Organization" ("address", "brandColor", "createdAt", "document", "email", "id", "logoKey", "name", "phone", "plan", "reportShowCustomerDocument", "reportShowPayment", "reportShowPhotos", "reportShowPrices", "reportShowTechnicianNotes", "reportShowTechnicianSignature", "reportShowTimes", "reportTemplate", "slug", "status", "updatedAt", "warrantyTerms", "workOrderSeq") SELECT "address", "brandColor", "createdAt", "document", "email", "id", "logoKey", "name", "phone", "plan", "reportShowCustomerDocument", "reportShowPayment", "reportShowPhotos", "reportShowPrices", "reportShowTechnicianNotes", "reportShowTechnicianSignature", "reportShowTimes", "reportTemplate", "slug", "status", "updatedAt", "warrantyTerms", "workOrderSeq" FROM "Organization";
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
    "warrantyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "warrantyDays" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_quoteApprovedById_fkey" FOREIGN KEY ("quoteApprovedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_WorkOrder" ("address", "canceledAt", "completedAt", "createdAt", "customerId", "description", "id", "number", "organizationId", "paymentMethod", "paymentStatus", "priority", "quoteApprovedAt", "quoteApprovedById", "quoteStatus", "scheduledEnd", "scheduledStart", "serviceId", "status", "technicianId", "technicianNotes", "title", "totalCents", "updatedAt", "warrantyDays", "warrantyEnabled", "workPerformed") SELECT "address", "canceledAt", "completedAt", "createdAt", "customerId", "description", "id", "number", "organizationId", "paymentMethod", "paymentStatus", "priority", "quoteApprovedAt", "quoteApprovedById", "quoteStatus", "scheduledEnd", "scheduledStart", "serviceId", "status", "technicianId", "technicianNotes", "title", "totalCents", "updatedAt", "warrantyDays", "warrantyEnabled", "workPerformed" FROM "WorkOrder";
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
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Quote_organizationId_status_idx" ON "Quote"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Quote_organizationId_createdAt_idx" ON "Quote"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "Quote_customerId_idx" ON "Quote"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_organizationId_number_key" ON "Quote"("organizationId", "number");

-- CreateIndex
CREATE INDEX "QuoteItem_quoteId_position_idx" ON "QuoteItem"("quoteId", "position");

-- CreateIndex
CREATE INDEX "QuoteItem_organizationId_idx" ON "QuoteItem"("organizationId");

-- CreateIndex
CREATE INDEX "QuoteItem_serviceId_idx" ON "QuoteItem"("serviceId");

-- CreateIndex
CREATE INDEX "QuoteEvent_quoteId_createdAt_idx" ON "QuoteEvent"("quoteId", "createdAt");

-- CreateIndex
CREATE INDEX "QuoteEvent_organizationId_idx" ON "QuoteEvent"("organizationId");

-- Preenchimento: OS que já estavam marcadas como pagas ganham a data do pagamento (a da
-- conclusão; sem ela, a da última alteração) para aparecerem em "Recebidos" no Financeiro.
UPDATE "WorkOrder" SET "paidAt" = COALESCE("completedAt", "updatedAt") WHERE "paymentStatus" = 'PAID';
