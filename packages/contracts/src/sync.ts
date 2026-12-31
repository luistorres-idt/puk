import * as v from 'valibot';

import { SyncStatusSchema } from './orders.js';

export const SyncOperationTypeSchema = v.picklist([
  'SHEET_EQUIPMENT_ASSIGNMENT',
  'SHEET_TECHNICAL_REPORT',
]);

export const SyncOperationsQuerySchema = v.object({
  from: v.optional(v.string()),
  operationType: v.optional(SyncOperationTypeSchema),
  page: v.optional(v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1))),
  pageSize: v.optional(
    v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1), v.maxValue(100)),
  ),
  search: v.optional(v.string()),
  status: v.optional(SyncStatusSchema),
  to: v.optional(v.string()),
});

const recipientEmailSchema = v.optional(
  v.nullable(
    v.union([
      v.pipe(
        v.literal(''),
        v.transform(() => null),
      ),
      v.pipe(v.string(), v.trim(), v.email(), v.maxLength(254), v.toLowerCase()),
    ]),
  ),
);

const payoutLimitSchema = v.optional(
  v.nullable(
    v.pipe(
      v.number(),
      v.finite(),
      v.check((value) => value > 0, 'El límite debe ser mayor a 0.'),
      v.maxValue(99_999_999.99, 'El límite excede el máximo permitido.'),
      v.check(
        (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
        'El límite solo puede tener hasta 2 decimales.',
      ),
    ),
  ),
);

const enabledFromSchema = v.optional(
  v.nullable(
    v.union([
      v.pipe(
        v.literal(''),
        v.transform(() => null),
      ),
      v.pipe(v.string(), v.isoTimestamp()),
    ]),
  ),
);

export const UpdateTechnicalReportSyncScheduleSchema = v.object({
  adminRecipientEmail: recipientEmailSchema,
  consolidatedRecipientEmail: recipientEmailSchema,
  cutoffWeekday: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)),
  discrepancyRecipientEmail: recipientEmailSchema,
  invoiceReminderTime: v.optional(v.pipe(v.string(), v.regex(/^([01]\d|2[0-3]):[0-5]\d$/))),
  nonInvoicingPayoutEnabledFrom: enabledFromSchema,
  nonInvoicingPayoutLimit: payoutLimitSchema,
  syncTime: v.pipe(v.string(), v.regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
  syncWeekday: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)),
  timeZone: v.pipe(v.string(), v.nonEmpty()),
});

export type SyncOperationsQuery = v.InferOutput<typeof SyncOperationsQuerySchema>;
export type SyncOperationType = v.InferOutput<typeof SyncOperationTypeSchema>;
export type UpdateTechnicalReportSyncSchedule = v.InferOutput<
  typeof UpdateTechnicalReportSyncScheduleSchema
>;
