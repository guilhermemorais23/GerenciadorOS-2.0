-- Guarda o nome da empresa na emissão do PDF (a verificação pública do QR usa este nome).
-- AlterTable
ALTER TABLE "WorkOrderReport" ADD COLUMN "companyName" TEXT;

-- PDFs já emitidos: o melhor nome disponível é o atual da empresa.
UPDATE "WorkOrderReport"
SET "companyName" = (SELECT "name" FROM "Organization" WHERE "Organization"."id" = "WorkOrderReport"."organizationId");
