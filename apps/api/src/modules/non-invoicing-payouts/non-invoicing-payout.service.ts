import { randomBytes } from 'node:crypto';
import {
  formatOrderServiceType,
  type DispatchNonInvoicingPayoutResult,
  type NonInvoicingPayoutBatchDetail,
  type NonInvoicingPayoutBatchSummary,
  type NonInvoicingPayoutSummary,
  type NonInvoicingPayoutTriggerType,
} from '@puk/contracts';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { ReportMailPort } from '../../integrations/gmail/gmail.client.js';
import { logger } from '../../observability/logger.js';
import { AppError } from '../../shared/errors.js';
import {
  calculateCurrentCutoffWindow,
  calculateTechnicalReportSyncAt,
  type TechnicalReportSyncScheduleService,
} from '../orders/index.js';
import { formatReportDate, getIsoWeek } from '../reports/index.js';
import {
  formatPayoutTriggerLabel,
  formatTechnicianInvoiceClassification,
  generateNonInvoicingPayoutExcel,
} from './non-invoicing-payout.excel.js';

const NON_INVOICING_PAYOUT_LOCK_KEY = 748291045;

const batchSummarySelect = {
  id: true,
  batchCode: true,
  triggerType: true,
  cutoffWindowEnd: true,
  thresholdLimitSnapshot: true,
  totalAmount: true,
  ordersCount: true,
  techniciansCount: true,
  emailStatus: true,
  recipientEmail: true,
  sentAt: true,
  lastMessageId: true,
  lastErrorMessage: true,
  triggeredById: true,
  createdAt: true,
  triggeredBy: { select: { name: true } },
} satisfies Prisma.NonInvoicingPayoutBatchSelect;

const batchDetailSelect = {
  ...batchSummarySelect,
  items: {
    select: {
      id: true,
      orderId: true,
      orderFolioSnapshot: true,
      technicianId: true,
      technicianNameSnapshot: true,
      technicianInvoiceSnapshot: true,
      clientNameSnapshot: true,
      serviceTypeSnapshot: true,
      orderCompletedAtSnapshot: true,
      amountSnapshot: true,
    },
    orderBy: [{ technicianNameSnapshot: 'asc' }, { orderFolioSnapshot: 'asc' }],
  },
} satisfies Prisma.NonInvoicingPayoutBatchSelect;

const eligibleOrderSelect = {
  id: true,
  folio: true,
  status: true,
  serviceType: true,
  clientNameSnapshot: true,
  completedAt: true,
  scheduledAt: true,
  pricingVersion: true,
  pricingTotal: true,
  technicianId: true,
  technician: {
    select: {
      id: true,
      name: true,
      invoice: true,
    },
  },
} satisfies Prisma.OrderSelect;

type BatchSummaryRecord = Prisma.NonInvoicingPayoutBatchGetPayload<{
  select: typeof batchSummarySelect;
}>;
type BatchDetailRecord = Prisma.NonInvoicingPayoutBatchGetPayload<{
  select: typeof batchDetailSelect;
}>;
type EligibleOrderRecord = Prisma.OrderGetPayload<{ select: typeof eligibleOrderSelect }>;

function toFixedDecimal(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function toMoneyString(value: Prisma.Decimal | number | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return toFixedDecimal(value).toFixed(2);
}

function generateBatchCode(triggerType: NonInvoicingPayoutTriggerType, reference: Date): string {
  const prefix =
    triggerType === 'THRESHOLD_LIMIT'
      ? 'CXP-LIM'
      : triggerType === 'CUTOFF_SCHEDULE'
        ? 'CXP-CORTE'
        : 'CXP-MAN';
  const ymd = reference.toISOString().slice(0, 10).replaceAll('-', '');
  const suffix = randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${ymd}-${suffix}`;
}

function buildExcelFileName(
  triggerType: NonInvoicingPayoutTriggerType,
  batchCode: string,
): string {
  const label =
    triggerType === 'THRESHOLD_LIMIT'
      ? 'Cuenta_Limite'
      : triggerType === 'CUTOFF_SCHEDULE'
        ? 'Cuenta_Corte'
        : 'Cuenta_Manual';
  return `${label}_${batchCode}.xlsx`;
}

function buildEligiblePendingOrdersWhere(options: {
  enabledFrom: Date | null;
  completedUpTo?: Date;
}): Prisma.OrderWhereInput {
  const base: Prisma.OrderWhereInput = {
    technicianId: { not: null },
    technician: { is: { issuesInvoice: false } },
    status: { in: ['COMPLETED', 'FAILED_APPOINTMENT'] },
    pricingTotal: { gt: 0 },
    nonInvoicingPayoutItem: { is: null },
    technicianInvoice: { is: null },
  };

  if (options.enabledFrom || options.completedUpTo) {
    const dateRange: Prisma.DateTimeFilter = {
      ...(options.enabledFrom ? { gte: options.enabledFrom } : {}),
      ...(options.completedUpTo ? { lte: options.completedUpTo } : {}),
    };
    const nullableDateRange: Prisma.DateTimeNullableFilter = {
      ...(options.enabledFrom ? { gte: options.enabledFrom } : {}),
      ...(options.completedUpTo ? { lte: options.completedUpTo } : {}),
    };
    base.OR = [
      { completedAt: nullableDateRange },
      { completedAt: null, scheduledAt: dateRange },
    ];
  }

  return base;
}

function serializeBatchSummary(batch: BatchSummaryRecord): NonInvoicingPayoutBatchSummary {
  return {
    id: batch.id,
    batchCode: batch.batchCode,
    triggerType: batch.triggerType,
    cutoffWindowEnd: batch.cutoffWindowEnd?.toISOString() ?? null,
    thresholdLimitSnapshot: toMoneyString(batch.thresholdLimitSnapshot),
    totalAmount: toFixedDecimal(batch.totalAmount).toFixed(2),
    ordersCount: batch.ordersCount,
    techniciansCount: batch.techniciansCount,
    emailStatus: batch.emailStatus,
    recipientEmail: batch.recipientEmail,
    sentAt: batch.sentAt?.toISOString() ?? null,
    lastMessageId: batch.lastMessageId,
    lastErrorMessage: batch.lastErrorMessage,
    triggeredById: batch.triggeredById,
    triggeredByName: batch.triggeredBy?.name ?? null,
    createdAt: batch.createdAt.toISOString(),
  };
}

function serializeBatchDetail(batch: BatchDetailRecord): NonInvoicingPayoutBatchDetail {
  return {
    ...serializeBatchSummary(batch),
    items: batch.items.map((item) => ({
      id: item.id,
      orderId: item.orderId,
      orderFolio: item.orderFolioSnapshot,
      technicianId: item.technicianId,
      technicianName: item.technicianNameSnapshot,
      technicianInvoice: item.technicianInvoiceSnapshot,
      clientName: item.clientNameSnapshot,
      serviceType: item.serviceTypeSnapshot,
      orderCompletedAt: item.orderCompletedAtSnapshot?.toISOString() ?? null,
      amount: toFixedDecimal(item.amountSnapshot).toFixed(2),
    })),
  };
}

async function acquireAdvisoryLock(tx: Prisma.TransactionClient): Promise<void> {
  if (typeof tx.$executeRaw === 'function') {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${NON_INVOICING_PAYOUT_LOCK_KEY})`;
  }
}

function computeOrderTotals(orders: ReadonlyArray<EligibleOrderRecord>) {
  let total = new Prisma.Decimal('0.00');
  const techIds = new Set<string>();
  for (const order of orders) {
    total = total.plus(toFixedDecimal(order.pricingTotal ?? 0));
    if (order.technicianId) techIds.add(order.technicianId);
  }
  return {
    total: total.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    techniciansCount: techIds.size,
  };
}

function buildPayoutEmailContent(
  batch: BatchDetailRecord,
  timeZone: string,
): { subject: string; text: string } {
  const totalStr = toFixedDecimal(batch.totalAmount).toFixed(2);
  const thresholdStr = toMoneyString(batch.thresholdLimitSnapshot);
  const triggerLabel = formatPayoutTriggerLabel(batch.triggerType);
  const cutoffDateStr = batch.cutoffWindowEnd
    ? formatReportDate(batch.cutoffWindowEnd, timeZone)
    : formatReportDate(batch.createdAt, timeZone);
  const isoWeek = getIsoWeek(batch.cutoffWindowEnd ?? batch.createdAt, timeZone);

  const orderCountLabel = `${batch.ordersCount} ${batch.ordersCount === 1 ? 'orden' : 'órdenes'}`;

  const subject =
    batch.triggerType === 'THRESHOLD_LIMIT'
      ? `[Cuenta por límite $${thresholdStr ?? '—'}] Pago consolidado técnicos sin factura — $${totalStr} MXN (${orderCountLabel} · ${batch.batchCode})`
      : batch.triggerType === 'CUTOFF_SCHEDULE'
        ? `[Cuenta de corte · Semana ${isoWeek}] Pago consolidado técnicos sin factura — $${totalStr} MXN (${orderCountLabel} · ${batch.batchCode})`
        : `[Cuenta manual] Pago consolidado técnicos sin factura — $${totalStr} MXN (${orderCountLabel} · ${batch.batchCode})`;

  const lines: string[] = [
    `TIPO DE CUENTA: ${triggerLabel.toUpperCase()}`,
    `Folio de lote: ${batch.batchCode}`,
    ...(batch.triggerType === 'THRESHOLD_LIMIT' && thresholdStr
      ? [`Límite configurado: $${thresholdStr} MXN`]
      : []),
    ...(batch.triggerType === 'CUTOFF_SCHEDULE'
      ? [`Fecha de corte: ${cutoffDateStr} (Semana ${isoWeek})`]
      : []),
    `Total de órdenes: ${batch.ordersCount}`,
    `Total de técnicos: ${batch.techniciansCount}`,
    `Total a pagar: $${totalStr} MXN (sin IVA, sin envío DHL)`,
    '',
    'Las órdenes incluidas en este lote quedaron cerradas en la cuenta consolidada; el saldo acumulado se reinicia a $0.00 MXN para futuras órdenes.',
    '',
    'RESUMEN POR TÉCNICO:',
  ];

  const byTech = new Map<
    string,
    { name: string; classification: string; count: number; total: Prisma.Decimal }
  >();
  for (const item of batch.items) {
    const existing = byTech.get(item.technicianId);
    const amount = toFixedDecimal(item.amountSnapshot);
    if (existing) {
      existing.count += 1;
      existing.total = existing.total.plus(amount);
    } else {
      byTech.set(item.technicianId, {
        name: item.technicianNameSnapshot,
        classification: formatTechnicianInvoiceClassification(item.technicianInvoiceSnapshot),
        count: 1,
        total: amount,
      });
    }
  }

  for (const tech of byTech.values()) {
    lines.push(
      `- ${tech.name} (${tech.classification}) | ${tech.count} orden(es) | $${tech.total.toFixed(2)} MXN`,
    );
  }

  lines.push('', 'DETALLE DE ÓRDENES:');
  for (const item of batch.items) {
    const dateStr = item.orderCompletedAtSnapshot
      ? formatReportDate(item.orderCompletedAtSnapshot, timeZone)
      : '—';
    const serviceLabel = formatOrderServiceType(item.serviceTypeSnapshot);
    lines.push(
      `- ${item.orderFolioSnapshot} | ${dateStr} | ${item.technicianNameSnapshot} | ${item.clientNameSnapshot} | ${serviceLabel} | $${toFixedDecimal(item.amountSnapshot).toFixed(2)} MXN`,
    );
  }

  lines.push('', 'Se adjunta el archivo Excel con el resumen por técnico y el detalle completo.');
  return { subject, text: lines.join('\n') };
}

export class NonInvoicingPayoutService {
  public constructor(
    private readonly prisma: PrismaClient,
    private readonly scheduleService: TechnicalReportSyncScheduleService,
    private readonly sender?: ReportMailPort,
  ) {}

  public async getSummary(reference = new Date()): Promise<NonInvoicingPayoutSummary> {
    const config = await this.scheduleService.getConfig(reference);
    const enabledFrom = config.nonInvoicingPayoutEnabledFrom
      ? new Date(config.nonInvoicingPayoutEnabledFrom)
      : null;
    const thresholdDecimal =
      config.nonInvoicingPayoutLimit !== null && config.nonInvoicingPayoutLimit !== undefined
        ? toFixedDecimal(config.nonInvoicingPayoutLimit)
        : null;

    const orders = await this.prisma.order.findMany({
      where: buildEligiblePendingOrdersWhere({ enabledFrom }),
      select: eligibleOrderSelect,
      orderBy: [{ completedAt: 'asc' }, { scheduledAt: 'asc' }],
    });

    const { total, techniciansCount } = computeOrderTotals(orders);
    const byTech = new Map<
      string,
      {
        technicianId: string;
        technicianName: string;
        technicianInvoice: string | null;
        ordersCount: number;
        total: Prisma.Decimal;
      }
    >();

    for (const order of orders) {
      const techId = order.technicianId!;
      const amount = toFixedDecimal(order.pricingTotal ?? 0);
      const existing = byTech.get(techId);
      if (existing) {
        existing.ordersCount += 1;
        existing.total = existing.total.plus(amount);
      } else {
        byTech.set(techId, {
          technicianId: techId,
          technicianName: order.technician?.name ?? 'Técnico',
          technicianInvoice: order.technician?.invoice ?? null,
          ordersCount: 1,
          total: amount,
        });
      }
    }

    const technicians = Array.from(byTech.values())
      .sort((a, b) => b.total.comparedTo(a.total))
      .map((entry) => ({
        technicianId: entry.technicianId,
        technicianName: entry.technicianName,
        technicianInvoice: entry.technicianInvoice,
        ordersCount: entry.ordersCount,
        totalAmount: entry.total.toFixed(2),
      }));

    return {
      pendingTotalAmount: total.toFixed(2),
      pendingOrdersCount: orders.length,
      pendingTechniciansCount: techniciansCount,
      thresholdLimit: thresholdDecimal ? thresholdDecimal.toFixed(2) : null,
      enabledFrom: enabledFrom ? enabledFrom.toISOString() : null,
      thresholdReached:
        thresholdDecimal !== null &&
        thresholdDecimal.greaterThan(0) &&
        total.greaterThanOrEqualTo(thresholdDecimal),
      adminRecipientEmail: config.adminRecipientEmail ?? null,
      emailConfigured: this.sender !== undefined,
      nextCutoffSyncAt: config.nextSyncAt.toISOString(),
      technicians,
      pendingOrders: orders.map((order) => ({
        orderId: order.id,
        folio: order.folio,
        status: order.status,
        serviceType: order.serviceType,
        clientName: order.clientNameSnapshot,
        technicianId: order.technicianId!,
        technicianName: order.technician?.name ?? 'Técnico',
        technicianInvoice: order.technician?.invoice ?? null,
        completedAt: (order.completedAt ?? order.scheduledAt).toISOString(),
        amount: toFixedDecimal(order.pricingTotal ?? 0).toFixed(2),
      })),
    };
  }

  public async listBatches(limit = 50): Promise<NonInvoicingPayoutBatchSummary[]> {
    const batches = await this.prisma.nonInvoicingPayoutBatch.findMany({
      select: batchSummarySelect,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return batches.map(serializeBatchSummary);
  }

  public async getBatchDetail(batchId: string): Promise<NonInvoicingPayoutBatchDetail> {
    const batch = await this.prisma.nonInvoicingPayoutBatch.findUnique({
      where: { id: batchId },
      select: batchDetailSelect,
    });
    if (!batch) {
      throw new AppError(404, 'PAYOUT_BATCH_NOT_FOUND', 'No se encontró la cuenta consolidada.');
    }
    return serializeBatchDetail(batch);
  }

  public async exportBatchExcel(batchId: string): Promise<{ fileName: string; content: Uint8Array }> {
    const batch = await this.prisma.nonInvoicingPayoutBatch.findUnique({
      where: { id: batchId },
      select: batchDetailSelect,
    });
    if (!batch) {
      throw new AppError(404, 'PAYOUT_BATCH_NOT_FOUND', 'No se encontró la cuenta consolidada.');
    }
    const config = await this.scheduleService.getConfig();
    const content = await generateNonInvoicingPayoutExcel({
      batchCode: batch.batchCode,
      triggerType: batch.triggerType,
      thresholdLimit: toMoneyString(batch.thresholdLimitSnapshot),
      cutoffWindowEnd: batch.cutoffWindowEnd,
      generatedAt: batch.createdAt,
      timeZone: config.timeZone,
      items: batch.items.map((item) => ({
        orderFolio: item.orderFolioSnapshot,
        orderCompletedAt: item.orderCompletedAtSnapshot,
        technicianId: item.technicianId,
        technicianName: item.technicianNameSnapshot,
        technicianInvoice: item.technicianInvoiceSnapshot,
        clientName: item.clientNameSnapshot,
        serviceType: item.serviceTypeSnapshot,
        amount: toFixedDecimal(item.amountSnapshot).toNumber(),
      })),
    });
    return {
      fileName: buildExcelFileName(batch.triggerType, batch.batchCode),
      content,
    };
  }

  public async evaluateThresholdDispatch(
    reference = new Date(),
  ): Promise<DispatchNonInvoicingPayoutResult | null> {
    if (!this.sender) {
      return { status: 'SKIPPED', reason: 'EMAIL_SENDER_NOT_CONFIGURED' };
    }

    const config = await this.scheduleService.getConfig(reference);
    if (!config.adminRecipientEmail) {
      return { status: 'SKIPPED', reason: 'ADMIN_RECIPIENT_EMAIL_NOT_CONFIGURED' };
    }

    if (
      config.nonInvoicingPayoutLimit === null ||
      config.nonInvoicingPayoutLimit === undefined ||
      config.nonInvoicingPayoutLimit <= 0
    ) {
      return { status: 'SKIPPED', reason: 'THRESHOLD_DISABLED' };
    }

    const thresholdDecimal = toFixedDecimal(config.nonInvoicingPayoutLimit);
    const enabledFrom = config.nonInvoicingPayoutEnabledFrom
      ? new Date(config.nonInvoicingPayoutEnabledFrom)
      : null;

    const batchId = await this.prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx);
      const orders = await tx.order.findMany({
        where: buildEligiblePendingOrdersWhere({ enabledFrom }),
        select: eligibleOrderSelect,
        orderBy: [{ completedAt: 'asc' }, { scheduledAt: 'asc' }],
      });
      if (orders.length === 0) return null;

      const { total, techniciansCount } = computeOrderTotals(orders);
      if (total.lessThan(thresholdDecimal)) return null;

      const batchCode = generateBatchCode('THRESHOLD_LIMIT', reference);
      const created = await tx.nonInvoicingPayoutBatch.create({
        data: {
          batchCode,
          triggerType: 'THRESHOLD_LIMIT',
          thresholdLimitSnapshot: thresholdDecimal,
          totalAmount: total,
          ordersCount: orders.length,
          techniciansCount,
          emailStatus: 'PENDING',
          recipientEmail: config.adminRecipientEmail!,
          items: {
            create: orders.map((order) => ({
              orderId: order.id,
              orderFolioSnapshot: order.folio,
              technicianId: order.technicianId!,
              technicianNameSnapshot: order.technician?.name ?? 'Técnico',
              technicianInvoiceSnapshot: order.technician?.invoice ?? null,
              clientNameSnapshot: order.clientNameSnapshot,
              serviceTypeSnapshot: order.serviceType,
              orderCompletedAtSnapshot: order.completedAt ?? order.scheduledAt,
              orderPricingVersionSnapshot: order.pricingVersion ?? 1,
              amountSnapshot: toFixedDecimal(order.pricingTotal ?? 0),
            })),
          },
        },
        select: { id: true, batchCode: true, totalAmount: true, ordersCount: true },
      });

      await tx.auditLog.create({
        data: {
          action: 'NON_INVOICING_PAYOUT_BATCH_CREATED',
          entityType: 'NonInvoicingPayoutBatch',
          entityId: created.id,
          after: {
            batchCode: created.batchCode,
            triggerType: 'THRESHOLD_LIMIT',
            thresholdLimit: thresholdDecimal.toFixed(2),
            totalAmount: created.totalAmount.toFixed(2),
            ordersCount: created.ordersCount,
            recipientEmail: config.adminRecipientEmail,
          },
        },
      });

      return created.id;
    });

    if (!batchId) {
      return null;
    }

    return this.deliverBatchEmail(batchId, null, config.timeZone);
  }

  public async processScheduledCutoffDispatch(
    reference = new Date(),
  ): Promise<DispatchNonInvoicingPayoutResult | null> {
    if (!this.sender) {
      return null;
    }

    const config = await this.scheduleService.getConfig(reference);
    if (!config.adminRecipientEmail) {
      return null;
    }

    const window = calculateCurrentCutoffWindow(reference, config);
    const syncAt = calculateTechnicalReportSyncAt(window.end, config);

    if (reference.getTime() < syncAt.getTime()) {
      return null;
    }

    const cutoffKey = `CUTOFF:${window.end.toISOString()}`;
    const [existingBatch, existingAudit] = await Promise.all([
      this.prisma.nonInvoicingPayoutBatch.findUnique({
        where: { cutoffKey },
        select: { id: true },
      }),
      this.prisma.auditLog.findFirst({
        where: {
          action: 'NON_INVOICING_PAYOUT_CUTOFF_PROCESSED',
          entityType: 'TechnicalReportSyncSchedule',
          entityId: cutoffKey,
        },
        select: { id: true },
      }),
    ]);

    if (existingBatch || existingAudit) {
      return null;
    }

    const enabledFrom = config.nonInvoicingPayoutEnabledFrom
      ? new Date(config.nonInvoicingPayoutEnabledFrom)
      : null;
    const thresholdDecimal =
      config.nonInvoicingPayoutLimit !== null && config.nonInvoicingPayoutLimit !== undefined
        ? toFixedDecimal(config.nonInvoicingPayoutLimit)
        : null;

    const batchId = await this.prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx);

      const [recheckedBatch, recheckedAudit] = await Promise.all([
        tx.nonInvoicingPayoutBatch.findUnique({
          where: { cutoffKey },
          select: { id: true },
        }),
        tx.auditLog.findFirst({
          where: {
            action: 'NON_INVOICING_PAYOUT_CUTOFF_PROCESSED',
            entityType: 'TechnicalReportSyncSchedule',
            entityId: cutoffKey,
          },
          select: { id: true },
        }),
      ]);

      if (recheckedBatch || recheckedAudit) {
        return undefined;
      }

      const orders = await tx.order.findMany({
        where: buildEligiblePendingOrdersWhere({
          enabledFrom,
          completedUpTo: window.end,
        }),
        select: eligibleOrderSelect,
        orderBy: [{ completedAt: 'asc' }, { scheduledAt: 'asc' }],
      });

      await tx.auditLog.create({
        data: {
          action: 'NON_INVOICING_PAYOUT_CUTOFF_PROCESSED',
          entityType: 'TechnicalReportSyncSchedule',
          entityId: cutoffKey,
          after: {
            cutoffWindowEnd: window.end.toISOString(),
            scheduledSyncAt: syncAt.toISOString(),
            ordersCount: orders.length,
            recipientEmail: config.adminRecipientEmail,
          },
        },
      });

      if (orders.length === 0) {
        return null;
      }

      const { total, techniciansCount } = computeOrderTotals(orders);
      const batchCode = generateBatchCode('CUTOFF_SCHEDULE', window.end);
      const created = await tx.nonInvoicingPayoutBatch.create({
        data: {
          batchCode,
          triggerType: 'CUTOFF_SCHEDULE',
          cutoffKey,
          cutoffWindowEnd: window.end,
          thresholdLimitSnapshot: thresholdDecimal,
          totalAmount: total,
          ordersCount: orders.length,
          techniciansCount,
          emailStatus: 'PENDING',
          recipientEmail: config.adminRecipientEmail!,
          items: {
            create: orders.map((order) => ({
              orderId: order.id,
              orderFolioSnapshot: order.folio,
              technicianId: order.technicianId!,
              technicianNameSnapshot: order.technician?.name ?? 'Técnico',
              technicianInvoiceSnapshot: order.technician?.invoice ?? null,
              clientNameSnapshot: order.clientNameSnapshot,
              serviceTypeSnapshot: order.serviceType,
              orderCompletedAtSnapshot: order.completedAt ?? order.scheduledAt,
              orderPricingVersionSnapshot: order.pricingVersion ?? 1,
              amountSnapshot: toFixedDecimal(order.pricingTotal ?? 0),
            })),
          },
        },
        select: { id: true, batchCode: true, totalAmount: true, ordersCount: true },
      });

      await tx.auditLog.create({
        data: {
          action: 'NON_INVOICING_PAYOUT_BATCH_CREATED',
          entityType: 'NonInvoicingPayoutBatch',
          entityId: created.id,
          after: {
            batchCode: created.batchCode,
            triggerType: 'CUTOFF_SCHEDULE',
            cutoffWindowEnd: window.end.toISOString(),
            totalAmount: created.totalAmount.toFixed(2),
            ordersCount: created.ordersCount,
            recipientEmail: config.adminRecipientEmail,
          },
        },
      });

      return created.id;
    });

    if (batchId === undefined) {
      return null;
    }

    if (batchId === null) {
      return { status: 'NO_ORDERS' };
    }

    return this.deliverBatchEmail(batchId, null, config.timeZone);
  }

  public async dispatchManual(
    actorUserId: string,
    reference = new Date(),
  ): Promise<DispatchNonInvoicingPayoutResult> {
    if (!this.sender) {
      return { status: 'SKIPPED', reason: 'EMAIL_SENDER_NOT_CONFIGURED' };
    }

    const config = await this.scheduleService.getConfig(reference);
    if (!config.adminRecipientEmail) {
      return { status: 'SKIPPED', reason: 'ADMIN_RECIPIENT_EMAIL_NOT_CONFIGURED' };
    }

    const enabledFrom = config.nonInvoicingPayoutEnabledFrom
      ? new Date(config.nonInvoicingPayoutEnabledFrom)
      : null;
    const thresholdDecimal =
      config.nonInvoicingPayoutLimit !== null && config.nonInvoicingPayoutLimit !== undefined
        ? toFixedDecimal(config.nonInvoicingPayoutLimit)
        : null;

    const batchId = await this.prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx);
      const orders = await tx.order.findMany({
        where: buildEligiblePendingOrdersWhere({ enabledFrom }),
        select: eligibleOrderSelect,
        orderBy: [{ completedAt: 'asc' }, { scheduledAt: 'asc' }],
      });
      if (orders.length === 0) return null;

      const { total, techniciansCount } = computeOrderTotals(orders);
      const batchCode = generateBatchCode('MANUAL', reference);
      const created = await tx.nonInvoicingPayoutBatch.create({
        data: {
          batchCode,
          triggerType: 'MANUAL',
          thresholdLimitSnapshot: thresholdDecimal,
          totalAmount: total,
          ordersCount: orders.length,
          techniciansCount,
          emailStatus: 'PENDING',
          recipientEmail: config.adminRecipientEmail!,
          triggeredById: actorUserId,
          items: {
            create: orders.map((order) => ({
              orderId: order.id,
              orderFolioSnapshot: order.folio,
              technicianId: order.technicianId!,
              technicianNameSnapshot: order.technician?.name ?? 'Técnico',
              technicianInvoiceSnapshot: order.technician?.invoice ?? null,
              clientNameSnapshot: order.clientNameSnapshot,
              serviceTypeSnapshot: order.serviceType,
              orderCompletedAtSnapshot: order.completedAt ?? order.scheduledAt,
              orderPricingVersionSnapshot: order.pricingVersion ?? 1,
              amountSnapshot: toFixedDecimal(order.pricingTotal ?? 0),
            })),
          },
        },
        select: { id: true, batchCode: true, totalAmount: true, ordersCount: true },
      });

      await tx.auditLog.create({
        data: {
          action: 'NON_INVOICING_PAYOUT_BATCH_CREATED',
          actorUserId,
          entityType: 'NonInvoicingPayoutBatch',
          entityId: created.id,
          after: {
            batchCode: created.batchCode,
            triggerType: 'MANUAL',
            totalAmount: created.totalAmount.toFixed(2),
            ordersCount: created.ordersCount,
            recipientEmail: config.adminRecipientEmail,
          },
        },
      });

      return created.id;
    });

    if (!batchId) {
      return { status: 'NO_ORDERS' };
    }

    return this.deliverBatchEmail(batchId, actorUserId, config.timeZone);
  }

  public async retryFailedBatch(
    actorUserId: string,
    batchId: string,
  ): Promise<DispatchNonInvoicingPayoutResult> {
    const batch = await this.prisma.nonInvoicingPayoutBatch.findUnique({
      where: { id: batchId },
      select: batchSummarySelect,
    });
    if (!batch) {
      throw new AppError(404, 'PAYOUT_BATCH_NOT_FOUND', 'No se encontró la cuenta consolidada.');
    }
    if (batch.emailStatus === 'SENT') {
      throw new AppError(
        409,
        'PAYOUT_BATCH_ALREADY_SENT',
        'Esta cuenta consolidada ya fue enviada por correo.',
      );
    }
    if (batch.emailStatus !== 'FAILED') {
      throw new AppError(
        409,
        'PAYOUT_BATCH_NOT_FAILED',
        'Solo se pueden reintentar cuentas consolidadas con envío fallido.',
      );
    }
    if (!this.sender) {
      return {
        status: 'SKIPPED',
        reason: 'EMAIL_SENDER_NOT_CONFIGURED',
        batch: serializeBatchSummary(batch),
      };
    }

    const config = await this.scheduleService.getConfig();
    const targetRecipient = config.adminRecipientEmail ?? batch.recipientEmail;
    if (targetRecipient !== batch.recipientEmail) {
      await this.prisma.nonInvoicingPayoutBatch.update({
        where: { id: batchId },
        data: { recipientEmail: targetRecipient },
      });
    }

    return this.deliverBatchEmail(batchId, actorUserId, config.timeZone);
  }

  private async deliverBatchEmail(
    batchId: string,
    actorUserId: string | null,
    timeZone: string,
  ): Promise<DispatchNonInvoicingPayoutResult> {
    const batch = await this.prisma.nonInvoicingPayoutBatch.findUnique({
      where: { id: batchId },
      select: batchDetailSelect,
    });
    if (!batch) {
      throw new AppError(404, 'PAYOUT_BATCH_NOT_FOUND', 'No se encontró la cuenta consolidada.');
    }

    try {
      const excelBytes = await generateNonInvoicingPayoutExcel({
        batchCode: batch.batchCode,
        triggerType: batch.triggerType,
        thresholdLimit: toMoneyString(batch.thresholdLimitSnapshot),
        cutoffWindowEnd: batch.cutoffWindowEnd,
        generatedAt: batch.createdAt,
        timeZone,
        items: batch.items.map((item) => ({
          orderFolio: item.orderFolioSnapshot,
          orderCompletedAt: item.orderCompletedAtSnapshot,
          technicianId: item.technicianId,
          technicianName: item.technicianNameSnapshot,
          technicianInvoice: item.technicianInvoiceSnapshot,
          clientName: item.clientNameSnapshot,
          serviceType: item.serviceTypeSnapshot,
          amount: toFixedDecimal(item.amountSnapshot).toNumber(),
        })),
      });

      const emailContent = buildPayoutEmailContent(batch, timeZone);
      const delivered = await this.sender!.send({
        recipient: batch.recipientEmail,
        subject: emailContent.subject,
        text: emailContent.text,
        attachment: {
          fileName: buildExcelFileName(batch.triggerType, batch.batchCode),
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          content: excelBytes,
        },
      });

      const sentAt = new Date();
      const updated = await this.prisma.nonInvoicingPayoutBatch.update({
        where: { id: batchId },
        data: {
          emailStatus: 'SENT',
          sentAt,
          lastMessageId: delivered.messageId,
          lastErrorMessage: null,
        },
        select: batchSummarySelect,
      });

      await this.prisma.auditLog.create({
        data: {
          action: 'NON_INVOICING_PAYOUT_EMAIL_SENT',
          ...(actorUserId ? { actorUserId } : {}),
          entityType: 'NonInvoicingPayoutBatch',
          entityId: batchId,
          after: {
            batchCode: updated.batchCode,
            triggerType: updated.triggerType,
            recipientEmail: updated.recipientEmail,
            messageId: delivered.messageId,
            totalAmount: updated.totalAmount.toFixed(2),
            ordersCount: updated.ordersCount,
          },
        },
      });

      return { status: 'SENT', batch: serializeBatchSummary(updated) };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error('Falló el envío de la cuenta consolidada de técnicos sin factura', {
        batchId,
        batchCode: batch.batchCode,
        error: errorMessage,
      });

      const updated = await this.prisma.nonInvoicingPayoutBatch.update({
        where: { id: batchId },
        data: {
          emailStatus: 'FAILED',
          lastErrorMessage: errorMessage.slice(0, 500),
        },
        select: batchSummarySelect,
      });

      await this.prisma.auditLog.create({
        data: {
          action: 'NON_INVOICING_PAYOUT_EMAIL_FAILED',
          ...(actorUserId ? { actorUserId } : {}),
          entityType: 'NonInvoicingPayoutBatch',
          entityId: batchId,
          after: {
            batchCode: updated.batchCode,
            triggerType: updated.triggerType,
            recipientEmail: updated.recipientEmail,
            errorMessage: errorMessage.slice(0, 500),
          },
        },
      });

      return { status: 'FAILED', batch: serializeBatchSummary(updated) };
    }
  }
}
