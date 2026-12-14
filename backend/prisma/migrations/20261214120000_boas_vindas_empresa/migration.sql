-- Boas-vindas: marca quando a empresa concluiu o primeiro acesso. Empresas existentes ficam nulas
-- (veem as boas-vindas uma vez).

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "setupCompletedAt" DATETIME;
