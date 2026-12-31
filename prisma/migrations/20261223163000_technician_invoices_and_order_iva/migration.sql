-- CreateEnum
CREATE TYPE "TechnicianInvoiceExtractionStatus" AS ENUM ('EXTRACTED', 'PARTIAL', 'UNREADABLE');

-- CreateEnum
CREATE TYPE "TechnicianInvoiceValidationStatus" AS ENUM ('PENDING_REVIEW', 'VALIDATED', 'MISMATCH');

-- CreateEnum
CREATE TYPE "TechnicianInvoiceEmailStatus" AS ENUM ('NOT_SENT', 'SENT', 'FAILED');

-- AlterTable
ALTER TABLE "Order"
  ADD COLUMN "pricingIvaRate" DECIMAL(5,4) DEFAULT 0.1600,
  ADD COLUMN "pricingIvaAmount" DECIMAL(10,2),
  ADD COLUMN "pricingTotalWithIva" DECIMAL(10,2);

-- Backfill existing finalized/priced orders
UPDATE "Order"
SET
  "pricingIvaRate" = 0.1600,
  "pricingIvaAmount" = ROUND("pricingTotal" * 0.16, 2),
  "pricingTotalWithIva" = ROUND("pricingTotal" + ROUND("pricingTotal" * 0.16, 2), 2)
WHERE "pricingTotal" IS NOT NULL;

-- CreateTable
CREATE TABLE "TechnicianInvoice" (
  "id" UUID NOT NULL,
  "orderId" UUID NOT NULL,
  "fileName" TEXT NOT NULL,
  "objectKey" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL DEFAULT 'application/pdf',
  "sizeBytes" INTEGER NOT NULL,
  "checksum" TEXT NOT NULL,
  "extractionStatus" "TechnicianInvoiceExtractionStatus" NOT NULL,
  "extractedSubtotal" DECIMAL(10,2),
  "extractedIva" DECIMAL(10,2),
  "extractedTotal" DECIMAL(10,2),
  "extractedFolio" TEXT,
  "invoiceFolio" TEXT,
  "confirmedSubtotal" DECIMAL(10,2),
  "confirmedIva" DECIMAL(10,2),
  "confirmedTotal" DECIMAL(10,2),
  "expectedPricingVersion" INTEGER,
  "expectedSubtotal" DECIMAL(10,2),
  "expectedIva" DECIMAL(10,2),
  "expectedTotal" DECIMAL(10,2),
  "validationStatus" "TechnicianInvoiceValidationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "validationNotes" TEXT,
  "validatedById" UUID,
  "validatedAt" TIMESTAMPTZ(3),
  "emailStatus" "TechnicianInvoiceEmailStatus" NOT NULL DEFAULT 'NOT_SENT',
  "sentToEmail" TEXT,
  "sentAt" TIMESTAMPTZ(3),
  "sentById" UUID,
  "lastMessageId" TEXT,
  "uploadedById" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "TechnicianInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TechnicianInvoice_orderId_key" ON "TechnicianInvoice"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "TechnicianInvoice_objectKey_key" ON "TechnicianInvoice"("objectKey");

-- CreateIndex
CREATE INDEX "TechnicianInvoice_validationStatus_emailStatus_idx" ON "TechnicianInvoice"("validationStatus", "emailStatus");

-- CreateIndex
CREATE INDEX "TechnicianInvoice_uploadedById_idx" ON "TechnicianInvoice"("uploadedById");

-- CreateIndex
CREATE INDEX "TechnicianInvoice_validatedById_idx" ON "TechnicianInvoice"("validatedById");

-- CreateIndex
CREATE INDEX "TechnicianInvoice_sentById_idx" ON "TechnicianInvoice"("sentById");

-- AddForeignKey
ALTER TABLE "TechnicianInvoice" ADD CONSTRAINT "TechnicianInvoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianInvoice" ADD CONSTRAINT "TechnicianInvoice_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianInvoice" ADD CONSTRAINT "TechnicianInvoice_validatedById_fkey" FOREIGN KEY ("validatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianInvoice" ADD CONSTRAINT "TechnicianInvoice_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
