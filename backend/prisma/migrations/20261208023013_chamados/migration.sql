-- Fase G, Etapa 5: chamados dos clientes (CH-0001), histórico do chamado e o vínculo do
-- aviso do sino com o chamado (chamado urgente).

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "address" TEXT,
    "description" TEXT NOT NULL,
    "urgency" TEXT NOT NULL,
    "urgencyRank" INTEGER NOT NULL,
    "channel" TEXT NOT NULL,
    "equipmentId" TEXT,
    "status" TEXT NOT NULL,
    "cancelReason" TEXT,
    "quoteId" TEXT,
    "workOrderId" TEXT,
    "convertedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Ticket_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Ticket_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Ticket_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Ticket_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Ticket_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TicketEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "fromValue" TEXT,
    "toValue" TEXT,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TicketEvent_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TicketEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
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
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Notification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Notification_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Notification_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Notification" ("createdAt", "id", "level", "message", "organizationId", "readAt", "title", "type", "userId", "workOrderId") SELECT "createdAt", "id", "level", "message", "organizationId", "readAt", "title", "type", "userId", "workOrderId" FROM "Notification";
DROP TABLE "Notification";
ALTER TABLE "new_Notification" RENAME TO "Notification";
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");
CREATE INDEX "Notification_organizationId_idx" ON "Notification"("organizationId");
CREATE INDEX "Notification_workOrderId_idx" ON "Notification"("workOrderId");
CREATE INDEX "Notification_ticketId_idx" ON "Notification"("ticketId");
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
    "ticketSeq" INTEGER NOT NULL DEFAULT 0,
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
INSERT INTO "new_Organization" ("address", "brandColor", "contractSeq", "createdAt", "document", "email", "equipmentSeq", "id", "logoKey", "name", "phone", "plan", "quoteSeq", "reportShowCustomerDocument", "reportShowEquipment", "reportShowPayment", "reportShowPhotos", "reportShowPrices", "reportShowTechnicianNotes", "reportShowTechnicianSignature", "reportShowTimes", "reportTemplate", "slug", "status", "updatedAt", "warrantyTerms", "workOrderSeq") SELECT "address", "brandColor", "contractSeq", "createdAt", "document", "email", "equipmentSeq", "id", "logoKey", "name", "phone", "plan", "quoteSeq", "reportShowCustomerDocument", "reportShowEquipment", "reportShowPayment", "reportShowPhotos", "reportShowPrices", "reportShowTechnicianNotes", "reportShowTechnicianSignature", "reportShowTimes", "reportTemplate", "slug", "status", "updatedAt", "warrantyTerms", "workOrderSeq" FROM "Organization";
DROP TABLE "Organization";
ALTER TABLE "new_Organization" RENAME TO "Organization";
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_quoteId_key" ON "Ticket"("quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_workOrderId_key" ON "Ticket"("workOrderId");

-- CreateIndex
CREATE INDEX "Ticket_organizationId_status_urgencyRank_createdAt_idx" ON "Ticket"("organizationId", "status", "urgencyRank", "createdAt");

-- CreateIndex
CREATE INDEX "Ticket_customerId_idx" ON "Ticket"("customerId");

-- CreateIndex
CREATE INDEX "Ticket_equipmentId_idx" ON "Ticket"("equipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_organizationId_number_key" ON "Ticket"("organizationId", "number");

-- CreateIndex
CREATE INDEX "TicketEvent_ticketId_createdAt_idx" ON "TicketEvent"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "TicketEvent_organizationId_idx" ON "TicketEvent"("organizationId");
