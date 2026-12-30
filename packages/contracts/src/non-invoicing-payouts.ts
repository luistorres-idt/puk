import * as v from 'valibot';
import { OrderServiceTypeSchema, OrderStatusSchema } from './orders.js';

const uuid = v.pipe(v.string(), v.uuid());
const isoTimestamp = v.pipe(v.string(), v.isoTimestamp());

/**
 * Classifies a technician's free-text `invoice` column (`FACTURA` from Google Sheets).
 * Only values starting with "sí"/"si" (case/accent-insensitive) require an individual PDF invoice.
 * "no", "esquema", blank, null, and any other value enter the global consolidated payout account.
 */
export function doesTechnicianIssueInvoice(invoice?: string | null): boolean {
  if (!invoice) return false;
  const normalized = invoice
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (normalized.length === 0) return false;
  return normalized === 'si' || /^si([\s,.:;-]|$)/.test(normalized);
}

export const NonInvoicingPayoutTriggerTypeSchema = v.picklist([
  'THRESHOLD_LIMIT',
  'CUTOFF_SCHEDULE',
  'MANUAL',
]);

export const NonInvoicingPayoutEmailStatusSchema = v.picklist(['PENDING', 'SENT', 'FAILED']);

export const NonInvoicingPayoutPendingOrderSchema = v.object({
  orderId: uuid,
  folio: v.string(),
  status: OrderStatusSchema,
  serviceType: OrderServiceTypeSchema,
  clientName: v.string(),
  technicianId: uuid,
  technicianName: v.string(),
  technicianInvoice: v.nullable(v.string()),
  completedAt: v.nullable(isoTimestamp),
  amount: v.string(),
});

export const NonInvoicingPayoutTechnicianBreakdownSchema = v.object({
  technicianId: uuid,
  technicianName: v.string(),
  technicianInvoice: v.nullable(v.string()),
  ordersCount: v.number(),
  totalAmount: v.string(),
});

export const NonInvoicingPayoutBatchItemSchema = v.object({
  id: uuid,
  orderId: uuid,
  orderFolio: v.string(),
  technicianId: uuid,
  technicianName: v.string(),
  technicianInvoice: v.nullable(v.string()),
  clientName: v.string(),
  serviceType: OrderServiceTypeSchema,
  orderCompletedAt: v.nullable(isoTimestamp),
  amount: v.string(),
});

export const NonInvoicingPayoutBatchSummarySchema = v.object({
  id: uuid,
  batchCode: v.string(),
  triggerType: NonInvoicingPayoutTriggerTypeSchema,
  cutoffWindowEnd: v.nullable(isoTimestamp),
  thresholdLimitSnapshot: v.nullable(v.string()),
  totalAmount: v.string(),
  ordersCount: v.number(),
  techniciansCount: v.number(),
  emailStatus: NonInvoicingPayoutEmailStatusSchema,
  recipientEmail: v.string(),
  sentAt: v.nullable(isoTimestamp),
  lastMessageId: v.nullable(v.string()),
  lastErrorMessage: v.nullable(v.string()),
  triggeredById: v.nullable(uuid),
  triggeredByName: v.nullable(v.string()),
  createdAt: isoTimestamp,
});

export const NonInvoicingPayoutBatchDetailSchema = v.object({
  ...NonInvoicingPayoutBatchSummarySchema.entries,
  items: v.array(NonInvoicingPayoutBatchItemSchema),
});

export const NonInvoicingPayoutSummarySchema = v.object({
  pendingTotalAmount: v.string(),
  pendingOrdersCount: v.number(),
  pendingTechniciansCount: v.number(),
  thresholdLimit: v.nullable(v.string()),
  enabledFrom: v.nullable(isoTimestamp),
  thresholdReached: v.boolean(),
  adminRecipientEmail: v.nullable(v.string()),
  emailConfigured: v.boolean(),
  nextCutoffSyncAt: v.nullable(isoTimestamp),
  technicians: v.array(NonInvoicingPayoutTechnicianBreakdownSchema),
  pendingOrders: v.array(NonInvoicingPayoutPendingOrderSchema),
});

export const DispatchNonInvoicingPayoutResultSchema = v.object({
  status: v.picklist(['SENT', 'FAILED', 'NO_ORDERS', 'SKIPPED']),
  reason: v.optional(v.string()),
  batch: v.optional(NonInvoicingPayoutBatchSummarySchema),
});

export type NonInvoicingPayoutTriggerType = v.InferOutput<
  typeof NonInvoicingPayoutTriggerTypeSchema
>;
export type NonInvoicingPayoutEmailStatus = v.InferOutput<
  typeof NonInvoicingPayoutEmailStatusSchema
>;
export type NonInvoicingPayoutPendingOrder = v.InferOutput<
  typeof NonInvoicingPayoutPendingOrderSchema
>;
export type NonInvoicingPayoutTechnicianBreakdown = v.InferOutput<
  typeof NonInvoicingPayoutTechnicianBreakdownSchema
>;
export type NonInvoicingPayoutBatchItem = v.InferOutput<typeof NonInvoicingPayoutBatchItemSchema>;
export type NonInvoicingPayoutBatchSummary = v.InferOutput<
  typeof NonInvoicingPayoutBatchSummarySchema
>;
export type NonInvoicingPayoutBatchDetail = v.InferOutput<
  typeof NonInvoicingPayoutBatchDetailSchema
>;
export type NonInvoicingPayoutSummary = v.InferOutput<typeof NonInvoicingPayoutSummarySchema>;
export type DispatchNonInvoicingPayoutResult = v.InferOutput<
  typeof DispatchNonInvoicingPayoutResultSchema
>;
