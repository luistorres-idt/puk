-- CreateEnum
CREATE TYPE "TechnicianInvoicePaymentStatus" AS ENUM ('PENDING_PAYMENT', 'PAID');

-- AlterTable
ALTER TABLE "TechnicalReportSyncSchedule"
ADD COLUMN "discrepancyRecipientEmail" TEXT,
ADD COLUMN "invoiceReminderTime" TEXT NOT NULL DEFAULT '09:00';

-- AlterTable
ALTER TABLE "TechnicianInvoice"
ADD COLUMN "paymentStatus" "TechnicianInvoicePaymentStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
ADD COLUMN "paymentReceiptFileName" TEXT,
ADD COLUMN "paymentReceiptObjectKey" TEXT,
ADD COLUMN "paymentReceiptMimeType" TEXT,
ADD COLUMN "paymentReceiptSizeBytes" INTEGER,
ADD COLUMN "paymentReceiptChecksum" TEXT,
ADD COLUMN "paymentReceiptNotes" TEXT,
ADD COLUMN "paymentReceiptUploadedById" UUID,
ADD COLUMN "paymentReceiptUploadedAt" TIMESTAMPTZ(3),
ADD COLUMN "reminderCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lastReminderSentAt" TIMESTAMPTZ(3),
ADD COLUMN "lastReminderDateKey" TEXT,
ADD COLUMN "lastReminderAttemptAt" TIMESTAMPTZ(3),
ADD COLUMN "discrepancyAlertSentAt" TIMESTAMPTZ(3),
ADD COLUMN "discrepancyAlertRecipient" TEXT;

-- BackfillHistoricalSentAsPaid
UPDATE "TechnicianInvoice"
SET "paymentStatus" = 'PAID'
WHERE "emailStatus" = 'SENT';

-- CreateIndex
CREATE UNIQUE INDEX "TechnicianInvoice_paymentReceiptObjectKey_key" ON "TechnicianInvoice"("paymentReceiptObjectKey");

-- CreateIndex
CREATE INDEX "TechnicianInvoice_emailStatus_paymentStatus_idx" ON "TechnicianInvoice"("emailStatus", "paymentStatus");

-- CreateIndex
CREATE INDEX "TechnicianInvoice_paymentReceiptUploadedById_idx" ON "TechnicianInvoice"("paymentReceiptUploadedById");

-- AddForeignKey
ALTER TABLE "TechnicianInvoice" ADD CONSTRAINT "TechnicianInvoice_paymentReceiptUploadedById_fkey" FOREIGN KEY ("paymentReceiptUploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
