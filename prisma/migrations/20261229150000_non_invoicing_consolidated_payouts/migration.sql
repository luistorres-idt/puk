-- CreateEnum
CREATE TYPE "NonInvoicingPayoutTriggerType" AS ENUM ('THRESHOLD_LIMIT', 'CUTOFF_SCHEDULE', 'MANUAL');

-- CreateEnum
CREATE TYPE "NonInvoicingPayoutEmailStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- AlterTable
ALTER TABLE "Technician" ADD COLUMN "issuesInvoice" BOOLEAN NOT NULL DEFAULT false;

-- BackfillTechnicianIssuesInvoice
UPDATE "Technician"
SET "issuesInvoice" = true
WHERE LOWER(TRIM(COALESCE("invoice", ''))) IN ('si', 'sí')
   OR LOWER(TRIM(COALESCE("invoice", ''))) ~ '^s[ií]([\s,.:;-]|$)';

-- CreateIndex
CREATE INDEX "Technician_issuesInvoice_idx" ON "Technician"("issuesInvoice");

-- AlterTable
ALTER TABLE "TechnicalReportSyncSchedule"
ADD COLUMN "nonInvoicingPayoutLimit" DECIMAL(10,2) DEFAULT 5000.00,
ADD COLUMN "nonInvoicingPayoutEnabledFrom" TIMESTAMPTZ(3);

-- BackfillEnabledFrom
UPDATE "TechnicalReportSyncSchedule"
SET "nonInvoicingPayoutEnabledFrom" = NOW()
WHERE "nonInvoicingPayoutEnabledFrom" IS NULL;

-- CreateTable
CREATE TABLE "NonInvoicingPayoutBatch" (
    "id" UUID NOT NULL,
    "batchCode" TEXT NOT NULL,
    "triggerType" "NonInvoicingPayoutTriggerType" NOT NULL,
    "cutoffKey" TEXT,
    "cutoffWindowEnd" TIMESTAMPTZ(3),
    "thresholdLimitSnapshot" DECIMAL(10,2),
    "totalAmount" DECIMAL(10,2) NOT NULL,
    "ordersCount" INTEGER NOT NULL,
    "techniciansCount" INTEGER NOT NULL,
    "emailStatus" "NonInvoicingPayoutEmailStatus" NOT NULL DEFAULT 'PENDING',
    "recipientEmail" TEXT NOT NULL,
    "sentAt" TIMESTAMPTZ(3),
    "lastMessageId" TEXT,
    "lastErrorMessage" TEXT,
    "triggeredById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "NonInvoicingPayoutBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NonInvoicingPayoutBatchItem" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "orderFolioSnapshot" TEXT NOT NULL,
    "technicianId" UUID NOT NULL,
    "technicianNameSnapshot" TEXT NOT NULL,
    "technicianInvoiceSnapshot" TEXT,
    "clientNameSnapshot" TEXT NOT NULL,
    "serviceTypeSnapshot" "OrderServiceType" NOT NULL,
    "orderCompletedAtSnapshot" TIMESTAMPTZ(3),
    "orderPricingVersionSnapshot" INTEGER NOT NULL,
    "amountSnapshot" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NonInvoicingPayoutBatchItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NonInvoicingPayoutBatch_batchCode_key" ON "NonInvoicingPayoutBatch"("batchCode");

-- CreateIndex
CREATE UNIQUE INDEX "NonInvoicingPayoutBatch_cutoffKey_key" ON "NonInvoicingPayoutBatch"("cutoffKey");

-- CreateIndex
CREATE INDEX "NonInvoicingPayoutBatch_emailStatus_createdAt_idx" ON "NonInvoicingPayoutBatch"("emailStatus", "createdAt");

-- CreateIndex
CREATE INDEX "NonInvoicingPayoutBatch_triggerType_createdAt_idx" ON "NonInvoicingPayoutBatch"("triggerType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "NonInvoicingPayoutBatchItem_orderId_key" ON "NonInvoicingPayoutBatchItem"("orderId");

-- CreateIndex
CREATE INDEX "NonInvoicingPayoutBatchItem_batchId_idx" ON "NonInvoicingPayoutBatchItem"("batchId");

-- CreateIndex
CREATE INDEX "NonInvoicingPayoutBatchItem_technicianId_idx" ON "NonInvoicingPayoutBatchItem"("technicianId");

-- AddForeignKey
ALTER TABLE "NonInvoicingPayoutBatch" ADD CONSTRAINT "NonInvoicingPayoutBatch_triggeredById_fkey" FOREIGN KEY ("triggeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NonInvoicingPayoutBatchItem" ADD CONSTRAINT "NonInvoicingPayoutBatchItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "NonInvoicingPayoutBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NonInvoicingPayoutBatchItem" ADD CONSTRAINT "NonInvoicingPayoutBatchItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NonInvoicingPayoutBatchItem" ADD CONSTRAINT "NonInvoicingPayoutBatchItem_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
