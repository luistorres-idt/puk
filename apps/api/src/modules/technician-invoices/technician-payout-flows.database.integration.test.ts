import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { config as loadDotenv } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../../database/client.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { ReportMailInput, ReportMailPort } from '../../integrations/gmail/gmail.client.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { createAdministrationRouter } from '../administration/index.js';
import { createNonInvoicingPayoutsRouter, NonInvoicingPayoutService } from '../non-invoicing-payouts/index.js';
import {
  OrderPricingService,
  OrdersService,
  TechnicalReportSyncScheduleService,
} from '../orders/index.js';
import { TechniciansService } from '../technicians/index.js';
import { TechnicianInvoiceService } from './technician-invoice.service.js';
import { createTechnicianInvoicesRouter } from './technician-invoices.router.js';
import type { TechnicianInvoiceDrivePort } from './technician-invoice.storage.js';

loadDotenv({ path: fileURLToPath(new URL('../../../../../.env', import.meta.url)), quiet: true });

const databaseUrl = process.env['TEST_DATABASE_URL'];
const VALID_PDF = new Uint8Array(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'));
const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]);

function isolatedLocalDatabase(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) &&
      parsed.pathname === '/puk_test'
    );
  } catch {
    return false;
  }
}

describe.runIf(isolatedLocalDatabase(databaseUrl))(
  'end-to-end technician payout flows on isolated PostgreSQL',
  () => {
    const testStart = new Date();
    const runTag = randomUUID().slice(0, 8);
    let prisma: PrismaClient;
    let adminUserId: string;
    let originalSchedule: Awaited<
      ReturnType<PrismaClient['technicalReportSyncSchedule']['findUnique']>
    > = null;
    const createdTechIds: string[] = [];
    const createdOrderIds: string[] = [];
    const createdBatchIds: string[] = [];
    const driveFiles = new Map<string, Uint8Array>();
    const sentEmails: ReportMailInput[] = [];

    let scheduleService: TechnicalReportSyncScheduleService;
    let techniciansService: TechniciansService;
    let ordersService: OrdersService;
    let orderPricingService: OrderPricingService;
    let invoiceService: TechnicianInvoiceService;
    let payoutService: NonInvoicingPayoutService;
    let app: express.Express;

    const drive: TechnicianInvoiceDrivePort = {
      folders: {
        ensureSharedOrderFolder: async () => `folder-${runTag}`,
      },
      client: {
        generateId: async () => `drive-${runTag}-${randomUUID()}`,
        headFile: async () => null,
        uploadFile: async ({ id, body }) => {
          const key = id ?? `drive-${runTag}-${randomUUID()}`;
          driveFiles.set(key, new Uint8Array(body));
          return { id: key };
        },
        getFile: async (id) => driveFiles.get(id) ?? null,
      },
    };

    const sender: ReportMailPort = {
      send: async (input) => {
        sentEmails.push(input);
        return { messageId: `mock-msg-${sentEmails.length}` };
      },
    };

    async function createCompletedOrder(params: {
      folioSuffix: string;
      technicianId: string;
      technicianName: string;
      total: string;
      completedAt: Date;
    }) {
      const subtotal = new Prisma.Decimal(params.total);
      const ivaAmount = subtotal.mul('0.16').toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const totalWithIva = subtotal.plus(ivaAmount);
      const order = await prisma.order.create({
        data: {
          folio: `TST-${runTag}-${params.folioSuffix}`,
          serviceType: 'INSTALLATION',
          status: 'COMPLETED',
          clientSheetId: `CLI-${runTag}`,
          clientNameSnapshot: 'Cliente Pruebas E2E',
          technicianId: params.technicianId,
          technicianNameSnapshot: params.technicianName,
          pricingBaseCost: subtotal,
          pricingTravelExpenses: new Prisma.Decimal('0.00'),
          pricingTotal: subtotal,
          pricingIvaRate: new Prisma.Decimal('0.1600'),
          pricingIvaAmount: ivaAmount,
          pricingTotalWithIva: totalWithIva,
          pricingCurrency: 'MXN',
          pricingVersion: 1,
          scheduledAt: params.completedAt,
          completedAt: params.completedAt,
          createdById: adminUserId,
        },
      });
      createdOrderIds.push(order.id);
      return order;
    }

    beforeAll(async () => {
      prisma = createPrismaClient(databaseUrl!);
      originalSchedule = await prisma.technicalReportSyncSchedule.findUnique({
        where: { id: 'technical-report' },
      });

      const admin = await prisma.user.create({
        data: {
          email: `admin-e2e-${runTag}@example.com`,
          passwordHash: 'test-hash-not-used',
          name: 'Admin E2E',
          role: 'ADMIN',
        },
      });
      adminUserId = admin.id;

      scheduleService = new TechnicalReportSyncScheduleService(prisma, {
        cutoffWeekday: 2,
        syncWeekday: 3,
        syncTime: '17:00',
        timeZone: 'America/Hermosillo',
        nonInvoicingPayoutLimit: '5000.00',
        nonInvoicingPayoutEnabledFrom: new Date('2026-12-01T00:00:00.000Z'),
        invoiceReminderTime: '09:00',
      });
      techniciansService = new TechniciansService(prisma);
      ordersService = new OrdersService(prisma);
      orderPricingService = new OrderPricingService(prisma);
      invoiceService = new TechnicianInvoiceService(prisma, scheduleService, {
        drive,
        sender,
        pdfExtractor: {
          extractText: async () =>
            'Folio: FAC-E2E-1\nSubtotal: $1,000.00\nIVA 16%: $165.00\nTotal: $1,165.00',
          extractQrPayloads: async () => [],
        },
      });
      payoutService = new NonInvoicingPayoutService(prisma, scheduleService, sender);

      app = express();
      app.use(express.json());
      const requireAccess: RequestHandler = (req, _res, next) => {
        req.auth = { userId: adminUserId, role: 'ADMIN' };
        next();
      };
      app.use(
        '/api/v1',
        createAdministrationRouter({
          prisma,
          techniciansService,
          syncService: {
            listOperations: async () => ({
              operations: [],
              pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 },
              summary: {},
            }),
            retryOperation: async () => ({}),
            processPendingOperations: async () => {},
          } as never,
          technicalReportSyncSchedule: scheduleService,
          nonInvoicingPayoutService: payoutService,
          requireAccess,
        }),
      );
      app.use(
        '/api/v1/orders',
        createTechnicianInvoicesRouter({
          technicianInvoiceService: invoiceService,
          requireAccess,
        }),
      );
      app.use(
        '/api/v1/non-invoicing-payouts',
        createNonInvoicingPayoutsRouter({
          nonInvoicingPayoutService: payoutService,
          requireAccess,
        }),
      );
      app.use(errorHandler);
    });

    afterAll(async () => {
      try {
        if (createdOrderIds.length > 0) {
          await prisma.nonInvoicingPayoutBatchItem.deleteMany({
            where: { orderId: { in: createdOrderIds } },
          });
          await prisma.technicianInvoice.deleteMany({
            where: { orderId: { in: createdOrderIds } },
          });
          await prisma.order.deleteMany({
            where: { id: { in: createdOrderIds } },
          });
        }
        const batchesToDelete = await prisma.nonInvoicingPayoutBatch.findMany({
          where: {
            OR: [
              { id: { in: createdBatchIds } },
              { createdAt: { gte: testStart } },
            ],
          },
          select: { id: true },
        });
        if (batchesToDelete.length > 0) {
          await prisma.nonInvoicingPayoutBatch.deleteMany({
            where: { id: { in: batchesToDelete.map((b) => b.id) } },
          });
        }
        await prisma.auditLog.deleteMany({
          where: {
            OR: [
              { actorUserId: adminUserId },
              { entityId: { in: [...createdOrderIds, ...createdTechIds, ...createdBatchIds] } },
              {
                action: {
                  in: [
                    'NON_INVOICING_PAYOUT_CUTOFF_PROCESSED',
                    'NON_INVOICING_PAYOUT_BATCH_CREATED',
                    'NON_INVOICING_PAYOUT_EMAIL_SENT',
                    'TECHNICIAN_INVOICE_PAYMENT_REMINDER_SENT',
                  ],
                },
                createdAt: { gte: testStart },
              },
            ],
          },
        });
        if (createdTechIds.length > 0) {
          await prisma.technician.deleteMany({
            where: { id: { in: createdTechIds } },
          });
        }
        if (originalSchedule) {
          await prisma.technicalReportSyncSchedule.upsert({
            where: { id: 'technical-report' },
            create: originalSchedule,
            update: {
              syncWeekday: originalSchedule.syncWeekday,
              syncTime: originalSchedule.syncTime,
              cutoffWeekday: originalSchedule.cutoffWeekday,
              timeZone: originalSchedule.timeZone,
              adminRecipientEmail: originalSchedule.adminRecipientEmail,
              consolidatedRecipientEmail: originalSchedule.consolidatedRecipientEmail,
              discrepancyRecipientEmail: originalSchedule.discrepancyRecipientEmail,
              invoiceReminderTime: originalSchedule.invoiceReminderTime,
              nonInvoicingPayoutLimit: originalSchedule.nonInvoicingPayoutLimit,
              nonInvoicingPayoutEnabledFrom: originalSchedule.nonInvoicingPayoutEnabledFrom,
            },
          });
        } else {
          await prisma.technicalReportSyncSchedule.deleteMany({
            where: { id: 'technical-report' },
          });
        }
        await prisma.user.deleteMany({ where: { id: adminUserId } });
      } finally {
        await prisma.$disconnect();
      }
    });

    it('runs Flow A (non-invoicing consolidated payout threshold + cutoff + locks) and Flow B (mismatch alert + daily reminder + payment receipt)', async () => {
      // Configure schedule via real HTTP route
      const scheduleRes = await request(app)
        .put('/api/v1/sync/schedule')
        .send({
          adminRecipientEmail: 'pagos-e2e@example.com',
          consolidatedRecipientEmail: null,
          discrepancyRecipientEmail: 'alertas-e2e@example.com',
          invoiceReminderTime: '09:00',
          cutoffWeekday: 2,
          syncWeekday: 3,
          syncTime: '17:00',
          timeZone: 'America/Hermosillo',
          nonInvoicingPayoutLimit: 5000,
          nonInvoicingPayoutEnabledFrom: '2026-12-01T00:00:00.000Z',
        });
      expect(scheduleRes.status).toBe(200);
      expect(scheduleRes.body.data).toMatchObject({
        adminRecipientEmail: 'pagos-e2e@example.com',
        discrepancyRecipientEmail: 'alertas-e2e@example.com',
        invoiceReminderTime: '09:00',
        nonInvoicingPayoutLimit: 5000,
      });

      // Clean any stale cutoff audit in puk_test for this window before Flow A
      await prisma.auditLog.deleteMany({
        where: {
          action: 'NON_INVOICING_PAYOUT_CUTOFF_PROCESSED',
          entityType: 'TechnicalReportSyncSchedule',
          entityId: 'CUTOFF:2026-12-30T06:59:59.999Z',
        },
      });
      await prisma.nonInvoicingPayoutBatch.deleteMany({
        where: { cutoffKey: 'CUTOFF:2026-12-30T06:59:59.999Z' },
      });

      // Create technicians with No, Esquema, and Sí
      const techNo = await techniciansService.create(adminUserId, {
        name: `Tech No ${runTag}`,
        externalKey: `TSTN-${runTag}`,
        invoice: 'No',
        installationRate: 1000,
      });
      const techEsquema = await techniciansService.create(adminUserId, {
        name: `Tech Esquema ${runTag}`,
        externalKey: `TSTE-${runTag}`,
        invoice: 'Esquema',
        installationRate: 1000,
      });
      const techSi = await techniciansService.create(adminUserId, {
        name: `Tech Si ${runTag}`,
        externalKey: `TSTS-${runTag}`,
        invoice: 'Sí',
        installationRate: 1000,
      });
      createdTechIds.push(techNo.id, techEsquema.id, techSi.id);

      expect(techNo.issuesInvoice).toBe(false);
      expect(techEsquema.issuesInvoice).toBe(false);
      expect(techSi.issuesInvoice).toBe(true);

      // ----- Flow A: Non-invoicing consolidated payout -----
      const orderNo = await createCompletedOrder({
        folioSuffix: 'A1',
        technicianId: techNo.id,
        technicianName: techNo.name,
        total: '3000.00',
        completedAt: new Date('2026-12-20T18:00:00.000Z'),
      });
      const orderEsquema = await createCompletedOrder({
        folioSuffix: 'A2',
        technicianId: techEsquema.id,
        technicianName: techEsquema.name,
        total: '2500.00',
        completedAt: new Date('2026-12-21T18:00:00.000Z'),
      });

      const missingBefore = await ordersService.listOrders(
        { id: adminUserId, role: 'ADMIN' },
        { technicianInvoiceFilter: 'MISSING', search: `TST-${runTag}` },
      );
      expect(missingBefore.data).toHaveLength(0);

      const consolidatedList = await ordersService.listOrders(
        { id: adminUserId, role: 'ADMIN' },
        { technicianInvoiceFilter: 'CONSOLIDATED_PENDING', search: `TST-${runTag}` },
      );
      expect(consolidatedList.data.map((o) => o.id).sort()).toEqual(
        [orderNo.id, orderEsquema.id].sort(),
      );
      expect(
        consolidatedList.data.every((o) =>
          'technicianInvoiceBadge' in o && o.technicianInvoiceBadge === 'CONSOLIDATED_PENDING',
        ),
      ).toBe(true);

      const invContextNo = await request(app).get(
        `/api/v1/orders/${orderNo.id}/technician-invoice`,
      );
      expect(invContextNo.status).toBe(200);
      expect(invContextNo.body.data).toMatchObject({
        eligible: false,
        canUpload: false,
        paymentMode: 'CONSOLIDATED',
        consolidatedPayout: { status: 'PENDING', amount: '3000.00', technicianInvoice: 'No' },
      });

      const uploadBlockedNo = await request(app)
        .put(`/api/v1/orders/${orderNo.id}/technician-invoice`)
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from(VALID_PDF));
      expect(uploadBlockedNo.status).toBe(409);

      // Wait: trigger threshold batch (only our 2 orders should match because we ensure clean balance check)
      const summaryBefore = await request(app).get('/api/v1/non-invoicing-payouts/summary');
      expect(summaryBefore.status).toBe(200);
      expect(Number(summaryBefore.body.data.pendingTotalAmount)).toBeGreaterThanOrEqual(5500);
      expect(summaryBefore.body.data.thresholdReached).toBe(true);

      const thresholdResult = await payoutService.evaluateThresholdDispatch(
        new Date('2026-12-22T18:00:00.000Z'),
      );
      expect(thresholdResult?.status).toBe('SENT');
      expect(thresholdResult?.batch?.triggerType).toBe('THRESHOLD_LIMIT');
      if (thresholdResult?.batch?.id) createdBatchIds.push(thresholdResult.batch.id);

      const thresholdMail = sentEmails[sentEmails.length - 1]!;
      expect(thresholdMail.recipient).toBe('pagos-e2e@example.com');
      expect(thresholdMail.subject).toContain('Cuenta por límite $5000.00');
      expect(thresholdMail.attachment?.content).toBeDefined();

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(Buffer.from(thresholdMail.attachment!.content).buffer);
      expect(workbook.worksheets.map((w) => w.name)).toEqual([
        'Resumen por Técnico',
        'Detalle de Órdenes',
      ]);
      const detailSheet = workbook.getWorksheet('Detalle de Órdenes')!;
      expect(detailSheet.rowCount).toBeGreaterThanOrEqual(4); // header + >=2 orders + total

      const summaryAfterThreshold = await request(app).get('/api/v1/non-invoicing-payouts/summary');
      expect(summaryAfterThreshold.status).toBe(200);
      expect(summaryAfterThreshold.body.data.pendingTotalAmount).toBe('0.00');
      expect(summaryAfterThreshold.body.data.pendingOrdersCount).toBe(0);

      await expect(
        orderPricingService.updateOrderPricing(adminUserId, orderNo.id, {
          travelExpenses: '100.00',
        }),
      ).rejects.toMatchObject({ status: 409, code: 'ORDER_PRICING_LOCKED_BY_PAYOUT_BATCH' });

      const sentConsolidated = await ordersService.listOrders(
        { id: adminUserId, role: 'ADMIN' },
        { technicianInvoiceFilter: 'CONSOLIDATED_SENT', search: `TST-${runTag}` },
      );
      expect(sentConsolidated.data.map((o) => o.id).sort()).toEqual(
        [orderNo.id, orderEsquema.id].sort(),
      );
      expect(
        sentConsolidated.data.every((o) =>
          'technicianInvoiceBadge' in o && o.technicianInvoiceBadge === 'CONSOLIDATED_SENT',
        ),
      ).toBe(true);

      // Remaining order below threshold goes out on CUTOFF_SCHEDULE
      const orderRemaining = await createCompletedOrder({
        folioSuffix: 'A3',
        technicianId: techNo.id,
        technicianName: techNo.name,
        total: '1200.00',
        completedAt: new Date('2026-12-29T20:00:00.000Z'),
      });
      const summaryRemaining = await request(app).get('/api/v1/non-invoicing-payouts/summary');
      expect(summaryRemaining.body.data.pendingTotalAmount).toBe('1200.00');

      const afterCutoff = new Date('2026-12-31T01:00:00.000Z');
      const cutoffResult = await payoutService.processScheduledCutoffDispatch(afterCutoff);
      expect(cutoffResult?.status).toBe('SENT');
      expect(cutoffResult?.batch?.triggerType).toBe('CUTOFF_SCHEDULE');
      expect(cutoffResult?.batch?.totalAmount).toBe('1200.00');
      expect(cutoffResult?.batch?.ordersCount).toBe(1);
      if (cutoffResult?.batch?.id) createdBatchIds.push(cutoffResult.batch.id);

      const cutoffMail = sentEmails[sentEmails.length - 1]!;
      expect(cutoffMail.subject).toContain('Cuenta de corte');
      expect(cutoffMail.text).toContain(orderRemaining.folio);

      const cutoffDuplicate = await payoutService.processScheduledCutoffDispatch(afterCutoff);
      expect(cutoffDuplicate).toBeNull();

      // ----- Flow B: Individual invoice with MISMATCH + discrepancy alert + daily reminder + payment receipt -----
      const orderSi = await createCompletedOrder({
        folioSuffix: 'B1',
        technicianId: techSi.id,
        technicianName: techSi.name,
        total: '1000.00',
        completedAt: new Date('2026-12-28T17:00:00.000Z'),
      });

      const missingAfterSi = await ordersService.listOrders(
        { id: adminUserId, role: 'ADMIN' },
        { technicianInvoiceFilter: 'MISSING', search: `TST-${runTag}` },
      );
      expect(missingAfterSi.data).toHaveLength(1);
      expect(missingAfterSi.data[0]!.id).toBe(orderSi.id);
      expect(
        'technicianInvoiceBadge' in missingAfterSi.data[0]! &&
          missingAfterSi.data[0]!.technicianInvoiceBadge,
      ).toBe('MISSING');

      const uploadPdfRes = await request(app)
        .put(`/api/v1/orders/${orderSi.id}/technician-invoice`)
        .set('Content-Type', 'application/pdf')
        .set('X-File-Name', encodeURIComponent('factura-e2e.pdf'))
        .send(Buffer.from(VALID_PDF));
      expect(uploadPdfRes.status).toBe(200);
      expect(uploadPdfRes.body.data.invoice.extractionStatus).toBe('EXTRACTED');

      const validateRes = await request(app)
        .post(`/api/v1/orders/${orderSi.id}/technician-invoice/validate`)
        .send({ subtotal: 1000, iva: 165, total: 1165, invoiceFolio: 'FAC-E2E-1' });
      expect(validateRes.status).toBe(200);
      expect(validateRes.body.data.invoice.validationStatus).toBe('MISMATCH');
      expect(validateRes.body.data.canSend).toBe(true);

      const emailsBeforeSend = sentEmails.length;
      const sendRes = await request(app).post(`/api/v1/orders/${orderSi.id}/technician-invoice/send`);
      expect(sendRes.status).toBe(200);
      expect(sendRes.body.data).toMatchObject({
        status: 'SENT',
        recipient: 'pagos-e2e@example.com',
        discrepancyAlertStatus: 'SENT',
        discrepancyAlertRecipient: 'alertas-e2e@example.com',
      });

      const sendMails = sentEmails.slice(emailsBeforeSend);
      expect(sendMails).toHaveLength(2);
      expect(sendMails[0]!.subject).toContain('[Con discrepancia]');
      expect(sendMails[1]!.recipient).toBe('alertas-e2e@example.com');
      expect(sendMails[1]!.subject).toContain('[Alerta de discrepancia]');

      // Normalize sentAt to 2026-12-28 10:00 America/Hermosillo (17:00 UTC) for deterministic reminder check
      const persistedAfterSend = await prisma.technicianInvoice.update({
        where: { orderId: orderSi.id },
        data: { sentAt: new Date('2026-12-28T17:00:00.000Z') },
      });
      expect(persistedAfterSend.paymentStatus).toBe('PENDING_PAYMENT');

      await expect(
        orderPricingService.updateOrderPricing(adminUserId, orderSi.id, {
          travelExpenses: '50.00',
        }),
      ).rejects.toMatchObject({ status: 409, code: 'ORDER_PRICING_LOCKED_BY_SENT_INVOICE' });

      const awaitingList = await ordersService.listOrders(
        { id: adminUserId, role: 'ADMIN' },
        { technicianInvoiceFilter: 'AWAITING_PAYMENT', search: `TST-${runTag}` },
      );
      expect(awaitingList.data).toHaveLength(1);
      expect(awaitingList.data[0]!.id).toBe(orderSi.id);
      expect(
        'technicianInvoiceBadge' in awaitingList.data[0]! &&
          awaitingList.data[0]!.technicianInvoiceBadge,
      ).toBe('AWAITING_PAYMENT');

      // Reminder timing checks
      const sameDay = await invoiceService.processDailyPaymentReminders(
        new Date('2026-12-28T20:00:00.000Z'),
      );
      expect(sameDay.sent).toBe(0);

      const tooEarly = await invoiceService.processDailyPaymentReminders(
        new Date('2026-12-29T15:30:00.000Z'),
      );
      expect(tooEarly.sent).toBe(0);

      const mailsBeforeReminder = sentEmails.length;
      const day1 = await invoiceService.processDailyPaymentReminders(
        new Date('2026-12-29T16:05:00.000Z'),
      );
      expect(day1.sent).toBe(1);
      expect(sentEmails[mailsBeforeReminder]!.subject).toContain('[Recordatorio día 1]');

      const afterDay1 = await prisma.technicianInvoice.findUniqueOrThrow({
        where: { orderId: orderSi.id },
      });
      expect(afterDay1.reminderCount).toBe(1);

      const dupSameDay = await invoiceService.processDailyPaymentReminders(
        new Date('2026-12-29T21:00:00.000Z'),
      );
      expect(dupSameDay.sent).toBe(0);

      // Upload PNG payment receipt to close the order workflow
      const receiptUploadRes = await request(app)
        .put(`/api/v1/orders/${orderSi.id}/technician-invoice/payment-receipt`)
        .set('Content-Type', 'image/png')
        .set('X-File-Name', encodeURIComponent('spei-e2e.png'))
        .set('X-Receipt-Notes', encodeURIComponent('Clave rastreo 999888'))
        .send(Buffer.from(VALID_PNG));
      expect(receiptUploadRes.status).toBe(200);
      expect(receiptUploadRes.body.data.invoice.paymentStatus).toBe('PAID');
      expect(receiptUploadRes.body.data.canUploadPaymentReceipt).toBe(false);

      const receiptFileRes = await request(app).get(
        `/api/v1/orders/${orderSi.id}/technician-invoice/payment-receipt/file`,
      );
      expect(receiptFileRes.status).toBe(200);
      expect(receiptFileRes.headers['content-type']).toMatch(/image\/png/);
      expect(Buffer.from(receiptFileRes.body).equals(Buffer.from(VALID_PNG))).toBe(true);

      const duplicateReceiptRes = await request(app)
        .put(`/api/v1/orders/${orderSi.id}/technician-invoice/payment-receipt`)
        .set('Content-Type', 'image/png')
        .send(Buffer.from(VALID_PNG));
      expect(duplicateReceiptRes.status).toBe(409);
      expect(duplicateReceiptRes.body.error.code).toBe('PAYMENT_RECEIPT_ALREADY_UPLOADED');

      const paidList = await ordersService.listOrders(
        { id: adminUserId, role: 'ADMIN' },
        { technicianInvoiceFilter: 'PAID', search: `TST-${runTag}` },
      );
      expect(paidList.data).toHaveLength(1);
      expect(paidList.data[0]!.id).toBe(orderSi.id);
      expect(
        'technicianInvoiceBadge' in paidList.data[0]! && paidList.data[0]!.technicianInvoiceBadge,
      ).toBe('PAID');

      const reminderAfterPaid = await invoiceService.processDailyPaymentReminders(
        new Date('2026-12-30T16:05:00.000Z'),
      );
      expect(reminderAfterPaid.sent).toBe(0);
    });
  },
);
