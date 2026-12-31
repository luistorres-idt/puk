import * as v from 'valibot';
import { OrderServiceTypeSchema, OrderStatusSchema } from './orders.js';

const uuid = v.pipe(v.string(), v.uuid());

const nonNegativeMoney = v.pipe(
  v.number(),
  v.finite(),
  v.minValue(0, 'El monto no puede ser negativo.'),
  v.maxValue(99_999_999.99, 'El monto excede el límite permitido.'),
  v.check(
    (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
    'El monto solo puede tener hasta 2 decimales.',
  ),
);

const optionalNullableString = (maxLength: number) =>
  v.optional(
    v.nullable(
      v.pipe(
        v.string(),
        v.trim(),
        v.maxLength(maxLength),
        v.transform((value) => (value.length === 0 ? null : value)),
      ),
    ),
  );

export const TechnicianInvoiceExtractionStatusSchema = v.picklist([
  'EXTRACTED',
  'PARTIAL',
  'UNREADABLE',
]);

export const TechnicianInvoiceValidationStatusSchema = v.picklist([
  'PENDING_REVIEW',
  'VALIDATED',
  'MISMATCH',
]);

export const TechnicianInvoiceEmailStatusSchema = v.picklist(['NOT_SENT', 'SENT', 'FAILED']);

export const TechnicianInvoicePaymentStatusSchema = v.picklist(['PENDING_PAYMENT', 'PAID']);

export const TechnicianInvoiceBadgeStatusSchema = v.picklist([
  'MISSING',
  'PENDING_REVIEW',
  'MISMATCH',
  'STALE',
  'VALIDATED',
  'FAILED',
  'SENT',
  'AWAITING_PAYMENT',
  'PAID',
  'CONSOLIDATED_PENDING',
  'CONSOLIDATED_SENT',
  'CONSOLIDATED_FAILED',
]);

export const TechnicianPaymentModeSchema = v.picklist(['INVOICE', 'CONSOLIDATED']);

export const OrderConsolidatedPayoutContextSchema = v.object({
  amount: v.nullable(v.string()),
  technicianInvoice: v.nullable(v.string()),
  status: v.picklist([
    'NOT_ELIGIBLE',
    'EXCLUDED_BY_START_DATE',
    'PENDING',
    'BATCH_PENDING',
    'SENT',
    'FAILED',
  ]),
  batchId: v.nullable(uuid),
  batchCode: v.nullable(v.string()),
  triggerType: v.nullable(v.picklist(['THRESHOLD_LIMIT', 'CUTOFF_SCHEDULE', 'MANUAL'])),
  sentAt: v.nullable(v.string()),
  sentToEmail: v.nullable(v.string()),
  lastErrorMessage: v.nullable(v.string()),
});

export const TechnicianInvoiceSatStatusSchema = v.picklist([
  'VERIFIED_ACTIVE',
  'CANCELLED',
  'NOT_FOUND',
  'NO_QR_DATA',
  'UNAVAILABLE',
]);

export const TechnicianInvoiceSatWarningCodeSchema = v.picklist([
  'SAT_CANCELLED',
  'SAT_EFOS_ALERT',
  'SAT_NOT_FOUND',
  'SAT_UNAVAILABLE',
  'SAT_NO_QR_DATA',
  'SAT_RECIPIENT_RFC_MISMATCH',
  'SAT_DUPLICATE_UUID',
  'SAT_QR_TOTAL_MISMATCH',
]);

export const TechnicianInvoiceSatWarningSchema = v.object({
  code: TechnicianInvoiceSatWarningCodeSchema,
  severity: v.picklist(['error', 'warning', 'info']),
  message: v.string(),
});

export const ValidateTechnicianInvoiceSchema = v.strictObject({
  subtotal: nonNegativeMoney,
  iva: nonNegativeMoney,
  total: nonNegativeMoney,
  invoiceFolio: optionalNullableString(100),
  notes: optionalNullableString(1000),
});

export const TechnicianInvoiceExpectedPricingSchema = v.object({
  pricingVersion: v.number(),
  subtotal: v.string(),
  ivaRate: v.string(),
  ivaAmount: v.string(),
  totalWithIva: v.string(),
});

export const TechnicianInvoiceComparisonSchema = v.object({
  subtotalMatches: v.boolean(),
  ivaMatches: v.boolean(),
  totalMatches: v.boolean(),
  internalSumMatches: v.boolean(),
  subtotalDiff: v.string(),
  ivaDiff: v.string(),
  totalDiff: v.string(),
});

export const TechnicianInvoiceSummarySchema = v.object({
  id: uuid,
  orderId: uuid,
  fileName: v.string(),
  mimeType: v.string(),
  sizeBytes: v.number(),
  checksum: v.string(),
  extractionStatus: TechnicianInvoiceExtractionStatusSchema,
  extractedSubtotal: v.nullable(v.string()),
  extractedIva: v.nullable(v.string()),
  extractedTotal: v.nullable(v.string()),
  extractedFolio: v.nullable(v.string()),
  invoiceFolio: v.nullable(v.string()),
  confirmedSubtotal: v.nullable(v.string()),
  confirmedIva: v.nullable(v.string()),
  confirmedTotal: v.nullable(v.string()),
  expectedPricingVersion: v.nullable(v.number()),
  expectedSubtotal: v.nullable(v.string()),
  expectedIva: v.nullable(v.string()),
  expectedTotal: v.nullable(v.string()),
  validationStatus: TechnicianInvoiceValidationStatusSchema,
  validationNotes: v.nullable(v.string()),
  validatedById: v.nullable(uuid),
  validatedByName: v.nullable(v.string()),
  validatedAt: v.nullable(v.string()),
  emailStatus: TechnicianInvoiceEmailStatusSchema,
  sentToEmail: v.nullable(v.string()),
  sentAt: v.nullable(v.string()),
  sentById: v.nullable(uuid),
  sentByName: v.nullable(v.string()),
  lastMessageId: v.nullable(v.string()),
  paymentStatus: TechnicianInvoicePaymentStatusSchema,
  paymentReceiptFileName: v.nullable(v.string()),
  paymentReceiptMimeType: v.nullable(v.string()),
  paymentReceiptSizeBytes: v.nullable(v.number()),
  paymentReceiptNotes: v.nullable(v.string()),
  paymentReceiptUploadedById: v.nullable(uuid),
  paymentReceiptUploadedByName: v.nullable(v.string()),
  paymentReceiptUploadedAt: v.nullable(v.string()),
  reminderCount: v.number(),
  lastReminderSentAt: v.nullable(v.string()),
  discrepancyAlertSentAt: v.nullable(v.string()),
  discrepancyAlertRecipient: v.nullable(v.string()),
  satUuid: v.nullable(v.string()),
  satIssuerRfc: v.nullable(v.string()),
  satRecipientRfc: v.nullable(v.string()),
  satTotal: v.nullable(v.string()),
  satVerificationStatus: TechnicianInvoiceSatStatusSchema,
  satStatusCode: v.nullable(v.string()),
  satEstado: v.nullable(v.string()),
  satEsCancelable: v.nullable(v.string()),
  satEstatusCancelacion: v.nullable(v.string()),
  satValidacionEfos: v.nullable(v.string()),
  satCheckedAt: v.nullable(v.string()),
  duplicateOrderFolios: v.array(v.string()),
  satWarnings: v.array(TechnicianInvoiceSatWarningSchema),
  uploadedById: uuid,
  uploadedByName: v.nullable(v.string()),
  createdAt: v.string(),
  updatedAt: v.string(),
  comparison: v.nullable(TechnicianInvoiceComparisonSchema),
});

export const TechnicianInvoiceContextSchema = v.object({
  orderId: uuid,
  orderFolio: v.string(),
  orderStatus: OrderStatusSchema,
  eligible: v.boolean(),
  ineligibleReason: v.nullable(v.string()),
  expectedPricing: v.nullable(TechnicianInvoiceExpectedPricingSchema),
  isPricingStale: v.boolean(),
  canUpload: v.boolean(),
  canValidate: v.boolean(),
  canSend: v.boolean(),
  canUploadPaymentReceipt: v.boolean(),
  adminRecipientEmail: v.nullable(v.string()),
  discrepancyRecipientEmail: v.nullable(v.string()),
  invoiceReminderTime: v.optional(v.string()),
  emailConfigured: v.boolean(),
  paymentMode: v.optional(TechnicianPaymentModeSchema),
  consolidatedPayout: v.optional(v.nullable(OrderConsolidatedPayoutContextSchema)),
  invoice: v.nullable(TechnicianInvoiceSummarySchema),
});

export const SendTechnicianInvoiceEmailResultSchema = v.object({
  attemptId: uuid,
  status: v.picklist(['SENT', 'FAILED']),
  recipient: v.string(),
  messageId: v.optional(v.string()),
  failureCode: v.optional(v.picklist(['DELIVERY_UNCONFIRMED'])),
  discrepancyAlertStatus: v.optional(
    v.picklist(['NOT_NEEDED', 'SENT', 'FAILED', 'SKIPPED_NO_RECIPIENT']),
  ),
  discrepancyAlertRecipient: v.optional(v.nullable(v.string())),
});

export type TechnicianInvoiceExtractionStatus = v.InferOutput<
  typeof TechnicianInvoiceExtractionStatusSchema
>;
export type TechnicianInvoiceValidationStatus = v.InferOutput<
  typeof TechnicianInvoiceValidationStatusSchema
>;
export type TechnicianInvoiceEmailStatus = v.InferOutput<
  typeof TechnicianInvoiceEmailStatusSchema
>;
export type TechnicianInvoicePaymentStatus = v.InferOutput<
  typeof TechnicianInvoicePaymentStatusSchema
>;
export type TechnicianInvoiceBadgeStatus = v.InferOutput<
  typeof TechnicianInvoiceBadgeStatusSchema
>;
export type TechnicianPaymentMode = v.InferOutput<typeof TechnicianPaymentModeSchema>;
export type OrderConsolidatedPayoutContext = v.InferOutput<
  typeof OrderConsolidatedPayoutContextSchema
>;
export type TechnicianInvoiceSatStatus = v.InferOutput<typeof TechnicianInvoiceSatStatusSchema>;
export type TechnicianInvoiceSatWarningCode = v.InferOutput<
  typeof TechnicianInvoiceSatWarningCodeSchema
>;
export type TechnicianInvoiceSatWarning = v.InferOutput<typeof TechnicianInvoiceSatWarningSchema>;
export type ValidateTechnicianInvoice = v.InferInput<typeof ValidateTechnicianInvoiceSchema>;
export type TechnicianInvoiceExpectedPricing = v.InferOutput<
  typeof TechnicianInvoiceExpectedPricingSchema
>;
export type TechnicianInvoiceComparison = v.InferOutput<typeof TechnicianInvoiceComparisonSchema>;
export type TechnicianInvoiceSummary = v.InferOutput<typeof TechnicianInvoiceSummarySchema>;
export type TechnicianInvoiceContext = v.InferOutput<typeof TechnicianInvoiceContextSchema>;
export const TechnicianPortalInvoiceStatusSchema = v.picklist([
  'MISSING',
  'PENDING_REVIEW',
  'VALIDATED',
  'MISMATCH',
  'STALE',
  'AWAITING_PAYMENT',
  'PAID',
]);

export const TechnicianPortalInvoiceFileSchema = v.object({
  fileName: v.string(),
  invoiceFolio: v.nullable(v.string()),
  uploadedAt: v.string(),
  confirmedTotal: v.nullable(v.string()),
  hasDiscrepancy: v.boolean(),
  discrepancySummary: v.nullable(v.string()),
  paymentReceiptUploadedAt: v.nullable(v.string()),
});

export const TechnicianPortalInvoiceOrderSchema = v.object({
  orderId: uuid,
  folio: v.string(),
  serviceType: OrderServiceTypeSchema,
  orderStatus: v.picklist(['COMPLETED', 'FAILED_APPOINTMENT']),
  clientName: v.string(),
  scheduledAt: v.string(),
  completedAt: v.nullable(v.string()),
  expectedPricing: TechnicianInvoiceExpectedPricingSchema,
  status: TechnicianPortalInvoiceStatusSchema,
  canUpload: v.boolean(),
  isPricingStale: v.boolean(),
  invoice: v.nullable(TechnicianPortalInvoiceFileSchema),
});

export const TechnicianPortalInvoicesResponseSchema = v.object({
  technician: v.object({
    id: uuid,
    name: v.string(),
    externalKey: v.nullable(v.string()),
    issuesInvoice: v.boolean(),
  }),
  orders: v.array(TechnicianPortalInvoiceOrderSchema),
});

export type TechnicianPortalInvoiceStatus = v.InferOutput<
  typeof TechnicianPortalInvoiceStatusSchema
>;
export type TechnicianPortalInvoiceFile = v.InferOutput<typeof TechnicianPortalInvoiceFileSchema>;
export type TechnicianPortalInvoiceOrder = v.InferOutput<typeof TechnicianPortalInvoiceOrderSchema>;
export type TechnicianPortalInvoicesResponse = v.InferOutput<
  typeof TechnicianPortalInvoicesResponseSchema
>;
export type SendTechnicianInvoiceEmailResult = v.InferOutput<
  typeof SendTechnicianInvoiceEmailResultSchema
>;
