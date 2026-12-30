-- CreateEnum
CREATE TYPE "TechnicianInvoiceSatStatus" AS ENUM (
  'VERIFIED_ACTIVE',
  'CANCELLED',
  'NOT_FOUND',
  'NO_QR_DATA',
  'UNAVAILABLE'
);

-- AlterTable
ALTER TABLE "TechnicianInvoice"
  ADD COLUMN "satUuid" TEXT,
  ADD COLUMN "satIssuerRfc" TEXT,
  ADD COLUMN "satRecipientRfc" TEXT,
  ADD COLUMN "satTotal" DECIMAL(10,2),
  ADD COLUMN "satVerificationStatus" "TechnicianInvoiceSatStatus" NOT NULL DEFAULT 'NO_QR_DATA',
  ADD COLUMN "satStatusCode" TEXT,
  ADD COLUMN "satEstado" TEXT,
  ADD COLUMN "satEsCancelable" TEXT,
  ADD COLUMN "satEstatusCancelacion" TEXT,
  ADD COLUMN "satValidacionEfos" TEXT,
  ADD COLUMN "satCheckedAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "TechnicianInvoice_satUuid_idx" ON "TechnicianInvoice"("satUuid");
