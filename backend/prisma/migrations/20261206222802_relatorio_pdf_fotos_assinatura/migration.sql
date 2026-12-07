-- Fase E (parte B): PDF da OS. Dados da empresa e modelo do relatório, campos do
-- relatório na OS (serviço realizado, pagamento, garantia), fotos, assinaturas e versões do PDF.
-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN "paymentMethod" TEXT;
ALTER TABLE "WorkOrder" ADD COLUMN "paymentStatus" TEXT;
ALTER TABLE "WorkOrder" ADD COLUMN "technicianNotes" TEXT;
ALTER TABLE "WorkOrder" ADD COLUMN "warrantyDays" INTEGER;
ALTER TABLE "WorkOrder" ADD COLUMN "workPerformed" TEXT;

-- CreateTable
CREATE TABLE "WorkOrderPhoto" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "caption" TEXT,
    "fileKey" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedById" TEXT,
    "uploadedByName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkOrderPhoto_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderPhoto_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WorkOrderSignature" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "signerName" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "signedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "collectedById" TEXT,
    "collectedByName" TEXT NOT NULL,
    CONSTRAINT "WorkOrderSignature_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderSignature_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WorkOrderReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "verifyCode" TEXT NOT NULL,
    "fileKey" TEXT,
    "sha256" TEXT,
    "sizeBytes" INTEGER,
    "pageCount" INTEGER,
    "errorMessage" TEXT,
    "supersededAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkOrderReport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderReport_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE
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
    "document" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "reportTemplate" TEXT NOT NULL DEFAULT 'CLASSIC',
    "brandColor" TEXT NOT NULL DEFAULT '#1264ed',
    "logoKey" TEXT,
    "warrantyTerms" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Organization" ("createdAt", "id", "name", "plan", "slug", "status", "updatedAt", "workOrderSeq") SELECT "createdAt", "id", "name", "plan", "slug", "status", "updatedAt", "workOrderSeq" FROM "Organization";
DROP TABLE "Organization";
ALTER TABLE "new_Organization" RENAME TO "Organization";
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderPhoto_fileKey_key" ON "WorkOrderPhoto"("fileKey");

-- CreateIndex
CREATE INDEX "WorkOrderPhoto_workOrderId_phase_createdAt_idx" ON "WorkOrderPhoto"("workOrderId", "phase", "createdAt");

-- CreateIndex
CREATE INDEX "WorkOrderPhoto_organizationId_idx" ON "WorkOrderPhoto"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderSignature_fileKey_key" ON "WorkOrderSignature"("fileKey");

-- CreateIndex
CREATE INDEX "WorkOrderSignature_organizationId_idx" ON "WorkOrderSignature"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderSignature_workOrderId_role_key" ON "WorkOrderSignature"("workOrderId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderReport_verifyCode_key" ON "WorkOrderReport"("verifyCode");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderReport_fileKey_key" ON "WorkOrderReport"("fileKey");

-- CreateIndex
CREATE INDEX "WorkOrderReport_organizationId_idx" ON "WorkOrderReport"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderReport_workOrderId_version_key" ON "WorkOrderReport"("workOrderId", "version");
