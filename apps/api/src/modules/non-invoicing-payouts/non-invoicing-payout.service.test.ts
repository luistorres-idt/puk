import { describe, expect, it, vi } from 'vitest';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { ReportMailPort } from '../../integrations/gmail/gmail.client.js';
import type { TechnicalReportSyncScheduleService } from '../orders/index.js';
import { NonInvoicingPayoutService } from './non-invoicing-payout.service.js';

function createScheduleMock(overrides: Record<string, unknown> = {}) {
  return {
    getConfig: vi.fn().mockResolvedValue({
      adminRecipientEmail: 'admin@example.com',
      consolidatedRecipientEmail: null,
      cutoffWeekday: 2,
      syncWeekday: 3,
      syncTime: '17:00',
      timeZone: 'America/Hermosillo',
      nonInvoicingPayoutLimit: 5000,
      nonInvoicingPayoutEnabledFrom: '2026-12-01T00:00:00.000Z',
      nextSyncAt: new Date('2026-12-30T23:59:00.000Z'),
      updatedAt: null,
      ...overrides,
    }),
  } as unknown as TechnicalReportSyncScheduleService;
}

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    folio: 'ORD-001',
    status: 'COMPLETED',
    serviceType: 'INSTALLATION',
    clientNameSnapshot: 'Cliente Uno',
    completedAt: new Date('2026-12-20T15:00:00.000Z'),
    scheduledAt: new Date('2026-12-20T14:00:00.000Z'),
    pricingVersion: 1,
    pricingTotal: new Prisma.Decimal('3000.00'),
    technicianId: '22222222-2222-4222-8222-222222222222',
    technician: {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Carlos Pérez',
      invoice: 'No',
    },
    ...overrides,
  };
}

function createPrismaMock(orders: unknown[]) {
  let createdBatch: Record<string, unknown> | null = null;
  const auditLogs: unknown[] = [];

  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    order: {
      findMany: vi.fn().mockResolvedValue(orders),
    },
    nonInvoicingPayoutBatch: {
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { cutoffKey?: string } }) => {
        if (where.cutoffKey && createdBatch?.cutoffKey === where.cutoffKey) return createdBatch;
        return null;
      }),
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        const itemsCreate = (data.items as { create: Array<Record<string, unknown>> }).create;
        createdBatch = {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          batchCode: data.batchCode,
          triggerType: data.triggerType,
          cutoffKey: data.cutoffKey ?? null,
          cutoffWindowEnd: data.cutoffWindowEnd ?? null,
          thresholdLimitSnapshot: data.thresholdLimitSnapshot ?? null,
          totalAmount: data.totalAmount,
          ordersCount: data.ordersCount,
          techniciansCount: data.techniciansCount,
          emailStatus: data.emailStatus,
          recipientEmail: data.recipientEmail,
          sentAt: null,
          lastMessageId: null,
          lastErrorMessage: null,
          triggeredById: data.triggeredById ?? null,
          triggeredBy: null,
          createdAt: new Date('2026-12-29T15:00:00.000Z'),
          items: itemsCreate.map((item, idx) => ({
            id: `bbbbbbbb-bbbb-4bbb-8bbb-00000000000${idx}`,
            ...item,
          })),
        };
        return createdBatch;
      }),
    },
    auditLog: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => {
        auditLogs.push(data);
        return data;
      }),
    },
  };

  const prisma = {
    $transaction: vi.fn().mockImplementation(async (fn: (client: typeof tx) => unknown) => fn(tx)),
    order: {
      findMany: vi.fn().mockResolvedValue(orders),
    },
    nonInvoicingPayoutBatch: {
      findUnique: vi.fn().mockImplementation(async () => createdBatch),
      findMany: vi.fn().mockImplementation(async () => (createdBatch ? [createdBatch] : [])),
      update: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        createdBatch = { ...createdBatch, ...data };
        return createdBatch;
      }),
    },
    auditLog: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => {
        auditLogs.push(data);
        return data;
      }),
    },
    _tx: tx,
    _auditLogs: auditLogs,
    _getBatch: () => createdBatch,
  };

  return prisma;
}

describe('NonInvoicingPayoutService', () => {
  it('computes summary strictly from unbatched non-invoicing orders without IVA', async () => {
    const orders = [
      makeOrder({ pricingTotal: new Prisma.Decimal('3200.50') }),
      makeOrder({
        id: '33333333-3333-4333-8333-333333333333',
        folio: 'ORD-002',
        pricingTotal: new Prisma.Decimal('1800.00'),
        technicianId: '44444444-4444-4444-8444-444444444444',
        technician: {
          id: '44444444-4444-4444-8444-444444444444',
          name: 'Luis Díaz',
          invoice: 'Esquema',
        },
      }),
    ];
    const prisma = createPrismaMock(orders);
    const sender = { send: vi.fn() } as unknown as ReportMailPort;
    const service = new NonInvoicingPayoutService(
      prisma as unknown as PrismaClient,
      createScheduleMock(),
      sender,
    );

    const summary = await service.getSummary();
    expect(summary.pendingTotalAmount).toBe('5000.50');
    expect(summary.pendingOrdersCount).toBe(2);
    expect(summary.pendingTechniciansCount).toBe(2);
    expect(summary.thresholdReached).toBe(true);
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          technician: { is: { issuesInvoice: false } },
          nonInvoicingPayoutItem: { is: null },
          technicianInvoice: { is: null },
        }),
      }),
    );
  });

  it('does not trigger a threshold batch when below the configured limit', async () => {
    const prisma = createPrismaMock([makeOrder({ pricingTotal: new Prisma.Decimal('4999.99') })]);
    const sender = { send: vi.fn() } as unknown as ReportMailPort;
    const service = new NonInvoicingPayoutService(
      prisma as unknown as PrismaClient,
      createScheduleMock({ nonInvoicingPayoutLimit: 5000 }),
      sender,
    );

    const result = await service.evaluateThresholdDispatch();
    expect(result).toBeNull();
    expect(prisma._tx.nonInvoicingPayoutBatch.create).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('triggers a THRESHOLD_LIMIT batch when total reaches limit and labels email clearly', async () => {
    const prisma = createPrismaMock([
      makeOrder({ pricingTotal: new Prisma.Decimal('3000.00') }),
      makeOrder({
        id: '33333333-3333-4333-8333-333333333333',
        folio: 'ORD-002',
        pricingTotal: new Prisma.Decimal('2000.00'),
      }),
    ]);
    const send = vi.fn().mockResolvedValue({ messageId: 'gmail-msg-1' });
    const service = new NonInvoicingPayoutService(
      prisma as unknown as PrismaClient,
      createScheduleMock({ nonInvoicingPayoutLimit: 5000 }),
      { send },
    );

    const result = await service.evaluateThresholdDispatch(new Date('2026-12-29T15:00:00.000Z'));
    expect(result?.status).toBe('SENT');
    expect(result?.batch?.triggerType).toBe('THRESHOLD_LIMIT');
    expect(result?.batch?.totalAmount).toBe('5000.00');
    expect(prisma._tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    const mail = send.mock.calls[0]![0];
    expect(mail.subject).toContain('Cuenta por límite $5000.00');
    expect(mail.text).toContain('TIPO DE CUENTA: CUENTA POR LÍMITE');
    expect(mail.text).toContain('se reinicia a $0.00 MXN');
    expect(mail.attachment.fileName).toMatch(/^Cuenta_Limite_CXP-LIM-/);
    expect(mail.attachment.content.byteLength).toBeGreaterThan(0);
  });

  it('processes scheduled CUTOFF_SCHEDULE batch with remaining orders and skips duplicate runs', async () => {
    const prisma = createPrismaMock([makeOrder({ pricingTotal: new Prisma.Decimal('1200.00') })]);
    const send = vi.fn().mockResolvedValue({ messageId: 'gmail-cutoff-1' });
    // Wednesday 2026-12-30 18:00 America/Hermosillo (UTC-7 -> 2026-12-31T01:00:00Z), after Tue 23:59:59 cutoff & Wed 17:00 sync
    const afterSync = new Date('2026-12-31T01:00:00.000Z');
    const service = new NonInvoicingPayoutService(
      prisma as unknown as PrismaClient,
      createScheduleMock({
        cutoffWeekday: 2,
        syncWeekday: 3,
        syncTime: '17:00',
        timeZone: 'America/Hermosillo',
      }),
      { send },
    );

    const first = await service.processScheduledCutoffDispatch(afterSync);
    expect(first?.status).toBe('SENT');
    expect(first?.batch?.triggerType).toBe('CUTOFF_SCHEDULE');
    const mail = send.mock.calls[0]![0];
    expect(mail.subject).toContain('Cuenta de corte');
    expect(mail.subject).toContain('(1 orden · ');
    expect(mail.text).toContain('TIPO DE CUENTA: CUENTA DE CORTE');
    expect(mail.attachment.fileName).toMatch(/^Cuenta_Corte_CXP-CORTE-/);

    // Second run for the same cutoff window must be skipped by idempotency check
    const second = await service.processScheduledCutoffDispatch(afterSync);
    expect(second).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not send email on cutoff day when there are no remaining orders', async () => {
    const prisma = createPrismaMock([]);
    const send = vi.fn();
    const afterSync = new Date('2026-12-31T01:00:00.000Z');
    const service = new NonInvoicingPayoutService(
      prisma as unknown as PrismaClient,
      createScheduleMock(),
      { send },
    );

    const result = await service.processScheduledCutoffDispatch(afterSync);
    expect(result).toEqual({ status: 'NO_ORDERS' });
    expect(send).not.toHaveBeenCalled();
    expect(prisma._tx.nonInvoicingPayoutBatch.create).not.toHaveBeenCalled();
  });

  it('marks batch FAILED when Gmail fails and supports retryFailedBatch', async () => {
    const prisma = createPrismaMock([makeOrder({ pricingTotal: new Prisma.Decimal('6000.00') })]);
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('Gmail timeout'))
      .mockResolvedValueOnce({ messageId: 'gmail-retry-ok' });
    const service = new NonInvoicingPayoutService(
      prisma as unknown as PrismaClient,
      createScheduleMock({ nonInvoicingPayoutLimit: 5000 }),
      { send },
    );

    const failed = await service.evaluateThresholdDispatch();
    expect(failed?.status).toBe('FAILED');
    expect(failed?.batch?.emailStatus).toBe('FAILED');

    const retried = await service.retryFailedBatch(
      '99999999-9999-4999-8999-999999999999',
      failed!.batch!.id,
    );
    expect(retried.status).toBe('SENT');
    expect(retried.batch?.emailStatus).toBe('SENT');
    expect(send).toHaveBeenCalledTimes(2);
  });
});
