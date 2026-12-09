-- AlterTable
ALTER TABLE "Client"
ADD COLUMN "erpClientId" TEXT,
ADD COLUMN "rfc" TEXT,
ADD COLUMN "contactName" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Client_erpClientId_key" ON "Client"("erpClientId");

-- CreateIndex
CREATE INDEX "Client_legalName_idx" ON "Client"("legalName");

-- CreateIndex
CREATE INDEX "Client_rfc_idx" ON "Client"("rfc");
