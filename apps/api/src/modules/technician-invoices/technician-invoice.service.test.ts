import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { ReportMailPort } from '../../integrations/gmail/gmail.client.js';
import type { SatCfdiVerificationPort } from '../../integrations/sat/sat-cfdi.client.js';
import type { TechnicalReportSyncScheduleService } from '../orders/index.js';
import { TechnicianInvoiceService } from './technician-invoice.service.js';
import { MAX_TECHNICIAN_INVOICE_BYTES, type TechnicianInvoiceDrivePort } from './technician-invoice.storage.js';

const ORDER_ID = '00000000-0000-4000-8000-000000000001';
const INVOICE_ID = '00000000-0000-4000-8000-000000000010';
const ADMIN_ID = '00000000-0000-4000-8000-000000000099';
const VALID_PDF = new Uint8Array(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'));

function createOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    folio: 'OS-1001',
    status: 'COMPLETED',
    pricingVersion: 1,
    pricingTotal: new Prisma.Decimal('1000.00'),
    pricingIvaRate: new Prisma.Decimal('0.1600'),
    pricingIvaAmount: new Prisma.Decimal('160.00'),
    pricingTotalWithIva: new Prisma.Decimal('1160.00'),
    clientSheetId: 'C-1',
    clientNameSnapshot: 'Cliente Norte',
    technicianNameSnapshot: 'Juan Perez',
    technicianExternalKeySnapshot: 'TEC-0001',
    technician: { name: 'Juan Perez', externalKey: 'TEC-0001' },
    technicianInvoice: null,
    ...overrides,
  };
}

function createInvoiceRecord(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-23T18:00:00.000Z');
  return {
    id: INVOICE_ID,
    orderId: ORDER_ID,
    fileName: 'factura-os-1001.pdf',
    objectKey: 'drive-file-1',
    mimeType: 'application/pdf',
    sizeBytes: VALID_PDF.byteLength,
    checksum: 'abc123',
    extractionStatus: 'EXTRACTED',
    extractedSubtotal: new Prisma.Decimal('1000.00'),
    extractedIva: new Prisma.Decimal('160.00'),
    extractedTotal: new Prisma.Decimal('1160.00'),
    extractedFolio: 'FAC-1001',
    invoiceFolio: null,
    confirmedSubtotal: null,
    confirmedIva: null,
    confirmedTotal: null,
    expectedPricingVersion: null,
    expectedSubtotal: null,
    expectedIva: null,
    expectedTotal: null,
    validationStatus: 'PENDING_REVIEW',
    validationNotes: null,
    validatedById: null,
    validatedAt: null,
    emailStatus: 'NOT_SENT',
    sentToEmail: null,
    sentAt: null,
    sentById: null,
    lastMessageId: null,
    paymentStatus: 'PENDING_PAYMENT',
    paymentReceiptFileName: null,
    paymentReceiptObjectKey: null,
    paymentReceiptMimeType: null,
    paymentReceiptSizeBytes: null,
    paymentReceiptChecksum: null,
    paymentReceiptNotes: null,
    paymentReceiptUploadedById: null,
    paymentReceiptUploadedAt: null,
    reminderCount: 0,
    lastReminderSentAt: null,
    lastReminderDateKey: null,
    lastReminderAttemptAt: null,
    discrepancyAlertSentAt: null,
    discrepancyAlertRecipient: null,
    satUuid: null,
    satIssuerRfc: null,
    satRecipientRfc: null,
    satTotal: null,
    satVerificationStatus: 'NO_QR_DATA',
    satStatusCode: null,
    satEstado: null,
    satEsCancelable: null,
    satEstatusCancelacion: null,
    satValidacionEfos: null,
    satCheckedAt: null,
    uploadedById: ADMIN_ID,
    createdAt: now,
    updatedAt: now,
    uploadedBy: { name: 'Admin Principal' },
    validatedBy: null,
    sentBy: null,
    paymentReceiptUploadedBy: null,
    ...overrides,
  };
}

describe('TechnicianInvoiceService', () => {
  let state: {
    order: ReturnType<typeof createOrder> | null;
    adminRecipientEmail: string | null;
    discrepancyRecipientEmail: string | null;
    invoiceReminderTime: string;
  };
  let audits: Array<{ action: string; after?: Record<string, unknown> }>;
  let drive: TechnicianInvoiceDrivePort;
  let sender: ReportMailPort;
  let scheduleService: TechnicalReportSyncScheduleService;
  let duplicateRows: Array<{ order: { folio: string } }>;
  let satVerifier: SatCfdiVerificationPort;
  let prisma: PrismaClient;
  let service: TechnicianInvoiceService;

  beforeEach(() => {
    state = {
      order: createOrder(),
      adminRecipientEmail: 'pagos@example.com',
      discrepancyRecipientEmail: 'alertas@example.com',
      invoiceReminderTime: '09:00',
    };
    audits = [];
    duplicateRows = [];

    const tx = {
      $executeRaw: vi.fn(async () => 1),
      technicianInvoice: {
        upsert: vi.fn(async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
          const isReplace = state.order?.technicianInvoice !== null;
          const next = createInvoiceRecord({
            ...(state.order?.technicianInvoice as Record<string, unknown> | null),
            ...(isReplace ? update : create),
            id: INVOICE_ID,
          });
          if (state.order) state.order.technicianInvoice = next as never;
          return next;
        }),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const next = createInvoiceRecord({
            ...(state.order?.technicianInvoice as unknown as Record<string, unknown>),
            ...data,
            ...(data.validatedById ? { validatedBy: { name: 'Admin Validador' } } : {}),
            ...(data.sentById ? { sentBy: { name: 'Admin Validador' } } : {}),
            ...(data.paymentReceiptUploadedById
              ? { paymentReceiptUploadedBy: { name: 'Admin Pagos' } }
              : {}),
          });
          if (state.order) state.order.technicianInvoice = next as never;
          return next;
        }),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: {
              AND?: Array<{
                OR?: Array<{
                  lastReminderDateKey?: null | { not?: string };
                  lastReminderAttemptAt?: null | { lte?: Date };
                }>;
              }>;
            };
            data: Record<string, unknown>;
          }) => {
            const inv = state.order?.technicianInvoice as unknown as Record<string, unknown> | null;
            if (!inv || inv.paymentStatus === 'PAID') return { count: 0 };
            for (const clause of where.AND ?? []) {
              const matched = (clause.OR ?? []).some((opt) => {
                if ('lastReminderDateKey' in opt) {
                  if (opt.lastReminderDateKey === null) return inv.lastReminderDateKey === null;
                  return inv.lastReminderDateKey !== opt.lastReminderDateKey?.not;
                }
                if ('lastReminderAttemptAt' in opt) {
                  if (opt.lastReminderAttemptAt === null) return inv.lastReminderAttemptAt === null;
                  const lastAttempt = inv.lastReminderAttemptAt as Date | null;
                  return (
                    lastAttempt !== null &&
                    opt.lastReminderAttemptAt?.lte !== undefined &&
                    lastAttempt.getTime() <= opt.lastReminderAttemptAt.lte.getTime()
                  );
                }
                return false;
              });
              if (!matched) return { count: 0 };
            }
            state.order!.technicianInvoice = createInvoiceRecord({ ...inv, ...data }) as never;
            return { count: 1 };
          },
        ),
      },
      auditLog: {
        create: vi.fn(async ({ data }: { data: { action: string; after?: Record<string, unknown> } }) => {
          audits.push(data);
          return data;
        }),
      },
    };

    prisma = {
      order: {
        findUnique: vi.fn(async () => state.order),
      },
      technicianInvoice: {
        findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
          if (where && 'paymentStatus' in where) {
            const inv = state.order?.technicianInvoice as ReturnType<typeof createInvoiceRecord> | null;
            if (!inv || inv.emailStatus !== 'SENT' || inv.paymentStatus !== 'PENDING_PAYMENT') {
              return [];
            }
            return [{ ...inv, order: state.order }];
          }
          return duplicateRows;
        }),
      },
      auditLog: tx.auditLog,
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaClient;

    satVerifier = {
      verify: vi.fn(async () => ({
        status: 'VERIFIED_ACTIVE' as const,
        statusCode: 'S - Comprobante obtenido satisfactoriamente.',
        estado: 'Vigente',
        esCancelable: 'Cancelable sin aceptación',
        estatusCancelacion: null,
        validacionEfos: '200',
        checkedAt: new Date('2026-12-28T18:00:00.000Z'),
      })),
    };

    drive = {
      folders: {
        ensureSharedOrderFolder: vi.fn(async () => 'folder-1'),
      },
      client: {
        generateId: vi.fn(async () => `drive-file-${audits.length + 1}`),
        headFile: vi.fn(async () => null),
        uploadFile: vi.fn(async ({ id }: { id?: string }) => ({ id: id ?? 'drive-file-1' })),
        getFile: vi.fn(async () => VALID_PDF),
      },
    };

    sender = {
      send: vi.fn(async () => ({ messageId: 'gmail-msg-1' })),
    };

    scheduleService = {
      getConfig: vi.fn(async () => ({
        adminRecipientEmail: state.adminRecipientEmail,
        discrepancyRecipientEmail: state.discrepancyRecipientEmail,
        invoiceReminderTime: state.invoiceReminderTime,
        timeZone: 'America/Hermosillo',
      })),
    } as unknown as TechnicalReportSyncScheduleService;

    service = new TechnicianInvoiceService(prisma, scheduleService, {
      drive,
      sender,
      pdfExtractor: {
        extractText: async () => 'Folio: FAC-1001\nSubtotal: $1,000.00\nIVA 16%: $160.00\nTotal: $1,160.00',
      },
    });
  });

  it('evaluates eligibility for COMPLETED, FAILED_APPOINTMENT with cost, and excludes $0.00', async () => {
    expect((await service.getContext(ORDER_ID)).eligible).toBe(true);

    state.order = createOrder({
      status: 'FAILED_APPOINTMENT',
      pricingTotal: new Prisma.Decimal('250.00'),
      pricingIvaAmount: new Prisma.Decimal('40.00'),
      pricingTotalWithIva: new Prisma.Decimal('290.00'),
    });
    const paidFailed = await service.getContext(ORDER_ID);
    expect(paidFailed.eligible).toBe(true);
    expect(paidFailed.expectedPricing?.totalWithIva).toBe('290.00');

    state.order = createOrder({
      status: 'FAILED_APPOINTMENT',
      pricingTotal: new Prisma.Decimal('0.00'),
      pricingIvaAmount: new Prisma.Decimal('0.00'),
      pricingTotalWithIva: new Prisma.Decimal('0.00'),
    });
    const freeFailed = await service.getContext(ORDER_ID);
    expect(freeFailed.eligible).toBe(false);
    expect(freeFailed.canUpload).toBe(false);
  });

  it('rejects non-PDF files and oversized PDFs before touching Drive', async () => {
    await expect(
      service.upload(ORDER_ID, ADMIN_ID, 'bad.pdf', new Uint8Array(Buffer.from('not-a-pdf'))),
    ).rejects.toMatchObject({ status: 415, code: 'INVALID_PDF_FILE' });

    const oversized = new Uint8Array(MAX_TECHNICIAN_INVOICE_BYTES + 1);
    oversized.set(Buffer.from('%PDF-'));
    await expect(service.upload(ORDER_ID, ADMIN_ID, 'big.pdf', oversized)).rejects.toMatchObject({
      status: 413,
      code: 'INVOICE_FILE_TOO_LARGE',
    });

    expect(drive.client.uploadFile).not.toHaveBeenCalled();
  });

  it('uploads PDF, extracts candidates, and marks UNREADABLE without failing for scanned PDFs', async () => {
    const context = await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);
    expect(context.invoice?.extractionStatus).toBe('EXTRACTED');
    expect(context.invoice?.extractedTotal).toBe('1160.00');
    expect(context.invoice?.validationStatus).toBe('PENDING_REVIEW');
    expect(audits[0]?.action).toBe('TECHNICIAN_INVOICE_UPLOADED');

    const scannedService = new TechnicianInvoiceService(prisma, scheduleService, {
      drive,
      sender,
      pdfExtractor: { extractText: async () => '' },
    });
    const replaced = await scannedService.upload(ORDER_ID, ADMIN_ID, 'escaneada.pdf', VALID_PDF);
    expect(replaced.invoice?.extractionStatus).toBe('UNREADABLE');
    expect(audits[1]?.action).toBe('TECHNICIAN_INVOICE_REPLACED');
  });

  it('enforces exact 2-decimal validation and marks even a $0.01 difference as MISMATCH', async () => {
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);

    const mismatch = await service.validate(ORDER_ID, ADMIN_ID, {
      subtotal: 1000,
      iva: 160.01,
      total: 1160.01,
      invoiceFolio: 'FAC-1001',
    });
    expect(mismatch.invoice?.validationStatus).toBe('MISMATCH');
    expect(mismatch.canSend).toBe(true);
    expect(mismatch.invoice?.comparison?.ivaDiff).toBe('0.01');

    const matched = await service.validate(ORDER_ID, ADMIN_ID, {
      subtotal: 1000,
      iva: 160,
      total: 1160,
      invoiceFolio: 'FAC-1001',
    });
    expect(matched.invoice?.validationStatus).toBe('VALIDATED');
    expect(matched.canSend).toBe(true);
  });

  it('blocks sending while PENDING_REVIEW, allows MISMATCH sending with discrepancy alert email', async () => {
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);

    await expect(service.sendEmail(ORDER_ID, ADMIN_ID)).rejects.toMatchObject({
      status: 409,
      code: 'TECHNICIAN_INVOICE_NOT_VALIDATED',
    });

    await service.validate(ORDER_ID, ADMIN_ID, {
      subtotal: 1000,
      iva: 165,
      total: 1165,
      invoiceFolio: 'FAC-DIFF',
    });

    const sentWithMismatch = await service.sendEmail(ORDER_ID, ADMIN_ID);
    expect(sentWithMismatch).toMatchObject({
      status: 'SENT',
      recipient: 'pagos@example.com',
      discrepancyAlertStatus: 'SENT',
      discrepancyAlertRecipient: 'alertas@example.com',
    });
    expect(sender.send).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sender.send).mock.calls[0]?.[0].subject).toContain('[Con discrepancia]');
    expect(vi.mocked(sender.send).mock.calls[1]?.[0].recipient).toBe('alertas@example.com');
    expect(vi.mocked(sender.send).mock.calls[1]?.[0].subject).toContain('[Alerta de discrepancia]');
    expect(audits.some((a) => a.action === 'TECHNICIAN_INVOICE_DISCREPANCY_ALERT_SENT')).toBe(true);
  });

  it('handles missing discrepancy recipient and failed secondary alert without reverting main send', async () => {
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);
    await service.validate(ORDER_ID, ADMIN_ID, { subtotal: 999, iva: 160, total: 1159 });
    state.discrepancyRecipientEmail = null;

    const skipped = await service.sendEmail(ORDER_ID, ADMIN_ID);
    expect(skipped.status).toBe('SENT');
    expect(skipped.discrepancyAlertStatus).toBe('SKIPPED_NO_RECIPIENT');

    // Reset invoice for secondary-failure case
    state.order = createOrder();
    state.discrepancyRecipientEmail = 'alertas@example.com';
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);
    await service.validate(ORDER_ID, ADMIN_ID, { subtotal: 999, iva: 160, total: 1159 });
    vi.mocked(sender.send)
      .mockResolvedValueOnce({ messageId: 'main-ok' })
      .mockRejectedValueOnce(new Error('secondary down'));

    const failedAlert = await service.sendEmail(ORDER_ID, ADMIN_ID);
    expect(failedAlert.status).toBe('SENT');
    expect(failedAlert.discrepancyAlertStatus).toBe('FAILED');
    expect(audits.some((a) => a.action === 'TECHNICIAN_INVOICE_DISCREPANCY_ALERT_FAILED')).toBe(
      true,
    );
  });

  it('uploads payment receipt, validates file type, closes invoice as PAID, and stops reminders', async () => {
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);
    await service.validate(ORDER_ID, ADMIN_ID, { subtotal: 1000, iva: 160, total: 1160 });

    await expect(
      service.uploadPaymentReceipt(ORDER_ID, ADMIN_ID, 'spei.pdf', VALID_PDF),
    ).rejects.toMatchObject({ status: 409, code: 'TECHNICIAN_INVOICE_NOT_SENT' });

    await service.sendEmail(ORDER_ID, ADMIN_ID);
    const awaiting = await service.getContext(ORDER_ID);
    expect(awaiting.canUploadPaymentReceipt).toBe(true);
    expect(awaiting.invoice?.paymentStatus).toBe('PENDING_PAYMENT');

    await expect(
      service.uploadPaymentReceipt(
        ORDER_ID,
        ADMIN_ID,
        'malo.exe',
        new Uint8Array(Buffer.from('invalid-binary')),
      ),
    ).rejects.toMatchObject({ status: 415, code: 'INVALID_PAYMENT_RECEIPT_FILE' });

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const paid = await service.uploadPaymentReceipt(
      ORDER_ID,
      ADMIN_ID,
      'comprobante.png',
      pngBytes,
      'SPEI 12345',
    );
    expect(paid.canUploadPaymentReceipt).toBe(false);
    expect(paid.invoice?.paymentStatus).toBe('PAID');
    expect(paid.invoice?.paymentReceiptMimeType).toBe('image/png');
    expect(paid.invoice?.paymentReceiptNotes).toBe('SPEI 12345');
    expect(audits.some((a) => a.action === 'TECHNICIAN_INVOICE_PAYMENT_RECEIPT_UPLOADED')).toBe(
      true,
    );

    await expect(
      service.uploadPaymentReceipt(ORDER_ID, ADMIN_ID, 'otro.pdf', VALID_PDF),
    ).rejects.toMatchObject({ status: 409, code: 'PAYMENT_RECEIPT_ALREADY_UPLOADED' });

    const reminderAfterPaid = await service.processDailyPaymentReminders(
      new Date('2026-12-31T18:00:00.000Z'),
    );
    expect(reminderAfterPaid).toEqual({ processed: 0, sent: 0, failed: 0, skipped: 0 });
  });

  it('sends daily reminders starting the next calendar day at reminder time and deduplicates per day', async () => {
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);
    await service.validate(ORDER_ID, ADMIN_ID, { subtotal: 1000, iva: 160, total: 1160 });
    await service.sendEmail(ORDER_ID, ADMIN_ID);
    const inv = state.order!.technicianInvoice as unknown as Record<string, unknown>;
    // Initial send on 2026-12-28 10:00 America/Hermosillo (17:00 UTC)
    inv.sentAt = new Date('2026-12-28T17:00:00.000Z');
    vi.mocked(sender.send).mockClear();

    // Same calendar day -> skipped
    const sameDay = await service.processDailyPaymentReminders(
      new Date('2026-12-28T20:00:00.000Z'),
    );
    expect(sameDay.sent).toBe(0);
    expect(sender.send).not.toHaveBeenCalled();

    // Next day before 09:00 local (08:30 Hermosillo = 15:30 UTC) -> skipped
    const tooEarly = await service.processDailyPaymentReminders(
      new Date('2026-12-29T15:30:00.000Z'),
    );
    expect(tooEarly.sent).toBe(0);
    expect(sender.send).not.toHaveBeenCalled();

    // Next day at 09:05 local (16:05 UTC) -> sends day 1 reminder
    const day1 = await service.processDailyPaymentReminders(new Date('2026-12-29T16:05:00.000Z'));
    expect(day1).toEqual({ processed: 1, sent: 1, failed: 0, skipped: 0 });
    expect(vi.mocked(sender.send).mock.calls[0]?.[0].subject).toContain('[Recordatorio día 1]');

    // Second run same calendar day -> deduplicated
    const dup = await service.processDailyPaymentReminders(new Date('2026-12-29T18:00:00.000Z'));
    expect(dup.sent).toBe(0);
    expect(sender.send).toHaveBeenCalledTimes(1);

    // Day 2 fails -> backoff prevents immediate retry within 60 min
    vi.mocked(sender.send).mockRejectedValueOnce(new Error('smtp down'));
    const failDay2 = await service.processDailyPaymentReminders(
      new Date('2026-12-30T16:05:00.000Z'),
    );
    expect(failDay2).toEqual({ processed: 1, sent: 0, failed: 1, skipped: 0 });

    const backoffSkip = await service.processDailyPaymentReminders(
      new Date('2026-12-30T16:30:00.000Z'),
    );
    expect(backoffSkip.sent).toBe(0);
    expect(sender.send).toHaveBeenCalledTimes(2);

    // After 60 min -> retries and succeeds as day 2
    vi.mocked(sender.send).mockResolvedValueOnce({ messageId: 'rem-day2' });
    const retryOk = await service.processDailyPaymentReminders(
      new Date('2026-12-30T17:10:00.000Z'),
    );
    expect(retryOk).toEqual({ processed: 1, sent: 1, failed: 0, skipped: 0 });
    expect(vi.mocked(sender.send).mock.calls[2]?.[0].subject).toContain('[Recordatorio día 2]');
  });

  it('detects stale pricing after validation and blocks sending until revalidated', async () => {
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);
    await service.validate(ORDER_ID, ADMIN_ID, { subtotal: 1000, iva: 160, total: 1160 });

    if (state.order) {
      state.order.pricingVersion = 2;
      state.order.pricingTotal = new Prisma.Decimal('1200.00');
      state.order.pricingIvaAmount = new Prisma.Decimal('192.00');
      state.order.pricingTotalWithIva = new Prisma.Decimal('1392.00');
    }

    const context = await service.getContext(ORDER_ID);
    expect(context.isPricingStale).toBe(true);
    expect(context.canSend).toBe(false);

    await expect(service.sendEmail(ORDER_ID, ADMIN_ID)).rejects.toMatchObject({
      status: 409,
      code: 'TECHNICIAN_INVOICE_PRICING_STALE',
    });
  });

  it('sends validated invoice once and locks upload, validate, and send permanently after SENT', async () => {
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);
    await service.validate(ORDER_ID, ADMIN_ID, {
      subtotal: 1000,
      iva: 160,
      total: 1160,
      invoiceFolio: 'FAC-1001',
    });

    const result = await service.sendEmail(ORDER_ID, ADMIN_ID);
    expect(result).toMatchObject({
      status: 'SENT',
      recipient: 'pagos@example.com',
      messageId: 'gmail-msg-1',
    });
    expect(sender.send).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: 'pagos@example.com',
        subject: 'Factura de técnico - Orden OS-1001 - Juan Perez ($1160.00 MXN)',
      }),
    );

    const lockedContext = await service.getContext(ORDER_ID);
    expect(lockedContext.canUpload).toBe(false);
    expect(lockedContext.canValidate).toBe(false);
    expect(lockedContext.canSend).toBe(false);

    await expect(service.upload(ORDER_ID, ADMIN_ID, 'new.pdf', VALID_PDF)).rejects.toMatchObject({
      status: 409,
      code: 'TECHNICIAN_INVOICE_LOCKED_AFTER_SEND',
    });
    await expect(
      service.validate(ORDER_ID, ADMIN_ID, { subtotal: 1000, iva: 160, total: 1160 }),
    ).rejects.toMatchObject({ status: 409, code: 'TECHNICIAN_INVOICE_LOCKED_AFTER_SEND' });
    await expect(service.sendEmail(ORDER_ID, ADMIN_ID)).rejects.toMatchObject({
      status: 409,
      code: 'TECHNICIAN_INVOICE_ALREADY_SENT',
    });
  });

  it('marks FAILED without leaking provider errors, allows retry, and handles missing config', async () => {
    await service.upload(ORDER_ID, ADMIN_ID, 'factura.pdf', VALID_PDF);
    await service.validate(ORDER_ID, ADMIN_ID, { subtotal: 1000, iva: 160, total: 1160 });

    state.adminRecipientEmail = null;
    await expect(service.sendEmail(ORDER_ID, ADMIN_ID)).rejects.toMatchObject({
      status: 409,
      code: 'ADMIN_RECIPIENT_EMAIL_NOT_CONFIGURED',
    });

    state.adminRecipientEmail = 'pagos@example.com';
    vi.mocked(sender.send).mockRejectedValueOnce(new Error('secret-token-leak'));
    const failed = await service.sendEmail(ORDER_ID, ADMIN_ID);
    expect(failed.status).toBe('FAILED');
    expect(failed.failureCode).toBe('DELIVERY_UNCONFIRMED');
    expect(JSON.stringify(audits)).not.toContain('secret-token-leak');

    vi.mocked(sender.send).mockResolvedValueOnce({ messageId: 'gmail-msg-2' });
    const retried = await service.sendEmail(ORDER_ID, ADMIN_ID);
    expect(retried.status).toBe('SENT');

    const unconfiguredService = new TechnicianInvoiceService(prisma, scheduleService, { drive });
    state.order!.technicianInvoice = createInvoiceRecord({ validationStatus: 'VALIDATED' }) as never;
    await expect(unconfiguredService.sendEmail(ORDER_ID, ADMIN_ID)).rejects.toMatchObject({
      status: 503,
      code: 'TECHNICIAN_INVOICE_EMAIL_UNAVAILABLE',
    });
  });

  it('stores SAT QR metadata, surfaces non-blocking warnings, and never blocks sending', async () => {
    duplicateRows = [{ order: { folio: 'OS-0999' } }];
    vi.mocked(satVerifier.verify).mockResolvedValueOnce({
      status: 'CANCELLED',
      statusCode: 'S - Comprobante obtenido satisfactoriamente.',
      estado: 'Cancelado',
      esCancelable: 'Cancelable sin aceptación',
      estatusCancelacion: 'Plazo vencido',
      validacionEfos: '100',
      checkedAt: new Date('2026-12-28T18:00:00.000Z'),
    });

    const satService = new TechnicianInvoiceService(prisma, scheduleService, {
      drive,
      sender,
      satVerifier,
      expectedRecipientRfc: 'ITE151016B10',
      pdfExtractor: {
        extractText: async () => 'Subtotal: $1,000.00\nIVA 16%: $160.00\nTotal: $1,160.00',
        extractQrPayloads: async () => [
          'https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?&id=FDBB0E11-D413-48C9-A945-A09D5F3C4ACE&re=LAGV830130BA8&rr=OTR010101AAA&tt=1200.000000',
        ],
      },
    });

    const uploaded = await satService.upload(ORDER_ID, ADMIN_ID, 'cfdi.pdf', VALID_PDF);
    expect(uploaded.invoice?.satUuid).toBe('FDBB0E11-D413-48C9-A945-A09D5F3C4ACE');
    expect(uploaded.invoice?.satVerificationStatus).toBe('CANCELLED');
    expect(uploaded.invoice?.duplicateOrderFolios).toEqual(['OS-0999']);
    expect(uploaded.invoice?.satWarnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        'SAT_CANCELLED',
        'SAT_EFOS_ALERT',
        'SAT_RECIPIENT_RFC_MISMATCH',
        'SAT_DUPLICATE_UUID',
        'SAT_QR_TOTAL_MISMATCH',
      ]),
    );

    const validated = await satService.validate(ORDER_ID, ADMIN_ID, {
      subtotal: 1000,
      iva: 160,
      total: 1160,
    });
    expect(validated.canSend).toBe(true);

    const sent = await satService.sendEmail(ORDER_ID, ADMIN_ID);
    expect(sent.status).toBe('SENT');

    // Manual re-verification still works after SENT as informational metadata only.
    vi.mocked(satVerifier.verify).mockResolvedValueOnce({
      status: 'VERIFIED_ACTIVE',
      statusCode: 'S - Comprobante obtenido satisfactoriamente.',
      estado: 'Vigente',
      esCancelable: null,
      estatusCancelacion: null,
      validacionEfos: '200',
      checkedAt: new Date('2026-12-28T19:00:00.000Z'),
    });
    const reverified = await satService.verifySat(ORDER_ID, ADMIN_ID);
    expect(reverified.invoice?.satVerificationStatus).toBe('VERIFIED_ACTIVE');
    expect(reverified.canUpload).toBe(false);
    expect(reverified.canSend).toBe(false);
    expect(audits.some((a) => a.action === 'TECHNICIAN_INVOICE_SAT_VERIFIED')).toBe(true);
  });

  it('degrades cleanly to NO_QR_DATA and UNAVAILABLE when QR is absent or SAT fails', async () => {
    const noQr = await service.upload(ORDER_ID, ADMIN_ID, 'sin-qr.pdf', VALID_PDF);
    expect(noQr.invoice?.satVerificationStatus).toBe('NO_QR_DATA');
    expect(noQr.invoice?.satWarnings.map((w) => w.code)).toContain('SAT_NO_QR_DATA');

    vi.mocked(satVerifier.verify).mockRejectedValueOnce(new Error('network timeout'));
    const failingSatService = new TechnicianInvoiceService(prisma, scheduleService, {
      drive,
      sender,
      satVerifier,
      pdfExtractor: {
        extractText: async () => 'Subtotal: $1,000.00\nIVA 16%: $160.00\nTotal: $1,160.00',
        extractQrPayloads: async () => [
          'https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?&id=FDBB0E11-D413-48C9-A945-A09D5F3C4ACE&re=LAGV830130BA8&rr=ITE151016B10&tt=1160.000000',
        ],
      },
    });
    const unavailable = await failingSatService.upload(ORDER_ID, ADMIN_ID, 'sat-down.pdf', VALID_PDF);
    expect(unavailable.invoice?.satVerificationStatus).toBe('UNAVAILABLE');
    expect(unavailable.invoice?.satWarnings.map((w) => w.code)).toContain('SAT_UNAVAILABLE');
  });

  it('excludes non-invoicing technicians from PDF invoicing and exposes consolidated payout status', async () => {
    state.order = createOrder({
      completedAt: new Date('2026-12-20T12:00:00.000Z'),
      scheduledAt: new Date('2026-12-20T10:00:00.000Z'),
      technician: {
        name: 'Carlos No Factura',
        externalKey: 'TEC-0002',
        invoice: 'Esquema',
        issuesInvoice: false,
      },
      technicianInvoice: null,
      nonInvoicingPayoutItem: null,
    });

    const pendingContext = await service.getContext(ORDER_ID);
    expect(pendingContext.eligible).toBe(false);
    expect(pendingContext.canUpload).toBe(false);
    expect(pendingContext.paymentMode).toBe('CONSOLIDATED');
    expect(pendingContext.consolidatedPayout).toMatchObject({
      status: 'PENDING',
      technicianInvoice: 'Esquema',
      amount: '1000.00',
    });

    await expect(service.upload(ORDER_ID, ADMIN_ID, 'no-debe.pdf', VALID_PDF)).rejects.toMatchObject(
      { code: 'ORDER_NOT_ELIGIBLE_FOR_TECHNICIAN_INVOICE' },
    );

    state.order = createOrder({
      technician: {
        name: 'Carlos No Factura',
        externalKey: 'TEC-0002',
        invoice: 'No',
        issuesInvoice: false,
      },
      nonInvoicingPayoutItem: {
        id: 'item-1',
        amountSnapshot: new Prisma.Decimal('1000.00'),
        batch: {
          id: 'batch-1',
          batchCode: 'CXP-LIM-20261229-ABCD',
          triggerType: 'THRESHOLD_LIMIT',
          emailStatus: 'SENT',
          sentAt: new Date('2026-12-29T18:00:00.000Z'),
          recipientEmail: 'admin@example.com',
          lastErrorMessage: null,
        },
      },
    });

    const batchedContext = await service.getContext(ORDER_ID);
    expect(batchedContext.eligible).toBe(false);
    expect(batchedContext.paymentMode).toBe('CONSOLIDATED');
    expect(batchedContext.consolidatedPayout).toMatchObject({
      status: 'SENT',
      batchCode: 'CXP-LIM-20261229-ABCD',
      triggerType: 'THRESHOLD_LIMIT',
      sentToEmail: 'admin@example.com',
    });
  });

  it('lists only sanitized portal orders for a linked invoicing individual technician and rejects shared/other access', async () => {
    const techId = '00000000-0000-4000-8000-000000000050';
    const otherTechId = '00000000-0000-4000-8000-000000000060';
    const sharedUserId = '00000000-0000-4000-8000-000000000077';
    const techUserId = '00000000-0000-4000-8000-000000000088';

    const portalOrder: Record<string, unknown> = createOrder({
      serviceType: 'INSTALLATION',
      technicianId: techId,
      completedAt: new Date('2026-12-28T18:00:00.000Z'),
      scheduledAt: new Date('2026-12-28T17:00:00.000Z'),
      technicianInvoice: createInvoiceRecord({
        validationStatus: 'MISMATCH',
        validationNotes: 'Diferencia en IVA: $5.00 MXN.',
        sentToEmail: 'secreto@empresa.com',
        discrepancyAlertRecipient: 'alertas@empresa.com',
      }),
      nonInvoicingPayoutItem: null,
    });

    const portalPrisma = {
      ...prisma,
      sharedTechnicianAccess: {
        findUnique: vi.fn(async () => ({ userId: sharedUserId, orderId: null })),
      },
      user: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          if (where.id === sharedUserId) {
            return { active: true, technicianId: null, technician: null };
          }
          return {
            active: true,
            technicianId: techId,
            technician: {
              id: techId,
              name: 'Roberto Vázquez',
              externalKey: 'TEC-0050',
              issuesInvoice: true,
            },
          };
        }),
      },
      order: {
        findMany: vi.fn(async () => [portalOrder]),
        findUnique: vi.fn(async () => portalOrder),
      },
    } as unknown as PrismaClient;

    const portalService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
      drive,
      sender,
      satVerifier,
    });

    await expect(portalService.listPortalOrders(sharedUserId)).rejects.toMatchObject({
      status: 403,
    });

    const listed = await portalService.listPortalOrders(techUserId);
    expect(listed.orders).toHaveLength(1);
    expect(listed.orders[0]?.status).toBe('MISMATCH');
    expect(listed.orders[0]?.invoice?.hasDiscrepancy).toBe(true);
    expect(listed.orders[0]?.invoice).not.toHaveProperty('sentToEmail');
    expect(listed.orders[0]?.invoice).not.toHaveProperty('discrepancyAlertRecipient');

    // Reject accessing another technician's order
    portalOrder.technicianId = otherTechId as never;
    await expect(
      portalService.uploadForTechnician(ORDER_ID, techUserId, 'ajena.pdf', VALID_PDF),
    ).rejects.toMatchObject({ status: 403 });
    await expect(portalService.getFileForTechnician(ORDER_ID, techUserId)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('returns empty orders list for a linked non-invoicing technician', async () => {
    const techId = '00000000-0000-4000-8000-000000000051';
    const techUserId = '00000000-0000-4000-8000-000000000089';
    const findMany = vi.fn(async () => []);
    const portalPrisma = {
      ...prisma,
      sharedTechnicianAccess: { findUnique: vi.fn(async () => null) },
      user: {
        findUnique: vi.fn(async () => ({
          active: true,
          technicianId: techId,
          technician: {
            id: techId,
            name: 'Carlos Sin Factura',
            externalKey: 'TEC-0051',
            issuesInvoice: false,
          },
        })),
      },
      order: { findMany },
    } as unknown as PrismaClient;

    const portalService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
      drive,
      sender,
      satVerifier,
    });
    const listed = await portalService.listPortalOrders(techUserId);
    expect(listed.technician.issuesInvoice).toBe(false);
    expect(listed.orders).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  describe('portal auto-validation and auto-send', () => {
    const techId = '00000000-0000-4000-8000-000000000052';
    const techUserId = '00000000-0000-4000-8000-000000000090';
    const VALID_QR =
      'https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?&id=FDBB0E11-D413-48C9-A945-A09D5F3C4ACE&re=LAGV830130BA8&rr=ITE151016B10&tt=1160.000000';
    const MATCHING_TEXT = 'Folio: FAC-1001\nSubtotal: $1,000.00\nIVA 16%: $160.00\nTotal: $1,160.00';

    function makePortalPrisma() {
      state.order = createOrder({
        serviceType: 'INSTALLATION',
        technicianId: techId,
        completedAt: new Date('2026-12-28T18:00:00.000Z'),
        scheduledAt: new Date('2026-12-28T17:00:00.000Z'),
        technician: {
          id: techId,
          name: 'Roberto Vázquez',
          externalKey: 'TEC-0052',
          issuesInvoice: true,
        },
        technicianInvoice: null,
        nonInvoicingPayoutItem: null,
      });

      return {
        ...prisma,
        sharedTechnicianAccess: { findUnique: vi.fn(async () => null) },
        user: {
          findUnique: vi.fn(async () => ({
            active: true,
            technicianId: techId,
            technician: {
              id: techId,
              name: 'Roberto Vázquez',
              externalKey: 'TEC-0052',
              issuesInvoice: true,
            },
          })),
        },
      } as unknown as PrismaClient;
    }

    function makeActiveSatVerifier(): SatCfdiVerificationPort {
      return {
        verify: vi.fn(async () => ({
          status: 'VERIFIED_ACTIVE' as const,
          statusCode: 'S - Comprobante obtenido satisfactoriamente.',
          estado: 'Vigente',
          esCancelable: 'Cancelable sin aceptación',
          estatusCancelacion: null,
          validacionEfos: '200',
          checkedAt: new Date('2026-12-31T18:00:00.000Z'),
        })),
      };
    }

    it('auto-validates and auto-sends when extracted amounts match exactly and SAT is VERIFIED_ACTIVE without warnings', async () => {
      const portalPrisma = makePortalPrisma();
      const activeSat = makeActiveSatVerifier();
      const portalService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
        drive,
        sender,
        satVerifier: activeSat,
        expectedRecipientRfc: 'ITE151016B10',
        pdfExtractor: {
          extractText: async () => MATCHING_TEXT,
          extractQrPayloads: async () => [VALID_QR],
        },
      });

      const result = await portalService.uploadForTechnician(
        ORDER_ID,
        techUserId,
        'factura-ok.pdf',
        VALID_PDF,
      );

      expect(result.status).toBe('AWAITING_PAYMENT');
      expect(result.canUpload).toBe(false);
      expect(sender.send).toHaveBeenCalledTimes(1);
      expect(sender.send).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: 'pagos@example.com',
          text: expect.stringContaining('Validación automática (PDF y SAT verificados)'),
        }),
      );
      expect(drive.client.getFile).not.toHaveBeenCalled();

      const savedInvoice = state.order?.technicianInvoice as unknown as Record<string, unknown>;
      expect(savedInvoice.validationStatus).toBe('VALIDATED');
      expect(savedInvoice.validatedById).toBeNull();
      expect(savedInvoice.sentById).toBeNull();
      expect(savedInvoice.emailStatus).toBe('SENT');
      expect(audits.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          'TECHNICIAN_INVOICE_UPLOADED',
          'TECHNICIAN_INVOICE_AUTO_VALIDATED',
          'TECHNICIAN_INVOICE_EMAIL_SENT',
        ]),
      );
    });

    it('keeps PENDING_REVIEW without sending when extracted amounts differ from expected', async () => {
      const portalPrisma = makePortalPrisma();
      const portalService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
        drive,
        sender,
        satVerifier: makeActiveSatVerifier(),
        expectedRecipientRfc: 'ITE151016B10',
        pdfExtractor: {
          extractText: async () => 'Subtotal: $1,000.00\nIVA 16%: $165.00\nTotal: $1,165.00',
          extractQrPayloads: async () => [VALID_QR],
        },
      });

      const result = await portalService.uploadForTechnician(
        ORDER_ID,
        techUserId,
        'factura-diff.pdf',
        VALID_PDF,
      );

      expect(result.status).toBe('PENDING_REVIEW');
      expect(result.canUpload).toBe(true);
      expect(sender.send).not.toHaveBeenCalled();
      const skipped = audits.find((a) => a.action === 'TECHNICIAN_INVOICE_AUTO_SEND_SKIPPED');
      expect(skipped?.after?.reasons).toEqual(expect.arrayContaining(['AMOUNTS_MISMATCH']));
    });

    it('keeps PENDING_REVIEW without sending when extracted PDF amounts are incomplete', async () => {
      const portalPrisma = makePortalPrisma();
      const portalService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
        drive,
        sender,
        satVerifier: makeActiveSatVerifier(),
        expectedRecipientRfc: 'ITE151016B10',
        pdfExtractor: {
          extractText: async () => 'Documento escaneado sin montos legibles',
          extractQrPayloads: async () => [VALID_QR],
        },
      });

      const result = await portalService.uploadForTechnician(
        ORDER_ID,
        techUserId,
        'factura-ilegible.pdf',
        VALID_PDF,
      );

      expect(result.status).toBe('PENDING_REVIEW');
      expect(result.canUpload).toBe(true);
      expect(sender.send).not.toHaveBeenCalled();
      const skipped = audits.find((a) => a.action === 'TECHNICIAN_INVOICE_AUTO_SEND_SKIPPED');
      expect(skipped?.after?.reasons).toEqual(
        expect.arrayContaining(['EXTRACTED_AMOUNTS_INCOMPLETE']),
      );
    });

    it('keeps PENDING_REVIEW without sending when SAT is UNAVAILABLE or reports RFC/UUID warnings', async () => {
      const portalPrisma = makePortalPrisma();
      const unavailableSat: SatCfdiVerificationPort = {
        verify: vi.fn(async () => {
          throw new Error('SAT timeout');
        }),
      };
      const unavailableService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
        drive,
        sender,
        satVerifier: unavailableSat,
        expectedRecipientRfc: 'ITE151016B10',
        pdfExtractor: {
          extractText: async () => MATCHING_TEXT,
          extractQrPayloads: async () => [VALID_QR],
        },
      });

      const resUnavailable = await unavailableService.uploadForTechnician(
        ORDER_ID,
        techUserId,
        'sat-down.pdf',
        VALID_PDF,
      );
      expect(resUnavailable.status).toBe('PENDING_REVIEW');
      expect(sender.send).not.toHaveBeenCalled();
      expect(
        audits.find((a) => a.action === 'TECHNICIAN_INVOICE_AUTO_SEND_SKIPPED')?.after?.reasons,
      ).toEqual(expect.arrayContaining(['SAT_UNAVAILABLE']));

      audits = [];
      duplicateRows = [{ order: { folio: 'OS-0999' } }];
      const warningService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
        drive,
        sender,
        satVerifier: makeActiveSatVerifier(),
        expectedRecipientRfc: 'OTR010101AAA',
        pdfExtractor: {
          extractText: async () => MATCHING_TEXT,
          extractQrPayloads: async () => [VALID_QR],
        },
      });

      const resWarnings = await warningService.uploadForTechnician(
        ORDER_ID,
        techUserId,
        'rfc-dup.pdf',
        VALID_PDF,
      );
      expect(resWarnings.status).toBe('PENDING_REVIEW');
      expect(sender.send).not.toHaveBeenCalled();
      expect(
        audits.find((a) => a.action === 'TECHNICIAN_INVOICE_AUTO_SEND_SKIPPED')?.after?.reasons,
      ).toEqual(expect.arrayContaining(['SAT_DUPLICATE_UUID', 'SAT_RECIPIENT_RFC_MISMATCH']));
    });

    it('keeps PENDING_REVIEW without sending when adminRecipientEmail is not configured', async () => {
      const portalPrisma = makePortalPrisma();
      state.adminRecipientEmail = null;
      const portalService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
        drive,
        sender,
        satVerifier: makeActiveSatVerifier(),
        expectedRecipientRfc: 'ITE151016B10',
        pdfExtractor: {
          extractText: async () => MATCHING_TEXT,
          extractQrPayloads: async () => [VALID_QR],
        },
      });

      const result = await portalService.uploadForTechnician(
        ORDER_ID,
        techUserId,
        'sin-correo.pdf',
        VALID_PDF,
      );

      expect(result.status).toBe('PENDING_REVIEW');
      expect(result.canUpload).toBe(true);
      expect(sender.send).not.toHaveBeenCalled();
      expect(
        audits.find((a) => a.action === 'TECHNICIAN_INVOICE_AUTO_SEND_SKIPPED')?.after?.reasons,
      ).toEqual(expect.arrayContaining(['ADMIN_RECIPIENT_EMAIL_NOT_CONFIGURED']));
    });

    it('resolves gracefully with VALIDATED and FAILED emailStatus when Gmail rejects during auto-send', async () => {
      const portalPrisma = makePortalPrisma();
      vi.mocked(sender.send).mockRejectedValueOnce(new Error('Gmail unavailable'));
      const portalService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
        drive,
        sender,
        satVerifier: makeActiveSatVerifier(),
        expectedRecipientRfc: 'ITE151016B10',
        pdfExtractor: {
          extractText: async () => MATCHING_TEXT,
          extractQrPayloads: async () => [VALID_QR],
        },
      });

      const result = await portalService.uploadForTechnician(
        ORDER_ID,
        techUserId,
        'gmail-down.pdf',
        VALID_PDF,
      );

      expect(result.status).toBe('VALIDATED');
      expect(result.canUpload).toBe(true);
      const savedInvoice = state.order?.technicianInvoice as unknown as Record<string, unknown>;
      expect(savedInvoice.emailStatus).toBe('FAILED');
      expect(savedInvoice.validationStatus).toBe('VALIDATED');
    });

    it('leaves admin manual upload() in PENDING_REVIEW without auto-sending', async () => {
      const portalPrisma = makePortalPrisma();
      const portalService = new TechnicianInvoiceService(portalPrisma, scheduleService, {
        drive,
        sender,
        satVerifier: makeActiveSatVerifier(),
        expectedRecipientRfc: 'ITE151016B10',
        pdfExtractor: {
          extractText: async () => MATCHING_TEXT,
          extractQrPayloads: async () => [VALID_QR],
        },
      });

      const uploaded = await portalService.upload(ORDER_ID, ADMIN_ID, 'admin-ok.pdf', VALID_PDF);

      expect(uploaded.invoice?.validationStatus).toBe('PENDING_REVIEW');
      expect(uploaded.invoice?.emailStatus).toBe('NOT_SENT');
      expect(sender.send).not.toHaveBeenCalled();
    });
  });
});
