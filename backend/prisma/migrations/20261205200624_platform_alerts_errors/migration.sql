-- AlterTable
ALTER TABLE "Invitation" ADD COLUMN "expiredAlertSentAt" DATETIME;
ALTER TABLE "Invitation" ADD COLUMN "expiringAlertSentAt" DATETIME;

-- CreateTable
CREATE TABLE "SystemError" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fingerprint" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "errorName" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "organizationId" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME
);

-- CreateIndex
CREATE UNIQUE INDEX "SystemError_fingerprint_key" ON "SystemError"("fingerprint");

-- CreateIndex
CREATE INDEX "SystemError_resolvedAt_lastSeenAt_idx" ON "SystemError"("resolvedAt", "lastSeenAt");
