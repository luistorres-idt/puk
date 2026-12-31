import { randomUUID } from 'node:crypto';
import type {
  SendTechnicianInvoiceEmailResult,
  TechnicianInvoiceComparison,
  TechnicianInvoiceContext,
  TechnicianInvoiceExpectedPricing,
  TechnicianInvoiceSatWarning,
  TechnicianInvoiceSummary,
  TechnicianPortalInvoiceOrder,
  TechnicianPortalInvoicesResponse,
  TechnicianPortalInvoiceStatus,
  ValidateTechnicianInvoice,
} from '@puk/contracts';
import { assertIndividualTechnician, assertOrderAccess } from '../../auth/order-access-policy.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { ReportMailPort } from '../../integrations/gmail/gmail.client.js';
import type {
  SatCfdiVerificationInput,
  SatCfdiVerificationPort,
} from '../../integrations/sat/sat-cfdi.client.js';
import { AppError } from '../../shared/errors.js';
import {
  calculateOrderTaxBreakdown,
  ORDER_IVA_RATE,
  type TechnicalReportSyncScheduleService,
} from '../orders/index.js';
import {
  extractInvoiceFromPdf,
  UnpdfTextExtractor,
  type PdfTextExtractorPort,
} from './pdf-invoice-extractor.js';
import {
  detectPaymentReceiptFileType,
  MAX_TECHNICIAN_INVOICE_EMAIL_BYTES,
  readTechnicianInvoicePdf,
  storePaymentReceiptFile,
  storeTechnicianInvoicePdf,
  validateTechnicianInvoicePdf,
  type TechnicianInvoiceDrivePort,
} from './technician-invoice.storage.js';
import { logger } from '../../observability/logger.js';

const DAILY_REMINDER_LOCK_KEY = 748291046;
const REMINDER_RETRY_BACKOFF_MS = 60 * 60 * 1000;
const AUTO_VALIDATION_NOTE =
  'Validación y envío automático (PDF y SAT verificados sin alertas).';

function getZonedDateTimeKey(date: Date, timeZone: string): { dateKey: string; timeKey: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    month: '2-digit',
    timeZone,
    year: 'numeric',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    dateKey: `${value('year')}-${value('month')}-${value('day')}`,
    timeKey: `${value('hour')}:${value('minute')}`,
  };
}

export interface TechnicianInvoiceServiceOptions {
  readonly drive?: TechnicianInvoiceDrivePort;
  readonly sender?: ReportMailPort;
  readonly pdfExtractor?: PdfTextExtractorPort;
  readonly satVerifier?: SatCfdiVerificationPort;
  readonly expectedRecipientRfc?: string | null;
}

const invoiceSelect = {
  id: true,
  orderId: true,
  fileName: true,
  objectKey: true,
  mimeType: true,
  sizeBytes: true,
  checksum: true,
  extractionStatus: true,
  extractedSubtotal: true,
  extractedIva: true,
  extractedTotal: true,
  extractedFolio: true,
  invoiceFolio: true,
  confirmedSubtotal: true,
  confirmedIva: true,
  confirmedTotal: true,
  expectedPricingVersion: true,
  expectedSubtotal: true,
  expectedIva: true,
  expectedTotal: true,
  validationStatus: true,
  validationNotes: true,
  validatedById: true,
  validatedAt: true,
  emailStatus: true,
  sentToEmail: true,
  sentAt: true,
  sentById: true,
  lastMessageId: true,
  paymentStatus: true,
  paymentReceiptFileName: true,
  paymentReceiptObjectKey: true,
  paymentReceiptMimeType: true,
  paymentReceiptSizeBytes: true,
  paymentReceiptChecksum: true,
  paymentReceiptNotes: true,
  paymentReceiptUploadedById: true,
  paymentReceiptUploadedAt: true,
  reminderCount: true,
  lastReminderSentAt: true,
  lastReminderDateKey: true,
  lastReminderAttemptAt: true,
  discrepancyAlertSentAt: true,
  discrepancyAlertRecipient: true,
  satUuid: true,
  satIssuerRfc: true,
  satRecipientRfc: true,
  satTotal: true,
  satVerificationStatus: true,
  satStatusCode: true,
  satEstado: true,
  satEsCancelable: true,
  satEstatusCancelacion: true,
  satValidacionEfos: true,
  satCheckedAt: true,
  uploadedById: true,
  createdAt: true,
  updatedAt: true,
  uploadedBy: { select: { name: true } },
  validatedBy: { select: { name: true } },
  sentBy: { select: { name: true } },
  paymentReceiptUploadedBy: { select: { name: true } },
} satisfies Prisma.TechnicianInvoiceSelect;

const orderWithInvoiceSelect = {
  id: true,
  folio: true,
  serviceType: true,
  status: true,
  completedAt: true,
  scheduledAt: true,
  pricingVersion: true,
  pricingTotal: true,
  pricingIvaRate: true,
  pricingIvaAmount: true,
  pricingTotalWithIva: true,
  clientSheetId: true,
  clientNameSnapshot: true,
  technicianNameSnapshot: true,
  technicianExternalKeySnapshot: true,
  technician: {
    select: {
      name: true,
      externalKey: true,
      invoice: true,
      issuesInvoice: true,
    },
  },
  technicianInvoice: {
    select: invoiceSelect,
  },
  nonInvoicingPayoutItem: {
    select: {
      id: true,
      amountSnapshot: true,
      batch: {
        select: {
          id: true,
          batchCode: true,
          triggerType: true,
          emailStatus: true,
          sentAt: true,
          recipientEmail: true,
          lastErrorMessage: true,
        },
      },
    },
  },
} satisfies Prisma.OrderSelect;

type OrderWithInvoice = Prisma.OrderGetPayload<{ select: typeof orderWithInvoiceSelect }>;
type InvoiceRecord = Prisma.TechnicianInvoiceGetPayload<{ select: typeof invoiceSelect }>;

function toDecimalString(value: Prisma.Decimal | string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
}

function toFixedDecimal(value: Prisma.Decimal | string | number): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function resolveExpectedPricing(order: OrderWithInvoice): TechnicianInvoiceExpectedPricing | null {
  if (order.pricingTotal === null || order.pricingTotal === undefined) {
    return null;
  }

  const subtotal = toFixedDecimal(order.pricingTotal);
  const ivaRate =
    order.pricingIvaRate !== null && order.pricingIvaRate !== undefined
      ? new Prisma.Decimal(order.pricingIvaRate)
      : ORDER_IVA_RATE;

  if (
    order.pricingIvaAmount !== null &&
    order.pricingIvaAmount !== undefined &&
    order.pricingTotalWithIva !== null &&
    order.pricingTotalWithIva !== undefined
  ) {
    return {
      pricingVersion: order.pricingVersion ?? 1,
      subtotal: subtotal.toFixed(2),
      ivaRate: ivaRate.toFixed(4),
      ivaAmount: toFixedDecimal(order.pricingIvaAmount).toFixed(2),
      totalWithIva: toFixedDecimal(order.pricingTotalWithIva).toFixed(2),
    };
  }

  const tax = calculateOrderTaxBreakdown(subtotal, ivaRate);
  return {
    pricingVersion: order.pricingVersion ?? 1,
    subtotal: subtotal.toFixed(2),
    ivaRate: tax.ivaRate.toFixed(4),
    ivaAmount: tax.ivaAmount.toFixed(2),
    totalWithIva: tax.totalWithIva.toFixed(2),
  };
}

function evaluateEligibility(order: OrderWithInvoice): {
  eligible: boolean;
  ineligibleReason: string | null;
} {
  if (order.status !== 'COMPLETED' && order.status !== 'FAILED_APPOINTMENT') {
    return {
      eligible: false,
      ineligibleReason:
        'La factura del técnico solo aplica para órdenes completadas o citas fallidas con costo.',
    };
  }

  if (order.pricingTotal === null || !toFixedDecimal(order.pricingTotal).greaterThan(0)) {
    return {
      eligible: false,
      ineligibleReason:
        'Esta orden no tiene costo asignado ($0.00); no requiere factura del técnico.',
    };
  }

  if (order.nonInvoicingPayoutItem) {
    return {
      eligible: false,
      ineligibleReason:
        'Esta orden ya forma parte de una cuenta consolidada de técnicos sin factura.',
    };
  }

  if (
    !order.technicianInvoice &&
    order.technician &&
    order.technician.issuesInvoice === false
  ) {
    return {
      eligible: false,
      ineligibleReason:
        'Este técnico no emite factura individual; la orden entra en la cuenta consolidada de pagos.',
    };
  }

  return { eligible: true, ineligibleReason: null };
}

function computeComparison(
  confirmed: { subtotal: Prisma.Decimal; iva: Prisma.Decimal; total: Prisma.Decimal },
  expected: { subtotal: Prisma.Decimal; iva: Prisma.Decimal; total: Prisma.Decimal },
): TechnicianInvoiceComparison {
  return {
    subtotalMatches: confirmed.subtotal.equals(expected.subtotal),
    ivaMatches: confirmed.iva.equals(expected.iva),
    totalMatches: confirmed.total.equals(expected.total),
    internalSumMatches: confirmed.subtotal.plus(confirmed.iva).equals(confirmed.total),
    subtotalDiff: confirmed.subtotal.minus(expected.subtotal).toFixed(2),
    ivaDiff: confirmed.iva.minus(expected.iva).toFixed(2),
    totalDiff: confirmed.total.minus(expected.total).toFixed(2),
  };
}

function isPricingStaleForInvoice(
  invoice: InvoiceRecord | null,
  expectedPricing: TechnicianInvoiceExpectedPricing | null,
): boolean {
  if (!invoice || !expectedPricing || invoice.expectedPricingVersion === null) {
    return false;
  }

  if (invoice.expectedPricingVersion !== expectedPricing.pricingVersion) {
    return true;
  }

  if (
    invoice.expectedSubtotal === null ||
    invoice.expectedIva === null ||
    invoice.expectedTotal === null
  ) {
    return true;
  }

  return (
    !toFixedDecimal(invoice.expectedSubtotal).equals(toFixedDecimal(expectedPricing.subtotal)) ||
    !toFixedDecimal(invoice.expectedIva).equals(toFixedDecimal(expectedPricing.ivaAmount)) ||
    !toFixedDecimal(invoice.expectedTotal).equals(toFixedDecimal(expectedPricing.totalWithIva))
  );
}

function buildSatWarnings(
  invoice: InvoiceRecord,
  currentExpected: TechnicianInvoiceExpectedPricing | null,
  duplicateOrderFolios: readonly string[],
  expectedRecipientRfc: string | null,
): TechnicianInvoiceSatWarning[] {
  const warnings: TechnicianInvoiceSatWarning[] = [];

  if (invoice.satVerificationStatus === 'CANCELLED') {
    warnings.push({
      code: 'SAT_CANCELLED',
      severity: 'error',
      message: `El SAT reporta este comprobante como Cancelado${invoice.satEstatusCancelacion ? ` (${invoice.satEstatusCancelacion})` : ''}.`,
    });
  } else if (invoice.satVerificationStatus === 'NOT_FOUND') {
    warnings.push({
      code: 'SAT_NOT_FOUND',
      severity: 'warning',
      message:
        'El SAT no encontró este comprobante. Si es reciente, puede tardar unas horas en reflejarse; puedes reverificar más tarde.',
    });
  } else if (invoice.satVerificationStatus === 'UNAVAILABLE') {
    warnings.push({
      code: 'SAT_UNAVAILABLE',
      severity: 'info',
      message:
        'No fue posible consultar el servicio del SAT en este momento. Puedes reintentar con "Reverificar en SAT".',
    });
  } else if (invoice.satVerificationStatus === 'NO_QR_DATA') {
    warnings.push({
      code: 'SAT_NO_QR_DATA',
      severity: 'info',
      message:
        'No se detectó el código QR oficial del SAT en el PDF. Si deseas, puedes verificarlo manualmente en el portal del SAT.',
    });
  }

  if (invoice.satValidacionEfos === '100') {
    warnings.push({
      code: 'SAT_EFOS_ALERT',
      severity: 'error',
      message: 'Alerta SAT 69-B: el emisor aparece en el listado de EFOS (ValidacionEFOS 100).',
    });
  }

  if (
    expectedRecipientRfc &&
    invoice.satRecipientRfc &&
    invoice.satRecipientRfc.toUpperCase() !== expectedRecipientRfc
  ) {
    warnings.push({
      code: 'SAT_RECIPIENT_RFC_MISMATCH',
      severity: 'warning',
      message: `El RFC receptor del QR (${invoice.satRecipientRfc}) no coincide con el RFC esperado (${expectedRecipientRfc}).`,
    });
  }

  if (duplicateOrderFolios.length > 0) {
    warnings.push({
      code: 'SAT_DUPLICATE_UUID',
      severity: 'warning',
      message: `Este folio fiscal (UUID) ya está registrado en otra(s) orden(es): ${duplicateOrderFolios.join(', ')}.`,
    });
  }

  if (invoice.satTotal !== null && currentExpected !== null) {
    const satTotal = toFixedDecimal(invoice.satTotal);
    const expectedTotal = toFixedDecimal(currentExpected.totalWithIva);
    if (!satTotal.equals(expectedTotal)) {
      warnings.push({
        code: 'SAT_QR_TOTAL_MISMATCH',
        severity: 'warning',
        message: `El total del QR ($${satTotal.toFixed(2)} MXN) no coincide con el total esperado de la orden ($${expectedTotal.toFixed(2)} MXN).`,
      });
    }
  }

  return warnings;
}

function serializeInvoice(
  invoice: InvoiceRecord,
  currentExpected: TechnicianInvoiceExpectedPricing | null,
  duplicateOrderFolios: readonly string[],
  expectedRecipientRfc: string | null,
): TechnicianInvoiceSummary {
  const hasConfirmed =
    invoice.confirmedSubtotal !== null &&
    invoice.confirmedIva !== null &&
    invoice.confirmedTotal !== null;

  const comparisonTarget =
    currentExpected !== null
      ? {
          subtotal: toFixedDecimal(currentExpected.subtotal),
          iva: toFixedDecimal(currentExpected.ivaAmount),
          total: toFixedDecimal(currentExpected.totalWithIva),
        }
      : invoice.expectedSubtotal !== null &&
          invoice.expectedIva !== null &&
          invoice.expectedTotal !== null
        ? {
            subtotal: toFixedDecimal(invoice.expectedSubtotal),
            iva: toFixedDecimal(invoice.expectedIva),
            total: toFixedDecimal(invoice.expectedTotal),
          }
        : null;

  const comparison =
    hasConfirmed && comparisonTarget
      ? computeComparison(
          {
            subtotal: toFixedDecimal(invoice.confirmedSubtotal!),
            iva: toFixedDecimal(invoice.confirmedIva!),
            total: toFixedDecimal(invoice.confirmedTotal!),
          },
          comparisonTarget,
        )
      : null;

  return {
    id: invoice.id,
    orderId: invoice.orderId,
    fileName: invoice.fileName,
    mimeType: invoice.mimeType,
    sizeBytes: invoice.sizeBytes,
    checksum: invoice.checksum,
    extractionStatus: invoice.extractionStatus,
    extractedSubtotal: toDecimalString(invoice.extractedSubtotal),
    extractedIva: toDecimalString(invoice.extractedIva),
    extractedTotal: toDecimalString(invoice.extractedTotal),
    extractedFolio: invoice.extractedFolio,
    invoiceFolio: invoice.invoiceFolio,
    confirmedSubtotal: toDecimalString(invoice.confirmedSubtotal),
    confirmedIva: toDecimalString(invoice.confirmedIva),
    confirmedTotal: toDecimalString(invoice.confirmedTotal),
    expectedPricingVersion: invoice.expectedPricingVersion,
    expectedSubtotal: toDecimalString(invoice.expectedSubtotal),
    expectedIva: toDecimalString(invoice.expectedIva),
    expectedTotal: toDecimalString(invoice.expectedTotal),
    validationStatus: invoice.validationStatus,
    validationNotes: invoice.validationNotes,
    validatedById: invoice.validatedById,
    validatedByName: invoice.validatedBy?.name ?? null,
    validatedAt: invoice.validatedAt?.toISOString() ?? null,
    emailStatus: invoice.emailStatus,
    sentToEmail: invoice.sentToEmail,
    sentAt: invoice.sentAt?.toISOString() ?? null,
    sentById: invoice.sentById,
    sentByName: invoice.sentBy?.name ?? null,
    lastMessageId: invoice.lastMessageId,
    paymentStatus: invoice.paymentStatus ?? 'PENDING_PAYMENT',
    paymentReceiptFileName: invoice.paymentReceiptFileName ?? null,
    paymentReceiptMimeType: invoice.paymentReceiptMimeType ?? null,
    paymentReceiptSizeBytes: invoice.paymentReceiptSizeBytes ?? null,
    paymentReceiptNotes: invoice.paymentReceiptNotes ?? null,
    paymentReceiptUploadedById: invoice.paymentReceiptUploadedById ?? null,
    paymentReceiptUploadedByName: invoice.paymentReceiptUploadedBy?.name ?? null,
    paymentReceiptUploadedAt: invoice.paymentReceiptUploadedAt?.toISOString() ?? null,
    reminderCount: invoice.reminderCount ?? 0,
    lastReminderSentAt: invoice.lastReminderSentAt?.toISOString() ?? null,
    discrepancyAlertSentAt: invoice.discrepancyAlertSentAt?.toISOString() ?? null,
    discrepancyAlertRecipient: invoice.discrepancyAlertRecipient ?? null,
    satUuid: invoice.satUuid,
    satIssuerRfc: invoice.satIssuerRfc,
    satRecipientRfc: invoice.satRecipientRfc,
    satTotal: toDecimalString(invoice.satTotal),
    satVerificationStatus: invoice.satVerificationStatus,
    satStatusCode: invoice.satStatusCode,
    satEstado: invoice.satEstado,
    satEsCancelable: invoice.satEsCancelable,
    satEstatusCancelacion: invoice.satEstatusCancelacion,
    satValidacionEfos: invoice.satValidacionEfos,
    satCheckedAt: invoice.satCheckedAt?.toISOString() ?? null,
    duplicateOrderFolios: [...duplicateOrderFolios],
    satWarnings: buildSatWarnings(
      invoice,
      currentExpected,
      duplicateOrderFolios,
      expectedRecipientRfc,
    ),
    uploadedById: invoice.uploadedById,
    uploadedByName: invoice.uploadedBy?.name ?? null,
    createdAt: invoice.createdAt.toISOString(),
    updatedAt: invoice.updatedAt.toISOString(),
    comparison,
  };
}

function buildMismatchSummary(comparison: TechnicianInvoiceComparison): string {
  const details: string[] = [];
  if (!comparison.subtotalMatches) {
    details.push(`Subtotal (diferencia $${comparison.subtotalDiff} MXN)`);
  }
  if (!comparison.ivaMatches) {
    details.push(`IVA 16% (diferencia $${comparison.ivaDiff} MXN)`);
  }
  if (!comparison.totalMatches) {
    details.push(`Total con IVA (diferencia $${comparison.totalDiff} MXN)`);
  }
  if (!comparison.internalSumMatches) {
    details.push('Subtotal + IVA no coincide con el Total capturado');
  }
  return `Diferencias detectadas: ${details.join(', ')}.`;
}

type PortalAutoSendEvaluation =
  | {
      eligible: true;
      expected: TechnicianInvoiceExpectedPricing;
      confirmed: { subtotal: Prisma.Decimal; iva: Prisma.Decimal; total: Prisma.Decimal };
      invoiceFolio: string | null;
    }
  | {
      eligible: false;
      reasons: string[];
    };

function evaluatePortalAutoSend(input: {
  order: OrderWithInvoice;
  duplicateOrderFolios: readonly string[];
  expectedRecipientRfc: string | null;
  emailConfigured: boolean;
  adminRecipientEmail: string | null;
  bytesLength: number;
}): PortalAutoSendEvaluation {
  const invoice = input.order.technicianInvoice;
  const expected = resolveExpectedPricing(input.order);
  const reasons: string[] = [];

  if (!invoice || !expected) {
    return { eligible: false, reasons: ['ORDER_NOT_ELIGIBLE_FOR_AUTO_SEND'] };
  }

  let confirmed: { subtotal: Prisma.Decimal; iva: Prisma.Decimal; total: Prisma.Decimal } | null =
    null;
  if (
    invoice.extractedSubtotal === null ||
    invoice.extractedIva === null ||
    invoice.extractedTotal === null
  ) {
    reasons.push('EXTRACTED_AMOUNTS_INCOMPLETE');
  } else {
    const subtotal = toFixedDecimal(invoice.extractedSubtotal);
    const iva = toFixedDecimal(invoice.extractedIva);
    const total = toFixedDecimal(invoice.extractedTotal);
    const comparison = computeComparison(
      { subtotal, iva, total },
      {
        subtotal: toFixedDecimal(expected.subtotal),
        iva: toFixedDecimal(expected.ivaAmount),
        total: toFixedDecimal(expected.totalWithIva),
      },
    );
    if (
      comparison.subtotalMatches &&
      comparison.ivaMatches &&
      comparison.totalMatches &&
      comparison.internalSumMatches
    ) {
      confirmed = { subtotal, iva, total };
    } else {
      reasons.push('AMOUNTS_MISMATCH');
    }
  }

  const satWarnings = buildSatWarnings(
    invoice,
    expected,
    input.duplicateOrderFolios,
    input.expectedRecipientRfc,
  );
  for (const warning of satWarnings) {
    reasons.push(warning.code);
  }
  if (invoice.satVerificationStatus !== 'VERIFIED_ACTIVE' && satWarnings.length === 0) {
    reasons.push('SAT_NOT_VERIFIED_ACTIVE');
  }

  if (!input.emailConfigured) {
    reasons.push('EMAIL_SENDER_NOT_CONFIGURED');
  }
  if (!input.adminRecipientEmail) {
    reasons.push('ADMIN_RECIPIENT_EMAIL_NOT_CONFIGURED');
  }
  if (input.bytesLength > MAX_TECHNICIAN_INVOICE_EMAIL_BYTES) {
    reasons.push('INVOICE_FILE_TOO_LARGE');
  }

  if (reasons.length > 0 || !confirmed) {
    return { eligible: false, reasons: [...new Set(reasons)] };
  }

  return {
    eligible: true,
    expected,
    confirmed,
    invoiceFolio: invoice.extractedFolio ?? null,
  };
}

export class TechnicianInvoiceService {
  private readonly drive: TechnicianInvoiceDrivePort | undefined;
  private readonly sender: ReportMailPort | undefined;
  private readonly pdfExtractor: PdfTextExtractorPort;
  private readonly satVerifier: SatCfdiVerificationPort | undefined;
  private readonly expectedRecipientRfc: string | null;

  public constructor(
    private readonly prisma: PrismaClient,
    private readonly scheduleService: TechnicalReportSyncScheduleService,
    options: TechnicianInvoiceServiceOptions = {},
  ) {
    this.drive = options.drive;
    this.sender = options.sender;
    this.pdfExtractor = options.pdfExtractor ?? new UnpdfTextExtractor();
    this.satVerifier = options.satVerifier;
    this.expectedRecipientRfc = options.expectedRecipientRfc?.trim().toUpperCase() || null;
  }

  public async getContext(orderId: string): Promise<TechnicianInvoiceContext> {
    const order = await this.requireOrder(orderId);
    const config = await this.scheduleService.getConfig();
    const duplicateOrderFolios = await this.findDuplicateOrderFolios(
      order.id,
      order.technicianInvoice?.satUuid ?? null,
    );
    const enabledFrom = config.nonInvoicingPayoutEnabledFrom
      ? new Date(config.nonInvoicingPayoutEnabledFrom)
      : null;
    return this.buildContext(
      order,
      config.adminRecipientEmail ?? null,
      duplicateOrderFolios,
      enabledFrom,
      config.discrepancyRecipientEmail ?? null,
      config.invoiceReminderTime ?? '09:00',
    );
  }

  public async upload(
    orderId: string,
    actorUserId: string,
    rawFileName: string | null | undefined,
    bytes: Uint8Array,
  ): Promise<TechnicianInvoiceContext> {
    const order = await this.requireOrder(orderId);
    const eligibility = evaluateEligibility(order);
    if (!eligibility.eligible) {
      throw new AppError(
        409,
        'ORDER_NOT_ELIGIBLE_FOR_TECHNICIAN_INVOICE',
        eligibility.ineligibleReason ?? 'La orden no es elegible para factura de técnico.',
      );
    }

    const previous = order.technicianInvoice;
    if (previous?.emailStatus === 'SENT') {
      throw new AppError(
        409,
        'TECHNICIAN_INVOICE_LOCKED_AFTER_SEND',
        'La factura ya fue enviada y no puede reemplazarse.',
      );
    }

    validateTechnicianInvoicePdf(bytes);

    if (!this.drive) {
      throw new AppError(
        503,
        'DRIVE_STORAGE_DISABLED',
        'El almacenamiento en Google Drive no está disponible.',
      );
    }

    const stored = await storeTechnicianInvoicePdf({
      drive: this.drive,
      order: {
        id: order.id,
        folio: order.folio,
        clientSheetId: order.clientSheetId,
        clientNameSnapshot: order.clientNameSnapshot,
      },
      fileName: rawFileName ?? `factura-${order.folio}.pdf`,
      bytes,
    });

    const extracted = await extractInvoiceFromPdf(bytes, this.pdfExtractor);
    const satQr = extracted.satQr ?? null;
    const satFields = await this.runSatVerification({
      uuid: satQr?.uuid ?? null,
      issuerRfc: satQr?.issuerRfc ?? null,
      recipientRfc: satQr?.recipientRfc ?? null,
      total: satQr?.total ?? null,
    });

    await this.prisma.$transaction(async (tx) => {
      const saved = await tx.technicianInvoice.upsert({
        where: { orderId: order.id },
        create: {
          orderId: order.id,
          fileName: stored.fileName,
          objectKey: stored.objectKey,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          checksum: stored.checksum,
          extractionStatus: extracted.extractionStatus,
          extractedSubtotal: extracted.extractedSubtotal,
          extractedIva: extracted.extractedIva,
          extractedTotal: extracted.extractedTotal,
          extractedFolio: extracted.extractedFolio,
          satUuid: satQr?.uuid ?? null,
          satIssuerRfc: satQr?.issuerRfc ?? null,
          satRecipientRfc: satQr?.recipientRfc ?? null,
          satTotal: satQr?.total ?? null,
          ...satFields,
          validationStatus: 'PENDING_REVIEW',
          emailStatus: 'NOT_SENT',
          uploadedById: actorUserId,
        },
        update: {
          fileName: stored.fileName,
          objectKey: stored.objectKey,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          checksum: stored.checksum,
          extractionStatus: extracted.extractionStatus,
          extractedSubtotal: extracted.extractedSubtotal,
          extractedIva: extracted.extractedIva,
          extractedTotal: extracted.extractedTotal,
          extractedFolio: extracted.extractedFolio,
          satUuid: satQr?.uuid ?? null,
          satIssuerRfc: satQr?.issuerRfc ?? null,
          satRecipientRfc: satQr?.recipientRfc ?? null,
          satTotal: satQr?.total ?? null,
          ...satFields,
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
          uploadedById: actorUserId,
        },
      });

      await tx.auditLog.create({
        data: {
          action: previous ? 'TECHNICIAN_INVOICE_REPLACED' : 'TECHNICIAN_INVOICE_UPLOADED',
          actorUserId,
          entityType: 'Order',
          entityId: order.id,
          after: {
            technicianInvoiceId: saved.id,
            fileName: stored.fileName,
            objectKey: stored.objectKey,
            checksum: stored.checksum,
            sizeBytes: stored.sizeBytes,
            extractionStatus: extracted.extractionStatus,
            satUuid: satQr?.uuid ?? null,
            satVerificationStatus: satFields.satVerificationStatus,
            ...(previous
              ? {
                  previousObjectKey: previous.objectKey,
                  previousChecksum: previous.checksum,
                }
              : {}),
          } as Prisma.InputJsonValue,
        },
      });
    });

    return this.getContext(orderId);
  }

  public async verifySat(orderId: string, actorUserId: string): Promise<TechnicianInvoiceContext> {
    const order = await this.requireOrder(orderId);
    const invoice = order.technicianInvoice;
    if (!invoice) {
      throw new AppError(
        404,
        'TECHNICIAN_INVOICE_NOT_FOUND',
        'No se ha subido ninguna factura de técnico para esta orden.',
      );
    }

    const satFields = await this.runSatVerification({
      uuid: invoice.satUuid,
      issuerRfc: invoice.satIssuerRfc,
      recipientRfc: invoice.satRecipientRfc,
      total: invoice.satTotal !== null ? toFixedDecimal(invoice.satTotal).toFixed(2) : null,
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.technicianInvoice.update({
        where: { id: invoice.id },
        data: satFields,
      });

      await tx.auditLog.create({
        data: {
          action: 'TECHNICIAN_INVOICE_SAT_VERIFIED',
          actorUserId,
          entityType: 'Order',
          entityId: order.id,
          after: {
            technicianInvoiceId: invoice.id,
            satUuid: invoice.satUuid,
            satVerificationStatus: satFields.satVerificationStatus,
            satEstado: satFields.satEstado,
            satStatusCode: satFields.satStatusCode,
            satValidacionEfos: satFields.satValidacionEfos,
          } as Prisma.InputJsonValue,
        },
      });
    });

    return this.getContext(orderId);
  }

  public async validate(
    orderId: string,
    actorUserId: string,
    input: ValidateTechnicianInvoice,
  ): Promise<TechnicianInvoiceContext> {
    const order = await this.requireOrder(orderId);
    const eligibility = evaluateEligibility(order);
    if (!eligibility.eligible) {
      throw new AppError(
        409,
        'ORDER_NOT_ELIGIBLE_FOR_TECHNICIAN_INVOICE',
        eligibility.ineligibleReason ?? 'La orden no es elegible para factura de técnico.',
      );
    }

    const invoice = order.technicianInvoice;
    if (!invoice) {
      throw new AppError(
        404,
        'TECHNICIAN_INVOICE_NOT_FOUND',
        'No se ha subido ninguna factura de técnico para esta orden.',
      );
    }

    if (invoice.emailStatus === 'SENT') {
      throw new AppError(
        409,
        'TECHNICIAN_INVOICE_LOCKED_AFTER_SEND',
        'La factura ya fue enviada y no puede revalidarse.',
      );
    }

    const expected = resolveExpectedPricing(order);
    if (!expected) {
      throw new AppError(
        409,
        'ORDER_NOT_ELIGIBLE_FOR_TECHNICIAN_INVOICE',
        'La orden no tiene importes de liquidación calculados.',
      );
    }

    const confirmedSubtotal = toFixedDecimal(input.subtotal);
    const confirmedIva = toFixedDecimal(input.iva);
    const confirmedTotal = toFixedDecimal(input.total);

    const expectedSubtotal = toFixedDecimal(expected.subtotal);
    const expectedIva = toFixedDecimal(expected.ivaAmount);
    const expectedTotal = toFixedDecimal(expected.totalWithIva);

    const comparison = computeComparison(
      { subtotal: confirmedSubtotal, iva: confirmedIva, total: confirmedTotal },
      { subtotal: expectedSubtotal, iva: expectedIva, total: expectedTotal },
    );

    const isMatch =
      comparison.subtotalMatches &&
      comparison.ivaMatches &&
      comparison.totalMatches &&
      comparison.internalSumMatches;

    const validationStatus = isMatch ? 'VALIDATED' : 'MISMATCH';
    const userNotes = input.notes ?? null;
    const validationNotes = isMatch
      ? userNotes
      : userNotes
        ? `${buildMismatchSummary(comparison)} ${userNotes}`
        : buildMismatchSummary(comparison);
    const validatedAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.technicianInvoice.update({
        where: { id: invoice.id },
        data: {
          invoiceFolio: input.invoiceFolio ?? null,
          confirmedSubtotal,
          confirmedIva,
          confirmedTotal,
          expectedPricingVersion: expected.pricingVersion,
          expectedSubtotal,
          expectedIva,
          expectedTotal,
          validationStatus,
          validationNotes,
          validatedById: actorUserId,
          validatedAt,
          ...(isMatch ? {} : { emailStatus: 'NOT_SENT' }),
        },
      });

      await tx.auditLog.create({
        data: {
          action: isMatch ? 'TECHNICIAN_INVOICE_VALIDATED' : 'TECHNICIAN_INVOICE_VALIDATION_MISMATCH',
          actorUserId,
          entityType: 'Order',
          entityId: order.id,
          after: {
            technicianInvoiceId: invoice.id,
            invoiceFolio: input.invoiceFolio ?? null,
            confirmedSubtotal: confirmedSubtotal.toFixed(2),
            confirmedIva: confirmedIva.toFixed(2),
            confirmedTotal: confirmedTotal.toFixed(2),
            expectedPricingVersion: expected.pricingVersion,
            expectedSubtotal: expectedSubtotal.toFixed(2),
            expectedIva: expectedIva.toFixed(2),
            expectedTotal: expectedTotal.toFixed(2),
            validationStatus,
            validationNotes,
          } as Prisma.InputJsonValue,
        },
      });
    });

    return this.getContext(orderId);
  }

  public async getFile(
    orderId: string,
  ): Promise<{ bytes: Uint8Array; fileName: string; mimeType: string }> {
    const order = await this.requireOrder(orderId);
    const invoice = order.technicianInvoice;
    if (!invoice) {
      throw new AppError(
        404,
        'TECHNICIAN_INVOICE_NOT_FOUND',
        'No se ha subido ninguna factura de técnico para esta orden.',
      );
    }

    if (!this.drive) {
      throw new AppError(
        503,
        'DRIVE_STORAGE_DISABLED',
        'El almacenamiento en Google Drive no está disponible.',
      );
    }

    const bytes = await readTechnicianInvoicePdf(this.drive, invoice.objectKey);
    if (!bytes) {
      throw new AppError(
        404,
        'TECHNICIAN_INVOICE_FILE_NOT_FOUND',
        'El archivo PDF de la factura no se encontró en Google Drive.',
      );
    }

    return {
      bytes,
      fileName: invoice.fileName,
      mimeType: invoice.mimeType,
    };
  }

  public async sendEmail(
    orderId: string,
    actorUserId: string,
  ): Promise<SendTechnicianInvoiceEmailResult> {
    return this.deliverInvoiceEmail(orderId, actorUserId, { sentById: actorUserId });
  }

  private async deliverInvoiceEmail(
    orderId: string,
    actorUserId: string,
    options?: { sentById?: string | null; prefetchedBytes?: Uint8Array },
  ): Promise<SendTechnicianInvoiceEmailResult> {
    const order = await this.requireOrder(orderId);
    const invoice = order.technicianInvoice;
    if (!invoice) {
      throw new AppError(
        404,
        'TECHNICIAN_INVOICE_NOT_FOUND',
        'No se ha subido ninguna factura de técnico para esta orden.',
      );
    }

    if (invoice.emailStatus === 'SENT') {
      throw new AppError(
        409,
        'TECHNICIAN_INVOICE_ALREADY_SENT',
        'La factura del técnico ya fue enviada previamente y no puede reenviarse.',
      );
    }

    if (!this.sender) {
      throw new AppError(
        503,
        'TECHNICIAN_INVOICE_EMAIL_UNAVAILABLE',
        'El envío por Gmail no está configurado.',
      );
    }

    const eligibility = evaluateEligibility(order);
    if (!eligibility.eligible) {
      throw new AppError(
        409,
        'ORDER_NOT_ELIGIBLE_FOR_TECHNICIAN_INVOICE',
        eligibility.ineligibleReason ?? 'La orden no es elegible para factura de técnico.',
      );
    }

    if (invoice.validationStatus !== 'VALIDATED' && invoice.validationStatus !== 'MISMATCH') {
      throw new AppError(
        409,
        'TECHNICIAN_INVOICE_NOT_VALIDATED',
        'Debes revisar y confirmar los montos de la factura antes de enviarla.',
      );
    }

    const expected = resolveExpectedPricing(order);
    if (!expected || isPricingStaleForInvoice(invoice, expected)) {
      throw new AppError(
        409,
        'TECHNICIAN_INVOICE_PRICING_STALE',
        'El precio de la orden cambió después de validar la factura. Vuelve a validarla antes de enviarla.',
      );
    }

    const config = await this.scheduleService.getConfig();
    const recipient = config.adminRecipientEmail?.trim();
    if (!recipient) {
      throw new AppError(
        409,
        'ADMIN_RECIPIENT_EMAIL_NOT_CONFIGURED',
        'Configura el correo destinatario de administración antes de enviar la factura.',
      );
    }

    let bytes: Uint8Array | null;
    if (options?.prefetchedBytes !== undefined) {
      bytes = options.prefetchedBytes;
    } else {
      if (!this.drive) {
        throw new AppError(
          503,
          'DRIVE_STORAGE_DISABLED',
          'El almacenamiento en Google Drive no está disponible.',
        );
      }
      bytes = await readTechnicianInvoicePdf(this.drive, invoice.objectKey);
      if (!bytes) {
        throw new AppError(
          404,
          'TECHNICIAN_INVOICE_FILE_NOT_FOUND',
          'El archivo PDF de la factura no se encontró en Google Drive.',
        );
      }
    }

    if (bytes.byteLength > MAX_TECHNICIAN_INVOICE_EMAIL_BYTES) {
      throw new AppError(
        413,
        'INVOICE_FILE_TOO_LARGE',
        'El archivo PDF supera el límite de envío de 20 MiB.',
      );
    }

    const attemptId = randomUUID();
    const technicianName = order.technician?.name ?? order.technicianNameSnapshot ?? 'Técnico';
    const technicianKey =
      order.technician?.externalKey ?? order.technicianExternalKeySnapshot ?? null;
    const validatorName =
      invoice.validatedBy?.name ??
      (invoice.validatedById === null
        ? 'Validación automática (PDF y SAT verificados)'
        : 'Administrador');
    const hasDiscrepancy = invoice.validationStatus === 'MISMATCH';
    const confirmedSubtotal = toDecimalString(invoice.confirmedSubtotal);
    const confirmedIva = toDecimalString(invoice.confirmedIva);
    const confirmedTotal = toDecimalString(invoice.confirmedTotal);

    const subject = hasDiscrepancy
      ? `[Con discrepancia] Factura de técnico - Orden ${order.folio} - ${technicianName} ($${confirmedTotal ?? expected.totalWithIva} MXN)`
      : `Factura de técnico - Orden ${order.folio} - ${technicianName} ($${expected.totalWithIva} MXN)`;
    const lines = [
      hasDiscrepancy
        ? 'Se adjunta la factura en PDF correspondiente a la siguiente orden de servicio (AVISO: presenta diferencias respecto al monto esperado de la orden):'
        : 'Se adjunta la factura en PDF validada correspondiente a la siguiente orden de servicio:',
      '',
      `Orden: ${order.folio}`,
      `Técnico: ${technicianName}${technicianKey ? ` (${technicianKey})` : ''}`,
      ...(invoice.invoiceFolio ? [`Folio de factura: ${invoice.invoiceFolio}`] : []),
      `Esperado - Subtotal: $${expected.subtotal} | IVA (16%): $${expected.ivaAmount} | Total: $${expected.totalWithIva} MXN`,
      ...(hasDiscrepancy
        ? [
            `Factura  - Subtotal: $${confirmedSubtotal ?? '—'} | IVA (16%): $${confirmedIva ?? '—'} | Total: $${confirmedTotal ?? '—'} MXN`,
            ...(invoice.validationNotes ? [`Detalle de discrepancia: ${invoice.validationNotes}`] : []),
          ]
        : [
            `Subtotal: $${expected.subtotal} MXN`,
            `IVA (16%): $${expected.ivaAmount} MXN`,
            `Total con IVA: $${expected.totalWithIva} MXN`,
          ]),
      `Revisado por: ${validatorName}`,
      `Archivo adjunto: ${invoice.fileName}`,
      '',
      'Nota: este correo se recordará diariamente hasta que se cargue el comprobante de pago en la plataforma.',
    ];
    const text = lines.join('\n');

    await this.prisma.auditLog.create({
      data: {
        action: 'TECHNICIAN_INVOICE_EMAIL_ATTEMPTED',
        actorUserId,
        entityType: 'Order',
        entityId: order.id,
        after: {
          attemptId,
          technicianInvoiceId: invoice.id,
          recipient,
          fileName: invoice.fileName,
          expectedPricingVersion: expected.pricingVersion,
          totalWithIva: expected.totalWithIva,
          validationStatus: invoice.validationStatus,
        } as Prisma.InputJsonValue,
      },
    });

    try {
      const delivered = await this.sender.send({
        recipient,
        subject,
        text,
        attachment: {
          fileName: invoice.fileName,
          contentType: 'application/pdf',
          content: bytes,
        },
      });

      const sentAt = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.technicianInvoice.update({
          where: { id: invoice.id },
          data: {
            emailStatus: 'SENT',
            paymentStatus: 'PENDING_PAYMENT',
            sentToEmail: recipient,
            sentAt,
            sentById: options?.sentById === undefined ? actorUserId : options.sentById,
            lastMessageId: delivered.messageId,
          },
        });

        await tx.auditLog.create({
          data: {
            action: 'TECHNICIAN_INVOICE_EMAIL_SENT',
            actorUserId,
            entityType: 'Order',
            entityId: order.id,
            after: {
              attemptId,
              technicianInvoiceId: invoice.id,
              recipient,
              messageId: delivered.messageId,
              status: 'SENT',
              validationStatus: invoice.validationStatus,
            } as Prisma.InputJsonValue,
          },
        });
      });

      let discrepancyAlertStatus: 'NOT_NEEDED' | 'SENT' | 'FAILED' | 'SKIPPED_NO_RECIPIENT' =
        'NOT_NEEDED';
      const discrepancyRecipient = config.discrepancyRecipientEmail?.trim() || null;

      if (hasDiscrepancy) {
        if (!discrepancyRecipient) {
          discrepancyAlertStatus = 'SKIPPED_NO_RECIPIENT';
          await this.prisma.auditLog.create({
            data: {
              action: 'TECHNICIAN_INVOICE_DISCREPANCY_ALERT_SKIPPED',
              actorUserId,
              entityType: 'Order',
              entityId: order.id,
              after: {
                technicianInvoiceId: invoice.id,
                reason: 'DISCREPANCY_RECIPIENT_EMAIL_NOT_CONFIGURED',
              } as Prisma.InputJsonValue,
            },
          });
        } else {
          try {
            const alertSubject = `[Alerta de discrepancia] Factura de técnico - Orden ${order.folio} - ${technicianName}`;
            const alertText = [
              'Se envió una factura de técnico con diferencias respecto al monto esperado de la orden.',
              '',
              `Orden: ${order.folio}`,
              `Técnico: ${technicianName}${technicianKey ? ` (${technicianKey})` : ''}`,
              ...(invoice.invoiceFolio ? [`Folio de factura: ${invoice.invoiceFolio}`] : []),
              `Monto esperado (orden + IVA 16%): Subtotal $${expected.subtotal} | IVA $${expected.ivaAmount} | Total $${expected.totalWithIva} MXN`,
              `Monto confirmado en factura: Subtotal $${confirmedSubtotal ?? '—'} | IVA $${confirmedIva ?? '—'} | Total $${confirmedTotal ?? '—'} MXN`,
              ...(invoice.validationNotes ? [`Detalle: ${invoice.validationNotes}`] : []),
              `Enviada a administración: ${recipient}`,
              `Enviada por: ${validatorName}`,
              `Archivo adjunto: ${invoice.fileName}`,
            ].join('\n');

            const alertDelivery = await this.sender.send({
              recipient: discrepancyRecipient,
              subject: alertSubject,
              text: alertText,
              attachment: {
                fileName: invoice.fileName,
                contentType: 'application/pdf',
                content: bytes,
              },
            });

            discrepancyAlertStatus = 'SENT';
            const alertSentAt = new Date();
            await this.prisma.$transaction(async (tx) => {
              await tx.technicianInvoice.update({
                where: { id: invoice.id },
                data: {
                  discrepancyAlertSentAt: alertSentAt,
                  discrepancyAlertRecipient: discrepancyRecipient,
                },
              });
              await tx.auditLog.create({
                data: {
                  action: 'TECHNICIAN_INVOICE_DISCREPANCY_ALERT_SENT',
                  actorUserId,
                  entityType: 'Order',
                  entityId: order.id,
                  after: {
                    technicianInvoiceId: invoice.id,
                    recipient: discrepancyRecipient,
                    messageId: alertDelivery.messageId,
                  } as Prisma.InputJsonValue,
                },
              });
            });
          } catch {
            discrepancyAlertStatus = 'FAILED';
            logger.error('Falló el envío de alerta de discrepancia de factura de técnico', {
              orderId: order.id,
              technicianInvoiceId: invoice.id,
            });
            await this.prisma.auditLog.create({
              data: {
                action: 'TECHNICIAN_INVOICE_DISCREPANCY_ALERT_FAILED',
                actorUserId,
                entityType: 'Order',
                entityId: order.id,
                after: {
                  technicianInvoiceId: invoice.id,
                  recipient: discrepancyRecipient,
                  failureCode: 'DELIVERY_UNCONFIRMED',
                } as Prisma.InputJsonValue,
              },
            });
          }
        }
      }

      return {
        attemptId,
        status: 'SENT',
        recipient,
        messageId: delivered.messageId,
        discrepancyAlertStatus,
        ...(hasDiscrepancy ? { discrepancyAlertRecipient: discrepancyRecipient } : {}),
      };
    } catch {
      // Provider errors may include sensitive details; never expose raw error messages.
      await this.prisma.$transaction(async (tx) => {
        await tx.technicianInvoice.update({
          where: { id: invoice.id },
          data: {
            emailStatus: 'FAILED',
            sentToEmail: recipient,
          },
        });

        await tx.auditLog.create({
          data: {
            action: 'TECHNICIAN_INVOICE_EMAIL_FAILED',
            actorUserId,
            entityType: 'Order',
            entityId: order.id,
            after: {
              attemptId,
              technicianInvoiceId: invoice.id,
              recipient,
              status: 'FAILED',
              failureCode: 'DELIVERY_UNCONFIRMED',
            } as Prisma.InputJsonValue,
          },
        });
      });

      return {
        attemptId,
        status: 'FAILED',
        recipient,
        failureCode: 'DELIVERY_UNCONFIRMED',
      };
    }
  }

  private async requireOrder(orderId: string): Promise<OrderWithInvoice> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: orderWithInvoiceSelect,
    });
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Orden no encontrada');
    }
    return order;
  }

  private async runSatVerification(data: {
    uuid: string | null;
    issuerRfc: string | null;
    recipientRfc: string | null;
    total: string | null;
  }): Promise<{
    satVerificationStatus: 'VERIFIED_ACTIVE' | 'CANCELLED' | 'NOT_FOUND' | 'NO_QR_DATA' | 'UNAVAILABLE';
    satStatusCode: string | null;
    satEstado: string | null;
    satEsCancelable: string | null;
    satEstatusCancelacion: string | null;
    satValidacionEfos: string | null;
    satCheckedAt: Date;
  }> {
    const checkedAt = new Date();
    if (!data.uuid || !data.issuerRfc || !data.recipientRfc || !data.total) {
      return {
        satVerificationStatus: 'NO_QR_DATA',
        satStatusCode: null,
        satEstado: null,
        satEsCancelable: null,
        satEstatusCancelacion: null,
        satValidacionEfos: null,
        satCheckedAt: checkedAt,
      };
    }

    if (!this.satVerifier) {
      return {
        satVerificationStatus: 'UNAVAILABLE',
        satStatusCode: null,
        satEstado: null,
        satEsCancelable: null,
        satEstatusCancelacion: null,
        satValidacionEfos: null,
        satCheckedAt: checkedAt,
      };
    }

    const input: SatCfdiVerificationInput = {
      uuid: data.uuid,
      issuerRfc: data.issuerRfc,
      recipientRfc: data.recipientRfc,
      total: data.total,
    };

    try {
      const result = await this.satVerifier.verify(input);
      return {
        satVerificationStatus: result.status,
        satStatusCode: result.statusCode,
        satEstado: result.estado,
        satEsCancelable: result.esCancelable,
        satEstatusCancelacion: result.estatusCancelacion,
        satValidacionEfos: result.validacionEfos,
        satCheckedAt: result.checkedAt,
      };
    } catch {
      return {
        satVerificationStatus: 'UNAVAILABLE',
        satStatusCode: null,
        satEstado: null,
        satEsCancelable: null,
        satEstatusCancelacion: null,
        satValidacionEfos: null,
        satCheckedAt: checkedAt,
      };
    }
  }

  private async findDuplicateOrderFolios(
    orderId: string,
    satUuid: string | null,
  ): Promise<string[]> {
    if (!satUuid || !this.prisma.technicianInvoice?.findMany) {
      return [];
    }
    const rows = await this.prisma.technicianInvoice.findMany({
      where: {
        satUuid,
        orderId: { not: orderId },
      },
      select: {
        order: {
          select: { folio: true },
        },
      },
      take: 5,
    });
    return rows.map((row) => row.order.folio);
  }

  public async uploadPaymentReceipt(
    orderId: string,
    actorUserId: string,
    rawFileName: string | null | undefined,
    bytes: Uint8Array,
    notes?: string | null,
  ): Promise<TechnicianInvoiceContext> {
    const order = await this.requireOrder(orderId);
    const invoice = order.technicianInvoice;
    if (!invoice) {
      throw new AppError(
        404,
        'TECHNICIAN_INVOICE_NOT_FOUND',
        'No se ha subido ninguna factura de técnico para esta orden.',
      );
    }
    if (invoice.emailStatus !== 'SENT') {
      throw new AppError(
        409,
        'TECHNICIAN_INVOICE_NOT_SENT',
        'Debes enviar la factura por correo antes de subir el comprobante de pago.',
      );
    }
    if (invoice.paymentStatus === 'PAID') {
      throw new AppError(
        409,
        'PAYMENT_RECEIPT_ALREADY_UPLOADED',
        'El comprobante de pago ya fue registrado y el proceso está finalizado.',
      );
    }

    const detected = detectPaymentReceiptFileType(bytes);
    if (!this.drive) {
      throw new AppError(
        503,
        'DRIVE_STORAGE_DISABLED',
        'El almacenamiento en Google Drive no está disponible.',
      );
    }

    const stored = await storePaymentReceiptFile({
      drive: this.drive,
      order: {
        id: order.id,
        folio: order.folio,
        clientSheetId: order.clientSheetId,
        clientNameSnapshot: order.clientNameSnapshot,
      },
      fileName: rawFileName ?? `comprobante-pago-${order.folio}.${detected.extension}`,
      mimeType: detected.mimeType,
      extension: detected.extension,
      bytes,
    });

    const trimmedNotes = notes?.trim() ? notes.trim().slice(0, 500) : null;
    const uploadedAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.technicianInvoice.update({
        where: { id: invoice.id },
        data: {
          paymentStatus: 'PAID',
          paymentReceiptFileName: stored.fileName,
          paymentReceiptObjectKey: stored.objectKey,
          paymentReceiptMimeType: stored.mimeType,
          paymentReceiptSizeBytes: stored.sizeBytes,
          paymentReceiptChecksum: stored.checksum,
          paymentReceiptNotes: trimmedNotes,
          paymentReceiptUploadedById: actorUserId,
          paymentReceiptUploadedAt: uploadedAt,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'TECHNICIAN_INVOICE_PAYMENT_RECEIPT_UPLOADED',
          actorUserId,
          entityType: 'Order',
          entityId: order.id,
          after: {
            technicianInvoiceId: invoice.id,
            fileName: stored.fileName,
            mimeType: stored.mimeType,
            sizeBytes: stored.sizeBytes,
            notes: trimmedNotes,
          } as Prisma.InputJsonValue,
        },
      });
    });

    return this.getContext(orderId);
  }

  public async getPaymentReceiptFile(
    orderId: string,
  ): Promise<{ bytes: Uint8Array; fileName: string; mimeType: string }> {
    const order = await this.requireOrder(orderId);
    const invoice = order.technicianInvoice;
    if (!invoice || !invoice.paymentReceiptObjectKey) {
      throw new AppError(
        404,
        'PAYMENT_RECEIPT_NOT_FOUND',
        'No se ha cargado ningún comprobante de pago para esta orden.',
      );
    }
    if (!this.drive) {
      throw new AppError(
        503,
        'DRIVE_STORAGE_DISABLED',
        'El almacenamiento en Google Drive no está disponible.',
      );
    }
    const bytes = await readTechnicianInvoicePdf(this.drive, invoice.paymentReceiptObjectKey);
    if (!bytes) {
      throw new AppError(
        404,
        'PAYMENT_RECEIPT_FILE_NOT_FOUND',
        'El archivo del comprobante de pago no se encontró en Google Drive.',
      );
    }
    return {
      bytes,
      fileName: invoice.paymentReceiptFileName ?? `comprobante-pago-${order.folio}.pdf`,
      mimeType: invoice.paymentReceiptMimeType ?? 'application/pdf',
    };
  }

  public async processDailyPaymentReminders(reference = new Date()): Promise<{
    processed: number;
    sent: number;
    failed: number;
    skipped: number;
  }> {
    if (!this.sender || !this.drive) {
      return { processed: 0, sent: 0, failed: 0, skipped: 0 };
    }

    const config = await this.scheduleService.getConfig(reference);
    const timeZone = config.timeZone || 'America/Hermosillo';
    const reminderTime = config.invoiceReminderTime ?? '09:00';
    const nowLocal = getZonedDateTimeKey(reference, timeZone);

    if (nowLocal.timeKey < reminderTime) {
      return { processed: 0, sent: 0, failed: 0, skipped: 0 };
    }

    const candidates = await this.prisma.technicianInvoice.findMany({
      where: {
        emailStatus: 'SENT',
        paymentStatus: 'PENDING_PAYMENT',
        sentAt: { not: null },
        OR: [{ lastReminderDateKey: null }, { lastReminderDateKey: { not: nowLocal.dateKey } }],
      },
      select: {
        id: true,
        orderId: true,
        fileName: true,
        objectKey: true,
        invoiceFolio: true,
        validationStatus: true,
        validationNotes: true,
        confirmedSubtotal: true,
        confirmedIva: true,
        confirmedTotal: true,
        sentAt: true,
        sentToEmail: true,
        reminderCount: true,
        lastReminderAttemptAt: true,
        order: {
          select: {
            id: true,
            folio: true,
            pricingTotal: true,
            pricingIvaAmount: true,
            pricingTotalWithIva: true,
            technicianNameSnapshot: true,
            technicianExternalKeySnapshot: true,
            technician: {
              select: {
                name: true,
                externalKey: true,
              },
            },
          },
        },
      },
      orderBy: { sentAt: 'asc' },
    });

    let processed = 0;
    let sent = 0;
    let failed = 0;
    let skipped = 0;

    for (const candidate of candidates) {
      if (!candidate.sentAt) {
        skipped += 1;
        continue;
      }
      const sentLocal = getZonedDateTimeKey(candidate.sentAt, timeZone);
      if (sentLocal.dateKey >= nowLocal.dateKey) {
        skipped += 1;
        continue;
      }
      if (
        candidate.lastReminderAttemptAt &&
        reference.getTime() - candidate.lastReminderAttemptAt.getTime() < REMINDER_RETRY_BACKOFF_MS
      ) {
        skipped += 1;
        continue;
      }

      const recipient = config.adminRecipientEmail?.trim() || candidate.sentToEmail?.trim();
      if (!recipient) {
        skipped += 1;
        continue;
      }

      const claimed = await this.prisma.$transaction(async (tx) => {
        if (typeof tx.$executeRaw === 'function') {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DAILY_REMINDER_LOCK_KEY})`;
        }
        const retryCutoff = new Date(reference.getTime() - REMINDER_RETRY_BACKOFF_MS);
        const claim = await tx.technicianInvoice.updateMany({
          where: {
            id: candidate.id,
            emailStatus: 'SENT',
            paymentStatus: 'PENDING_PAYMENT',
            AND: [
              {
                OR: [
                  { lastReminderDateKey: null },
                  { lastReminderDateKey: { not: nowLocal.dateKey } },
                ],
              },
              {
                OR: [
                  { lastReminderAttemptAt: null },
                  { lastReminderAttemptAt: { lte: retryCutoff } },
                ],
              },
            ],
          },
          data: { lastReminderAttemptAt: reference },
        });
        return claim.count > 0;
      });

      if (!claimed) {
        skipped += 1;
        continue;
      }

      processed += 1;

      try {
        const bytes = await readTechnicianInvoicePdf(this.drive, candidate.objectKey);
        if (!bytes || bytes.byteLength > MAX_TECHNICIAN_INVOICE_EMAIL_BYTES) {
          throw new Error('INVOICE_PDF_UNAVAILABLE_FOR_REMINDER');
        }

        const nextDay = candidate.reminderCount + 1;
        const techName =
          candidate.order.technician?.name ?? candidate.order.technicianNameSnapshot ?? 'Técnico';
        const techKey =
          candidate.order.technician?.externalKey ??
          candidate.order.technicianExternalKeySnapshot ??
          null;
        const amountStr =
          toDecimalString(candidate.confirmedTotal) ??
          toDecimalString(candidate.order.pricingTotalWithIva) ??
          '0.00';
        const hasDiscrepancy = candidate.validationStatus === 'MISMATCH';

        const subject = `[Recordatorio día ${nextDay}] Pendiente de comprobante de pago — Factura de técnico - Orden ${candidate.order.folio} - ${techName} ($${amountStr} MXN)`;
        const text = [
          `Recordatorio diario #${nextDay}: esta factura sigue pendiente de comprobante de pago para finalizar el proceso.`,
          '',
          `Orden: ${candidate.order.folio}`,
          `Técnico: ${techName}${techKey ? ` (${techKey})` : ''}`,
          ...(candidate.invoiceFolio ? [`Folio de factura: ${candidate.invoiceFolio}`] : []),
          `Total factura: $${amountStr} MXN`,
          `Total esperado de la orden (+IVA 16%): $${toDecimalString(candidate.order.pricingTotalWithIva) ?? '—'} MXN`,
          ...(hasDiscrepancy
            ? [
                `Nota: esta factura fue enviada con discrepancias${candidate.validationNotes ? ` (${candidate.validationNotes})` : ''}.`,
              ]
            : []),
          `Enviada inicialmente el: ${sentLocal.dateKey}`,
          `Archivo adjunto: ${candidate.fileName}`,
          '',
          'Este recordatorio se enviará diariamente hasta que se cargue el comprobante de pago en la plataforma.',
        ].join('\n');

        const delivered = await this.sender.send({
          recipient,
          subject,
          text,
          attachment: {
            fileName: candidate.fileName,
            contentType: 'application/pdf',
            content: bytes,
          },
        });

        await this.prisma.$transaction(async (tx) => {
          await tx.technicianInvoice.update({
            where: { id: candidate.id },
            data: {
              reminderCount: nextDay,
              lastReminderSentAt: reference,
              lastReminderDateKey: nowLocal.dateKey,
              lastMessageId: delivered.messageId,
            },
          });

          await tx.auditLog.create({
            data: {
              action: 'TECHNICIAN_INVOICE_PAYMENT_REMINDER_SENT',
              entityType: 'Order',
              entityId: candidate.orderId,
              after: {
                technicianInvoiceId: candidate.id,
                reminderCount: nextDay,
                reminderDateKey: nowLocal.dateKey,
                recipient,
                messageId: delivered.messageId,
              } as Prisma.InputJsonValue,
            },
          });
        });

        sent += 1;
      } catch {
        failed += 1;
        logger.error('Falló el envío de recordatorio diario de factura pendiente de pago', {
          orderId: candidate.orderId,
          technicianInvoiceId: candidate.id,
        });
        await this.prisma.auditLog.create({
          data: {
            action: 'TECHNICIAN_INVOICE_PAYMENT_REMINDER_FAILED',
            entityType: 'Order',
            entityId: candidate.orderId,
            after: {
              technicianInvoiceId: candidate.id,
              reminderDateKey: nowLocal.dateKey,
              recipient,
              failureCode: 'DELIVERY_UNCONFIRMED',
            } as Prisma.InputJsonValue,
          },
        });
      }
    }

    return { processed, sent, failed, skipped };
  }

  private buildContext(
    order: OrderWithInvoice,
    adminRecipientEmail: string | null,
    duplicateOrderFolios: readonly string[],
    nonInvoicingPayoutEnabledFrom: Date | null = null,
    discrepancyRecipientEmail: string | null = null,
    invoiceReminderTime = '09:00',
  ): TechnicianInvoiceContext {
    const eligibility = evaluateEligibility(order);
    const expectedPricing = resolveExpectedPricing(order);
    const invoice = order.technicianInvoice;
    const isPricingStale = isPricingStaleForInvoice(invoice, expectedPricing);
    const emailConfigured = this.sender !== undefined;
    const isSent = invoice?.emailStatus === 'SENT';

    const paymentMode =
      order.nonInvoicingPayoutItem ||
      (!invoice && order.technician && order.technician.issuesInvoice === false)
        ? 'CONSOLIDATED'
        : 'INVOICE';

    let consolidatedPayout: TechnicianInvoiceContext['consolidatedPayout'] = null;
    if (paymentMode === 'CONSOLIDATED') {
      const payoutItem = order.nonInvoicingPayoutItem;
      const orderAmount =
        order.pricingTotal !== null && order.pricingTotal !== undefined
          ? toFixedDecimal(order.pricingTotal).toFixed(2)
          : null;
      const effectiveDate = order.completedAt ?? order.scheduledAt;
      const hasEligibleStatusAndAmount =
        (order.status === 'COMPLETED' || order.status === 'FAILED_APPOINTMENT') &&
        order.pricingTotal !== null &&
        order.pricingTotal !== undefined &&
        toFixedDecimal(order.pricingTotal).greaterThan(0);

      if (payoutItem) {
        consolidatedPayout = {
          amount: toFixedDecimal(payoutItem.amountSnapshot).toFixed(2),
          technicianInvoice: order.technician?.invoice ?? null,
          status:
            payoutItem.batch.emailStatus === 'SENT'
              ? 'SENT'
              : payoutItem.batch.emailStatus === 'FAILED'
                ? 'FAILED'
                : 'BATCH_PENDING',
          batchId: payoutItem.batch.id,
          batchCode: payoutItem.batch.batchCode,
          triggerType: payoutItem.batch.triggerType,
          sentAt: payoutItem.batch.sentAt?.toISOString() ?? null,
          sentToEmail: payoutItem.batch.recipientEmail,
          lastErrorMessage: payoutItem.batch.lastErrorMessage,
        };
      } else if (!hasEligibleStatusAndAmount) {
        consolidatedPayout = {
          amount: orderAmount,
          technicianInvoice: order.technician?.invoice ?? null,
          status: 'NOT_ELIGIBLE',
          batchId: null,
          batchCode: null,
          triggerType: null,
          sentAt: null,
          sentToEmail: null,
          lastErrorMessage: null,
        };
      } else if (
        nonInvoicingPayoutEnabledFrom &&
        effectiveDate &&
        effectiveDate.getTime() < nonInvoicingPayoutEnabledFrom.getTime()
      ) {
        consolidatedPayout = {
          amount: orderAmount,
          technicianInvoice: order.technician?.invoice ?? null,
          status: 'EXCLUDED_BY_START_DATE',
          batchId: null,
          batchCode: null,
          triggerType: null,
          sentAt: null,
          sentToEmail: null,
          lastErrorMessage: null,
        };
      } else {
        consolidatedPayout = {
          amount: orderAmount,
          technicianInvoice: order.technician?.invoice ?? null,
          status: 'PENDING',
          batchId: null,
          batchCode: null,
          triggerType: null,
          sentAt: null,
          sentToEmail: null,
          lastErrorMessage: null,
        };
      }
    }

    const canUpload = eligibility.eligible && !isSent;
    const canValidate = eligibility.eligible && invoice !== null && !isSent;
    const isReviewed =
      invoice !== null &&
      (invoice.validationStatus === 'VALIDATED' || invoice.validationStatus === 'MISMATCH');
    const canSend =
      eligibility.eligible &&
      isReviewed &&
      !isSent &&
      !isPricingStale &&
      emailConfigured &&
      Boolean(adminRecipientEmail);
    const canUploadPaymentReceipt =
      invoice !== null &&
      invoice.emailStatus === 'SENT' &&
      invoice.paymentStatus !== 'PAID';

    return {
      orderId: order.id,
      orderFolio: order.folio,
      orderStatus: order.status,
      eligible: eligibility.eligible,
      ineligibleReason: eligibility.ineligibleReason,
      expectedPricing,
      isPricingStale,
      canUpload,
      canValidate,
      canSend,
      canUploadPaymentReceipt,
      adminRecipientEmail,
      discrepancyRecipientEmail,
      invoiceReminderTime,
      emailConfigured,
      paymentMode,
      consolidatedPayout,
      invoice: invoice
        ? serializeInvoice(
            invoice,
            expectedPricing,
            duplicateOrderFolios,
            this.expectedRecipientRfc,
          )
        : null,
    };
  }

  private toPortalOrder(order: OrderWithInvoice): TechnicianPortalInvoiceOrder {
    const expectedPricing = resolveExpectedPricing(order);
    if (!expectedPricing) {
      throw new AppError(
        409,
        'TECHNICIAN_INVOICE_INELIGIBLE',
        'La orden no tiene un importe válido para facturar.',
      );
    }

    const invoice = order.technicianInvoice;
    const isSent = invoice?.emailStatus === 'SENT';
    const isPaid = isSent && invoice?.paymentStatus === 'PAID';
    const isPricingStale =
      invoice !== null &&
      !isSent &&
      invoice.expectedPricingVersion !== null &&
      invoice.expectedPricingVersion !== (order.pricingVersion ?? 1);

    let status: TechnicianPortalInvoiceStatus;
    if (!invoice) {
      status = 'MISSING';
    } else if (isPaid) {
      status = 'PAID';
    } else if (isSent) {
      status = 'AWAITING_PAYMENT';
    } else if (isPricingStale) {
      status = 'STALE';
    } else if (invoice.validationStatus === 'VALIDATED') {
      status = 'VALIDATED';
    } else if (invoice.validationStatus === 'MISMATCH') {
      status = 'MISMATCH';
    } else {
      status = 'PENDING_REVIEW';
    }

    return {
      orderId: order.id,
      folio: order.folio,
      serviceType: order.serviceType,
      orderStatus: order.status === 'FAILED_APPOINTMENT' ? 'FAILED_APPOINTMENT' : 'COMPLETED',
      clientName: order.clientNameSnapshot,
      scheduledAt: order.scheduledAt.toISOString(),
      completedAt: order.completedAt ? order.completedAt.toISOString() : null,
      expectedPricing,
      status,
      canUpload: !isSent,
      isPricingStale,
      invoice: invoice
        ? {
            fileName: invoice.fileName,
            invoiceFolio: invoice.invoiceFolio,
            uploadedAt: invoice.createdAt.toISOString(),
            confirmedTotal: toDecimalString(invoice.confirmedTotal),
            hasDiscrepancy: invoice.validationStatus === 'MISMATCH',
            discrepancySummary:
              invoice.validationStatus === 'MISMATCH' ? invoice.validationNotes : null,
            paymentReceiptUploadedAt: invoice.paymentReceiptUploadedAt
              ? invoice.paymentReceiptUploadedAt.toISOString()
              : null,
          }
        : null,
    };
  }

  public async listPortalOrders(actorUserId: string): Promise<TechnicianPortalInvoicesResponse> {
    await assertIndividualTechnician(
      this.prisma,
      { id: actorUserId, role: 'TECHNICIAN' },
      'Solo las cuentas de técnico individual pueden subir facturas.',
    );

    const user = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: {
        technicianId: true,
        technician: {
          select: {
            id: true,
            name: true,
            externalKey: true,
            issuesInvoice: true,
          },
        },
      },
    });
    if (!user?.technicianId || !user.technician) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Esta cuenta no tiene un técnico individual vinculado.',
      );
    }

    const technician = user.technician;
    if (!technician.issuesInvoice) {
      return { technician, orders: [] };
    }

    const orders = await this.prisma.order.findMany({
      where: {
        technicianId: technician.id,
        status: { in: ['COMPLETED', 'FAILED_APPOINTMENT'] },
        pricingTotal: { gt: 0 },
        nonInvoicingPayoutItem: { is: null },
      },
      orderBy: [{ completedAt: 'desc' }, { scheduledAt: 'desc' }],
      select: orderWithInvoiceSelect,
    });

    return {
      technician,
      orders: orders.map((order) => this.toPortalOrder(order)),
    };
  }

  public async uploadForTechnician(
    orderId: string,
    actorUserId: string,
    rawFileName: string | null,
    bytes: Uint8Array,
  ): Promise<TechnicianPortalInvoiceOrder> {
    await assertIndividualTechnician(
      this.prisma,
      { id: actorUserId, role: 'TECHNICIAN' },
      'Solo las cuentas de técnico individual pueden subir facturas.',
    );
    await assertOrderAccess(
      this.prisma,
      { id: actorUserId, role: 'TECHNICIAN' },
      orderId,
      'Solo puedes subir facturas de tus propias órdenes.',
    );

    await this.upload(orderId, actorUserId, rawFileName, bytes);

    const uploadedOrder = await this.requireOrder(orderId);
    const config = await this.scheduleService.getConfig();
    const adminRecipientEmail = config.adminRecipientEmail?.trim() || null;
    const duplicateOrderFolios = await this.findDuplicateOrderFolios(
      uploadedOrder.id,
      uploadedOrder.technicianInvoice?.satUuid ?? null,
    );

    const evaluation = evaluatePortalAutoSend({
      order: uploadedOrder,
      duplicateOrderFolios,
      expectedRecipientRfc: this.expectedRecipientRfc,
      emailConfigured: this.sender !== undefined,
      adminRecipientEmail,
      bytesLength: bytes.byteLength,
    });

    if (!evaluation.eligible) {
      await this.prisma.auditLog.create({
        data: {
          action: 'TECHNICIAN_INVOICE_AUTO_SEND_SKIPPED',
          actorUserId,
          entityType: 'Order',
          entityId: uploadedOrder.id,
          after: {
            technicianInvoiceId: uploadedOrder.technicianInvoice?.id ?? null,
            reasons: evaluation.reasons,
          } as Prisma.InputJsonValue,
        },
      });
      return this.toPortalOrder(uploadedOrder);
    }

    const invoice = uploadedOrder.technicianInvoice!;
    const validatedAt = new Date();
    const expectedSubtotal = toFixedDecimal(evaluation.expected.subtotal);
    const expectedIva = toFixedDecimal(evaluation.expected.ivaAmount);
    const expectedTotal = toFixedDecimal(evaluation.expected.totalWithIva);

    await this.prisma.$transaction(async (tx) => {
      await tx.technicianInvoice.update({
        where: { id: invoice.id },
        data: {
          invoiceFolio: evaluation.invoiceFolio,
          confirmedSubtotal: evaluation.confirmed.subtotal,
          confirmedIva: evaluation.confirmed.iva,
          confirmedTotal: evaluation.confirmed.total,
          expectedPricingVersion: evaluation.expected.pricingVersion,
          expectedSubtotal,
          expectedIva,
          expectedTotal,
          validationStatus: 'VALIDATED',
          validationNotes: AUTO_VALIDATION_NOTE,
          validatedById: null,
          validatedAt,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'TECHNICIAN_INVOICE_AUTO_VALIDATED',
          actorUserId,
          entityType: 'Order',
          entityId: uploadedOrder.id,
          after: {
            technicianInvoiceId: invoice.id,
            invoiceFolio: evaluation.invoiceFolio,
            confirmedSubtotal: evaluation.confirmed.subtotal.toFixed(2),
            confirmedIva: evaluation.confirmed.iva.toFixed(2),
            confirmedTotal: evaluation.confirmed.total.toFixed(2),
            expectedPricingVersion: evaluation.expected.pricingVersion,
            satUuid: invoice.satUuid,
            satVerificationStatus: invoice.satVerificationStatus,
          } as Prisma.InputJsonValue,
        },
      });
    });

    await this.deliverInvoiceEmail(orderId, actorUserId, {
      sentById: null,
      prefetchedBytes: bytes,
    });

    const finalOrder = await this.requireOrder(orderId);
    return this.toPortalOrder(finalOrder);
  }

  public async getFileForTechnician(orderId: string, actorUserId: string) {
    await assertIndividualTechnician(
      this.prisma,
      { id: actorUserId, role: 'TECHNICIAN' },
      'Solo las cuentas de técnico individual pueden consultar facturas.',
    );
    await assertOrderAccess(
      this.prisma,
      { id: actorUserId, role: 'TECHNICIAN' },
      orderId,
      'Solo puedes consultar facturas de tus propias órdenes.',
    );
    return this.getFile(orderId);
  }
}
