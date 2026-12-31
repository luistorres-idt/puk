import {
  OrderAdministrationDetailSchema,
  OrderExecutionDetailSchema,
  MAX_ORDER_QUERY_OFFSET,
  parseOrderQueryDate,
  type OrderAdministrationDetail,
  type OrderExecutionDetail,
  type OrderListQuery,
  type TechnicianInvoiceBadgeStatus,
} from '@puk/contracts';
import * as v from 'valibot';
import {
  assertOrderAccess,
  getSharedAccess,
  isSharedAccessStatus,
} from '../../auth/order-access-policy.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { OrderStatus, Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../shared/errors.js';
import {
  administrationOrderSelect,
  executionOrderSelect,
  mapAdministrationOrder,
  mapExecutionOrder,
} from './order-read-models.js';

const SHARED_LIST_STATUSES = [
  OrderStatus.ASSIGNED,
  OrderStatus.IN_PROGRESS,
  OrderStatus.REQUIRES_CORRECTION,
] as const;

const orderListSelect = {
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
} satisfies Prisma.OrderSelect;

const adminOrderListSelect = {
  ...orderListSelect,
  completedAt: true,
  pricingTotal: true,
  pricingVersion: true,
  technician: { select: { id: true, name: true, issuesInvoice: true } },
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
} satisfies Prisma.OrderSelect;

type AdminOrderListRow = Prisma.OrderGetPayload<{ select: typeof adminOrderListSelect }>;

export function resolveTechnicianInvoiceBadge(
  order: Pick<
    AdminOrderListRow,
    'status' | 'pricingTotal' | 'pricingVersion' | 'technicianInvoice'
  > & {
    completedAt?: Date | null;
    scheduledAt?: Date | null;
    technician?: { issuesInvoice?: boolean } | null;
    nonInvoicingPayoutItem?: { batch: { emailStatus: string } } | null;
  },
  enabledFrom: Date | null = null,
): TechnicianInvoiceBadgeStatus | null {
  if (order.status !== OrderStatus.COMPLETED && order.status !== OrderStatus.FAILED_APPOINTMENT) {
    return null;
  }
  if (
    order.pricingTotal === null ||
    order.pricingTotal === undefined ||
    !new Prisma.Decimal(order.pricingTotal).greaterThan(0)
  ) {
    return null;
  }
  const payoutItem = order.nonInvoicingPayoutItem;
  if (payoutItem) {
    if (payoutItem.batch.emailStatus === 'SENT') {
      return 'CONSOLIDATED_SENT';
    }
    if (payoutItem.batch.emailStatus === 'FAILED') {
      return 'CONSOLIDATED_FAILED';
    }
    return 'CONSOLIDATED_PENDING';
  }
  const invoice = order.technicianInvoice;
  if (invoice) {
    if (invoice.emailStatus === 'SENT') {
      return invoice.paymentStatus === 'PAID' ? 'PAID' : 'AWAITING_PAYMENT';
    }
    if (invoice.emailStatus === 'FAILED') {
      return 'FAILED';
    }
    if (
      invoice.validationStatus === 'VALIDATED' &&
      invoice.expectedPricingVersion !== null &&
      invoice.expectedPricingVersion !== (order.pricingVersion ?? 1)
    ) {
      return 'STALE';
    }
    if (invoice.validationStatus === 'VALIDATED') {
      return 'VALIDATED';
    }
    if (invoice.validationStatus === 'MISMATCH') {
      return 'MISMATCH';
    }
    return 'PENDING_REVIEW';
  }
  if (order.technician && order.technician.issuesInvoice === false) {
    const effectiveDate = order.completedAt ?? order.scheduledAt;
    if (enabledFrom && effectiveDate && effectiveDate.getTime() < enabledFrom.getTime()) {
      return null;
    }
    return 'CONSOLIDATED_PENDING';
  }
  return 'MISSING';
}

export class OrdersQueryService {
  public constructor(private readonly prisma: PrismaClient) {}

  public async listOrders(
    actor: { id: string; role: 'ADMIN' | 'TECHNICIAN' },
    query: OrderListQuery,
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const skip = (page - 1) * pageSize;
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100 ||
      !Number.isSafeInteger(skip) ||
      skip < 0 ||
      skip > MAX_ORDER_QUERY_OFFSET
    ) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid pagination parameters.');
    }
    const from = query.from === undefined ? undefined : parseOrderQueryDate(query.from);
    const to = query.to === undefined ? undefined : parseOrderQueryDate(query.to);
    if (
      (query.from !== undefined && from === undefined) ||
      (query.to !== undefined && to === undefined) ||
      (from !== undefined && to !== undefined && from.getTime() > to.getTime())
    ) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid scheduled date range.');
    }

    const where: Prisma.OrderWhereInput = {};
    const filters: Prisma.OrderWhereInput[] = [];
    const emptyPage = {
      data: [],
      pagination: { page, pageSize, total: 0, totalPages: 0 },
    };

    if (actor.role === 'TECHNICIAN') {
      const shared = await getSharedAccess(this.prisma);
      if (shared?.userId === actor.id) {
        if (query.status !== undefined && !isSharedAccessStatus(query.status)) {
          return emptyPage;
        }
        where.technicianId = query.technicianId ? query.technicianId : { not: null };
        where.status = { in: [...SHARED_LIST_STATUSES] };
      } else {
        const user = await this.prisma.user.findUnique({
          where: { id: actor.id },
          select: { technicianId: true },
        });
        if (!user?.technicianId) {
          return emptyPage;
        }
        where.technicianId = user.technicianId;
      }
    } else if (query.technicianId) {
      where.technicianId = query.technicianId;
    }

    if (query.status) {
      where.status = query.status as OrderStatus;
    }
    if (query.serviceType) {
      filters.push({
        OR: [
          { serviceType: query.serviceType },
          { units: { some: { serviceType: query.serviceType } } },
        ],
      });
    }

    if (query.search) {
      const term = query.search.trim();
      filters.push({
        OR: [
          { folio: { contains: term, mode: 'insensitive' } },
          { clientNameSnapshot: { contains: term, mode: 'insensitive' } },
        ],
      });
    }

    let nonInvoicingPayoutEnabledFrom: Date | null = null;
    if (actor.role === 'ADMIN' && this.prisma.technicalReportSyncSchedule?.findUnique) {
      const schedule = await this.prisma.technicalReportSyncSchedule.findUnique({
        where: { id: 'technical-report' },
        select: { nonInvoicingPayoutEnabledFrom: true },
      });
      nonInvoicingPayoutEnabledFrom = schedule?.nonInvoicingPayoutEnabledFrom ?? null;
    }

    if (actor.role === 'ADMIN' && query.technicianInvoiceFilter) {
      if (query.technicianInvoiceFilter === 'MISSING') {
        filters.push({
          status: { in: [OrderStatus.COMPLETED, OrderStatus.FAILED_APPOINTMENT] },
          pricingTotal: { gt: 0 },
          technicianInvoice: { is: null },
          nonInvoicingPayoutItem: { is: null },
          technician: { is: { issuesInvoice: true } },
        });
      } else if (query.technicianInvoiceFilter === 'IN_PROGRESS') {
        filters.push({
          status: { in: [OrderStatus.COMPLETED, OrderStatus.FAILED_APPOINTMENT] },
          pricingTotal: { gt: 0 },
          technicianInvoice: { is: { emailStatus: { not: 'SENT' } } },
        });
      } else if (query.technicianInvoiceFilter === 'SENT') {
        filters.push({
          technicianInvoice: { is: { emailStatus: 'SENT' } },
        });
      } else if (query.technicianInvoiceFilter === 'AWAITING_PAYMENT') {
        filters.push({
          technicianInvoice: { is: { emailStatus: 'SENT', paymentStatus: 'PENDING_PAYMENT' } },
        });
      } else if (query.technicianInvoiceFilter === 'PAID') {
        filters.push({
          technicianInvoice: { is: { emailStatus: 'SENT', paymentStatus: 'PAID' } },
        });
      } else if (query.technicianInvoiceFilter === 'CONSOLIDATED_PENDING') {
        const unbatchedFilter: Prisma.OrderWhereInput = nonInvoicingPayoutEnabledFrom
          ? {
              nonInvoicingPayoutItem: { is: null },
              OR: [
                { completedAt: { gte: nonInvoicingPayoutEnabledFrom } },
                { completedAt: null, scheduledAt: { gte: nonInvoicingPayoutEnabledFrom } },
              ],
            }
          : { nonInvoicingPayoutItem: { is: null } };
        filters.push({
          status: { in: [OrderStatus.COMPLETED, OrderStatus.FAILED_APPOINTMENT] },
          pricingTotal: { gt: 0 },
          technicianInvoice: { is: null },
          technician: { is: { issuesInvoice: false } },
          OR: [
            unbatchedFilter,
            { nonInvoicingPayoutItem: { is: { batch: { emailStatus: { not: 'SENT' } } } } },
          ],
        });
      } else if (query.technicianInvoiceFilter === 'CONSOLIDATED_SENT') {
        filters.push({
          nonInvoicingPayoutItem: { is: { batch: { emailStatus: 'SENT' } } },
        });
      }
    }

    if (from !== undefined || to !== undefined) {
      where.scheduledAt = {};
      if (from !== undefined) where.scheduledAt.gte = from;
      if (to !== undefined) where.scheduledAt.lte = to;
    }

    if (filters.length > 0) {
      where.AND = filters;
    }

    const orderBy: Prisma.OrderOrderByWithRelationInput = {};
    const sortField = query.sortBy ?? 'scheduledAt';
    const sortDirection = query.sortOrder ?? 'desc';
    orderBy[sortField] = sortDirection;

    const pagination = {
      page,
      pageSize,
      total: 0,
      totalPages: 0,
    };

    if (actor.role === 'ADMIN') {
      const [total, orders] = await Promise.all([
        this.prisma.order.count({ where }),
        this.prisma.order.findMany({
          where,
          orderBy,
          skip,
          take: pageSize,
          select: adminOrderListSelect,
        }),
      ]);

      return {
        data: orders.map((order) => ({
          id: order.id,
          folio: order.folio,
          status: order.status,
          serviceType: order.serviceType,
          clientNameSnapshot: order.clientNameSnapshot,
          scheduledAt: order.scheduledAt,
          failedAppointmentResolution: order.failedAppointmentResolution,
          technician: order.technician,
          rescheduledOrder: order.rescheduledOrder,
          _count: order._count,
          technicianInvoiceBadge: resolveTechnicianInvoiceBadge(
            order,
            nonInvoicingPayoutEnabledFrom,
          ),
        })),
        pagination: {
          ...pagination,
          total,
          totalPages: Math.ceil(total / pageSize),
        },
      };
    }

    const [total, orders] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy,
        skip,
        take: pageSize,
        select: orderListSelect,
      }),
    ]);

    return {
      data: orders,
      pagination: {
        ...pagination,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  }

  public async getOrderById(
    orderId: string,
    actor: { id: string; role: 'ADMIN' | 'TECHNICIAN' },
  ): Promise<OrderAdministrationDetail> {
    if (actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'No tienes acceso al detalle administrativo');
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: administrationOrderSelect,
    });

    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Orden no encontrada');
    }

    return v.parse(OrderAdministrationDetailSchema, mapAdministrationOrder(order));
  }

  public async getOrderExecutionById(
    orderId: string,
    actor: { id: string; role: 'ADMIN' | 'TECHNICIAN' },
  ): Promise<OrderExecutionDetail> {
    await assertOrderAccess(this.prisma, actor, orderId, 'No tienes acceso a esta orden');

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: executionOrderSelect,
    });
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Orden no encontrada');
    }

    return v.parse(OrderExecutionDetailSchema, mapExecutionOrder(order));
  }

  public async getOrderAuditLogs(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Orden no encontrada');
    }
    return this.prisma.auditLog.findMany({
      where: { entityId: orderId },
      orderBy: { createdAt: 'desc' },
      include: { actor: { select: { id: true, name: true, email: true } } },
    });
  }
}
