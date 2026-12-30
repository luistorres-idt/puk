import { describe, expect, it, vi } from 'vitest';
import { OrderStatus, Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { OrdersQueryService, resolveTechnicianInvoiceBadge } from './orders-query.service.js';

function createService() {
  const prisma = {
    order: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
    },
    user: { findUnique: vi.fn() },
    sharedTechnicianAccess: { findUnique: vi.fn() },
    auditLog: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { prisma, service: new OrdersQueryService(prisma as unknown as PrismaClient) };
}

describe('OrdersQueryService', () => {
  it('does not query orders for a technician without an assigned account', async () => {
    const { prisma, service } = createService();
    prisma.sharedTechnicianAccess.findUnique.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.listOrders({ id: 'user-1', role: 'TECHNICIAN' }, {})).resolves.toEqual({
      data: [],
      pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 },
    });
    expect(prisma.order.findMany).not.toHaveBeenCalled();
    expect(prisma.order.count).not.toHaveBeenCalled();
  });

  it('does not query an ineligible status for a shared technician', async () => {
    const { prisma, service } = createService();
    prisma.sharedTechnicianAccess.findUnique.mockResolvedValue({ userId: 'shared', orderId: null });

    await expect(
      service.listOrders({ id: 'shared', role: 'TECHNICIAN' }, { status: OrderStatus.DRAFT }),
    ).resolves.toMatchObject({ data: [], pagination: { total: 0 } });
    expect(prisma.order.findMany).not.toHaveBeenCalled();
  });

  it.each([
    { role: 'ADMIN' as const, id: 'admin' },
    { role: 'TECHNICIAN' as const, id: 'individual' },
    { role: 'TECHNICIAN' as const, id: 'shared' },
  ])('selects only list fields for $id', async (actor) => {
    const { prisma, service } = createService();
    prisma.sharedTechnicianAccess.findUnique.mockResolvedValue({
      userId: 'shared',
      orderId: null,
    });
    prisma.user.findUnique.mockResolvedValue({ technicianId: 'tech-1' });

    await service.listOrders(actor, {});

    expect(prisma.order.findMany).toHaveBeenCalledWith({
      where:
        actor.id === 'admin'
          ? {}
          : actor.id === 'shared'
            ? {
                technicianId: { not: null },
                status: { in: ['ASSIGNED', 'IN_PROGRESS', 'REQUIRES_CORRECTION'] },
              }
            : { technicianId: 'tech-1' },
      orderBy: { scheduledAt: 'desc' },
      skip: 0,
      take: 25,
      select:
        actor.id === 'admin'
          ? {
              id: true,
              folio: true,
              status: true,
              serviceType: true,
              clientNameSnapshot: true,
              scheduledAt: true,
              failedAppointmentResolution: true,
              technician: { select: { id: true, name: true, issuesInvoice: true } },
              rescheduledOrder: { select: { id: true, folio: true, status: true } },
              _count: { select: { units: true } },
              completedAt: true,
              pricingTotal: true,
              pricingVersion: true,
              technicianInvoice: {
                select: {
                  validationStatus: true,
                  emailStatus: true,
                  paymentStatus: true,
                  expectedPricingVersion: true,
                },
              },
              nonInvoicingPayoutItem: {
                select: {
                  batch: {
                    select: {
                      emailStatus: true,
                    },
                  },
                },
              },
            }
          : {
              id: true,
              folio: true,
              status: true,
              serviceType: true,
              clientNameSnapshot: true,
              scheduledAt: true,
              failedAppointmentResolution: true,
              technician: { select: { id: true, name: true } },
              rescheduledOrder: { select: { id: true, folio: true, status: true } },
              _count: { select: { units: true } },
            },
    });
  });

  it('computes technician invoice badges only for eligible orders and exposes them only to ADMIN', async () => {
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1500.00'),
        pricingVersion: 1,
        technicianInvoice: {
          validationStatus: 'VALIDATED',
          emailStatus: 'SENT',
          paymentStatus: 'PENDING_PAYMENT',
          expectedPricingVersion: 1,
        },
      }),
    ).toBe('AWAITING_PAYMENT');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1500.00'),
        pricingVersion: 1,
        technicianInvoice: {
          validationStatus: 'VALIDATED',
          emailStatus: 'SENT',
          paymentStatus: 'PAID',
          expectedPricingVersion: 1,
        },
      }),
    ).toBe('PAID');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1500.00'),
        pricingVersion: 1,
        technicianInvoice: null,
        technician: { issuesInvoice: false },
        completedAt: new Date('2026-12-20T00:00:00.000Z'),
      }),
    ).toBe('CONSOLIDATED_PENDING');
    expect(
      resolveTechnicianInvoiceBadge(
        {
          status: OrderStatus.COMPLETED,
          pricingTotal: new Prisma.Decimal('1500.00'),
          pricingVersion: 1,
          technicianInvoice: null,
          technician: { issuesInvoice: false },
          completedAt: new Date('2026-11-01T00:00:00.000Z'),
        },
        new Date('2026-12-01T00:00:00.000Z'),
      ),
    ).toBeNull();
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1500.00'),
        pricingVersion: 1,
        technicianInvoice: null,
        technician: { issuesInvoice: false },
        nonInvoicingPayoutItem: { batch: { emailStatus: 'SENT' } },
      }),
    ).toBe('CONSOLIDATED_SENT');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.DRAFT,
        pricingTotal: new Prisma.Decimal('1000.00'),
        pricingVersion: 1,
        technicianInvoice: null,
      }),
    ).toBeNull();
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.FAILED_APPOINTMENT,
        pricingTotal: new Prisma.Decimal('0.00'),
        pricingVersion: 1,
        technicianInvoice: null,
      }),
    ).toBeNull();
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1000.00'),
        pricingVersion: 1,
        technicianInvoice: null,
      }),
    ).toBe('MISSING');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.FAILED_APPOINTMENT,
        pricingTotal: new Prisma.Decimal('250.00'),
        pricingVersion: 1,
        technicianInvoice: {
          validationStatus: 'PENDING_REVIEW',
          emailStatus: 'NOT_SENT',
          paymentStatus: 'PENDING_PAYMENT',
          expectedPricingVersion: null,
        },
      }),
    ).toBe('PENDING_REVIEW');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1000.00'),
        pricingVersion: 1,
        technicianInvoice: {
          validationStatus: 'MISMATCH',
          emailStatus: 'NOT_SENT',
          paymentStatus: 'PENDING_PAYMENT',
          expectedPricingVersion: 1,
        },
      }),
    ).toBe('MISMATCH');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1000.00'),
        pricingVersion: 2,
        technicianInvoice: {
          validationStatus: 'VALIDATED',
          emailStatus: 'NOT_SENT',
          paymentStatus: 'PENDING_PAYMENT',
          expectedPricingVersion: 1,
        },
      }),
    ).toBe('STALE');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1000.00'),
        pricingVersion: 1,
        technicianInvoice: {
          validationStatus: 'VALIDATED',
          emailStatus: 'NOT_SENT',
          paymentStatus: 'PENDING_PAYMENT',
          expectedPricingVersion: 1,
        },
      }),
    ).toBe('VALIDATED');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1000.00'),
        pricingVersion: 1,
        technicianInvoice: {
          validationStatus: 'VALIDATED',
          emailStatus: 'FAILED',
          paymentStatus: 'PENDING_PAYMENT',
          expectedPricingVersion: 1,
        },
      }),
    ).toBe('FAILED');
    expect(
      resolveTechnicianInvoiceBadge({
        status: OrderStatus.COMPLETED,
        pricingTotal: new Prisma.Decimal('1000.00'),
        pricingVersion: 1,
        technicianInvoice: {
          validationStatus: 'VALIDATED',
          emailStatus: 'SENT',
          paymentStatus: 'PENDING_PAYMENT',
          expectedPricingVersion: 1,
        },
      }),
    ).toBe('AWAITING_PAYMENT');

    const { prisma, service } = createService();
    prisma.order.count.mockResolvedValue(1);
    prisma.order.findMany.mockResolvedValueOnce([
      {
        id: 'order-1',
        folio: 'OS-100',
        status: OrderStatus.COMPLETED,
        serviceType: 'INSTALLATION',
        clientNameSnapshot: 'Cliente Demo',
        scheduledAt: new Date('2026-12-23T12:00:00.000Z'),
        failedAppointmentResolution: null,
        technician: { id: 'tech-1', name: 'Juan' },
        rescheduledOrder: null,
        _count: { units: 1 },
        pricingTotal: new Prisma.Decimal('1000.00'),
        pricingVersion: 1,
        technicianInvoice: null,
      },
    ]);

    const adminResult = await service.listOrders({ id: 'admin', role: 'ADMIN' }, {});
    expect(adminResult.data[0]).toMatchObject({ technicianInvoiceBadge: 'MISSING' });
    expect(adminResult.data[0]).not.toHaveProperty('pricingTotal');
    expect(adminResult.data[0]).not.toHaveProperty('pricingVersion');
    expect(adminResult.data[0]).not.toHaveProperty('technicianInvoice');

    prisma.sharedTechnicianAccess.findUnique.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue({ technicianId: 'tech-1' });
    prisma.order.findMany.mockResolvedValueOnce([
      {
        id: 'order-1',
        folio: 'OS-100',
        status: OrderStatus.COMPLETED,
        serviceType: 'INSTALLATION',
        clientNameSnapshot: 'Cliente Demo',
        scheduledAt: new Date('2026-12-23T12:00:00.000Z'),
        failedAppointmentResolution: null,
        technician: { id: 'tech-1', name: 'Juan' },
        rescheduledOrder: null,
        _count: { units: 1 },
      },
    ]);

    const techResult = await service.listOrders({ id: 'tech-user', role: 'TECHNICIAN' }, {});
    expect(techResult.data[0]).not.toHaveProperty('technicianInvoiceBadge');
  });

  it('applies technicianInvoiceFilter only for ADMIN and ignores it for TECHNICIAN', async () => {
    const { prisma, service } = createService();

    await service.listOrders({ id: 'admin', role: 'ADMIN' }, { technicianInvoiceFilter: 'MISSING' });
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              status: { in: [OrderStatus.COMPLETED, OrderStatus.FAILED_APPOINTMENT] },
              pricingTotal: { gt: 0 },
              technicianInvoice: { is: null },
              nonInvoicingPayoutItem: { is: null },
              technician: { is: { issuesInvoice: true } },
            },
          ],
        },
      }),
    );

    await service.listOrders(
      { id: 'admin', role: 'ADMIN' },
      { technicianInvoiceFilter: 'CONSOLIDATED_PENDING' },
    );
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              status: { in: [OrderStatus.COMPLETED, OrderStatus.FAILED_APPOINTMENT] },
              pricingTotal: { gt: 0 },
              technicianInvoice: { is: null },
              technician: { is: { issuesInvoice: false } },
              OR: [
                { nonInvoicingPayoutItem: { is: null } },
                { nonInvoicingPayoutItem: { is: { batch: { emailStatus: { not: 'SENT' } } } } },
              ],
            },
          ],
        },
      }),
    );

    await service.listOrders(
      { id: 'admin', role: 'ADMIN' },
      { technicianInvoiceFilter: 'AWAITING_PAYMENT' },
    );
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              technicianInvoice: { is: { emailStatus: 'SENT', paymentStatus: 'PENDING_PAYMENT' } },
            },
          ],
        },
      }),
    );

    await service.listOrders({ id: 'admin', role: 'ADMIN' }, { technicianInvoiceFilter: 'PAID' });
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              technicianInvoice: { is: { emailStatus: 'SENT', paymentStatus: 'PAID' } },
            },
          ],
        },
      }),
    );

    await service.listOrders(
      { id: 'admin', role: 'ADMIN' },
      { technicianInvoiceFilter: 'CONSOLIDATED_SENT' },
    );
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              nonInvoicingPayoutItem: { is: { batch: { emailStatus: 'SENT' } } },
            },
          ],
        },
      }),
    );

    await service.listOrders(
      { id: 'admin', role: 'ADMIN' },
      { technicianInvoiceFilter: 'IN_PROGRESS' },
    );
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              status: { in: [OrderStatus.COMPLETED, OrderStatus.FAILED_APPOINTMENT] },
              pricingTotal: { gt: 0 },
              technicianInvoice: { is: { emailStatus: { not: 'SENT' } } },
            },
          ],
        },
      }),
    );

    await service.listOrders({ id: 'admin', role: 'ADMIN' }, { technicianInvoiceFilter: 'SENT' });
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              technicianInvoice: { is: { emailStatus: 'SENT' } },
            },
          ],
        },
      }),
    );

    prisma.sharedTechnicianAccess.findUnique.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue({ technicianId: 'tech-1' });
    await service.listOrders(
      { id: 'tech-user', role: 'TECHNICIAN' },
      { technicianInvoiceFilter: 'MISSING' },
    );
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { technicianId: 'tech-1' },
      }),
    );
  });

  it('restricts administrative detail before loading an order', async () => {
    const { prisma, service } = createService();

    await expect(
      service.getOrderById('order-1', { id: 'user-1', role: 'TECHNICIAN' }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(prisma.order.findUnique).not.toHaveBeenCalled();
  });

  it('checks that an order exists before reading its audit log', async () => {
    const { prisma, service } = createService();
    prisma.order.findUnique.mockResolvedValue(null);

    await expect(service.getOrderAuditLogs('missing')).rejects.toMatchObject({
      status: 404,
      code: 'ORDER_NOT_FOUND',
    });
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });
});

describe('order query pagination and date guard', () => {
  const actor = { id: 'admin-1', role: 'ADMIN' as const };
  it('uses page 1 and pageSize 25 defaults', async () => {
    const { prisma, service } = createService();
    const result = await service.listOrders(actor, {});
    expect(result.pagination).toEqual({ page: 1, pageSize: 25, total: 0, totalPages: 0 });
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 25 }),
    );
  });
  it.each([
    { page: 0 },
    { page: -1 },
    { page: 1.5 },
    { page: NaN },
    { page: Infinity },
    { page: Number.MAX_SAFE_INTEGER + 1 },
    { pageSize: 0 },
    { pageSize: 101 },
    { pageSize: 1.5 },
    { pageSize: NaN },
    { page: Number.MAX_SAFE_INTEGER, pageSize: 100 },
    { page: Number.MAX_SAFE_INTEGER },
    { page: 4294967297, pageSize: 1 },
    { page: 42949674, pageSize: 100 },
    { page: 171798693 },
    { page: Number.MAX_SAFE_INTEGER, pageSize: 1 },
    { from: '2026-02-30' },
    { to: 'not-a-date' },
    { from: '2026-01-02', to: '2026-01-01' },
  ])('rejects invalid decoded query %# before Prisma', async (query) => {
    const { prisma, service } = createService();
    await expect(service.listOrders(actor, query)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(prisma.order.count).not.toHaveBeenCalled();
    expect(prisma.order.findMany).not.toHaveBeenCalled();
  });
  it.each([
    { query: { from: '2024-02-29' }, expected: { gte: new Date('2024-02-29T00:00:00.000Z') } },
    { query: { to: '2026-01-01' }, expected: { lte: new Date('2026-01-01T00:00:00.000Z') } },
    {
      query: { from: '2026-01-01', to: '2026-01-01' },
      expected: {
        gte: new Date('2026-01-01T00:00:00.000Z'),
        lte: new Date('2026-01-01T00:00:00.000Z'),
      },
    },
    {
      query: { from: '2026-01-01T00:00:00-07:00', to: '2026-01-01T07:00:00Z' },
      expected: {
        gte: new Date('2026-01-01T07:00:00.000Z'),
        lte: new Date('2026-01-01T07:00:00.000Z'),
      },
    },
  ])('builds inclusive filters at the exact parsed instant %#', async ({ query, expected }) => {
    const { prisma, service } = createService();
    await service.listOrders(actor, query);
    expect(prisma.order.count).toHaveBeenCalledExactlyOnceWith({
      where: { scheduledAt: expected },
    });
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { scheduledAt: expected } }),
    );
  });
  it('passes valid pagination without clamping', async () => {
    const { prisma, service } = createService();
    await service.listOrders(actor, { page: 2, pageSize: 100 });
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 100, take: 100 }),
    );
  });
  it('passes the verified maximum offset intact without an Int32 cap', async () => {
    const { prisma, service } = createService();
    await service.listOrders(actor, { page: 4294967296, pageSize: 1 });
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 4294967295, take: 1 }),
    );
  });
});
