-- Fase E (parte A): quantidade fracionada em milésimos, preço pendente do técnico e
-- motivo nos eventos da OS. As quantidades existentes (inteiras) viram milésimos (x1000).
-- AlterTable
ALTER TABLE "WorkOrderEvent" ADD COLUMN "note" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_WorkOrderItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "serviceId" TEXT,
    "kind" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantityMilli" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "pricePending" BOOLEAN NOT NULL DEFAULT false,
    "totalCents" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkOrderItem_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_WorkOrderItem" ("createdAt", "description", "id", "kind", "organizationId", "position", "serviceId", "quantityMilli", "totalCents", "unitPriceCents", "updatedAt", "workOrderId") SELECT "createdAt", "description", "id", "kind", "organizationId", "position", "serviceId", "quantity" * 1000, "totalCents", "unitPriceCents", "updatedAt", "workOrderId" FROM "WorkOrderItem";
DROP TABLE "WorkOrderItem";
ALTER TABLE "new_WorkOrderItem" RENAME TO "WorkOrderItem";
CREATE INDEX "WorkOrderItem_workOrderId_position_idx" ON "WorkOrderItem"("workOrderId", "position");
CREATE INDEX "WorkOrderItem_organizationId_idx" ON "WorkOrderItem"("organizationId");
CREATE INDEX "WorkOrderItem_serviceId_idx" ON "WorkOrderItem"("serviceId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
