import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import {
  doesTechnicianIssueInvoice,
  NonInvoicingPayoutSummarySchema,
  OrderListQuerySchema,
  UpdateTechnicalReportSyncScheduleSchema,
} from './index.js';

describe('doesTechnicianIssueInvoice', () => {
  it('returns true for si/sí variants and prefixed notes', () => {
    expect(doesTechnicianIssueInvoice('Sí')).toBe(true);
    expect(doesTechnicianIssueInvoice('SI')).toBe(true);
    expect(doesTechnicianIssueInvoice('  si  ')).toBe(true);
    expect(doesTechnicianIssueInvoice('Sí (RESICO)')).toBe(true);
    expect(doesTechnicianIssueInvoice('si, factura mensual')).toBe(true);
    expect(doesTechnicianIssueInvoice('Sí - persona moral')).toBe(true);
  });

  it('returns false for no, esquema, empty, null, and unrelated text', () => {
    expect(doesTechnicianIssueInvoice('No')).toBe(false);
    expect(doesTechnicianIssueInvoice('no')).toBe(false);
    expect(doesTechnicianIssueInvoice('Esquema')).toBe(false);
    expect(doesTechnicianIssueInvoice('ESQUEMA')).toBe(false);
    expect(doesTechnicianIssueInvoice('Sin factura')).toBe(false);
    expect(doesTechnicianIssueInvoice('silla')).toBe(false);
    expect(doesTechnicianIssueInvoice('')).toBe(false);
    expect(doesTechnicianIssueInvoice('   ')).toBe(false);
    expect(doesTechnicianIssueInvoice(null)).toBe(false);
    expect(doesTechnicianIssueInvoice(undefined)).toBe(false);
  });
});

describe('non-invoicing payout contract schemas', () => {
  it('validates schedule threshold and start date fields', () => {
    const parsed = v.parse(UpdateTechnicalReportSyncScheduleSchema, {
      adminRecipientEmail: 'admin@example.com',
      consolidatedRecipientEmail: null,
      cutoffWeekday: 2,
      syncWeekday: 3,
      syncTime: '17:00',
      timeZone: 'America/Hermosillo',
      nonInvoicingPayoutLimit: 5000.25,
      nonInvoicingPayoutEnabledFrom: '2026-12-29T12:00:00.000Z',
    });

    expect(parsed.nonInvoicingPayoutLimit).toBe(5000.25);
    expect(parsed.nonInvoicingPayoutEnabledFrom).toBe('2026-12-29T12:00:00.000Z');

    const disabled = v.parse(UpdateTechnicalReportSyncScheduleSchema, {
      cutoffWeekday: 2,
      syncWeekday: 3,
      syncTime: '17:00',
      timeZone: 'America/Hermosillo',
      nonInvoicingPayoutLimit: null,
      nonInvoicingPayoutEnabledFrom: '',
    });

    expect(disabled.nonInvoicingPayoutLimit).toBeNull();
    expect(disabled.nonInvoicingPayoutEnabledFrom).toBeNull();
  });

  it('rejects non-positive or >2-decimal payout limits', () => {
    expect(
      v.safeParse(UpdateTechnicalReportSyncScheduleSchema, {
        cutoffWeekday: 2,
        syncWeekday: 3,
        syncTime: '17:00',
        timeZone: 'America/Hermosillo',
        nonInvoicingPayoutLimit: 0,
      }).success,
    ).toBe(false);

    expect(
      v.safeParse(UpdateTechnicalReportSyncScheduleSchema, {
        cutoffWeekday: 2,
        syncWeekday: 3,
        syncTime: '17:00',
        timeZone: 'America/Hermosillo',
        nonInvoicingPayoutLimit: 100.123,
      }).success,
    ).toBe(false);
  });

  it('supports consolidated invoice filters in OrderListQuerySchema', () => {
    expect(
      v.parse(OrderListQuerySchema, { technicianInvoiceFilter: 'CONSOLIDATED_PENDING' })
        .technicianInvoiceFilter,
    ).toBe('CONSOLIDATED_PENDING');
    expect(
      v.parse(OrderListQuerySchema, { technicianInvoiceFilter: 'CONSOLIDATED_SENT' })
        .technicianInvoiceFilter,
    ).toBe('CONSOLIDATED_SENT');
  });

  it('validates NonInvoicingPayoutSummarySchema', () => {
    const summary = v.parse(NonInvoicingPayoutSummarySchema, {
      pendingTotalAmount: '5200.00',
      pendingOrdersCount: 2,
      pendingTechniciansCount: 1,
      thresholdLimit: '5000.00',
      enabledFrom: '2026-12-01T00:00:00.000Z',
      thresholdReached: true,
      adminRecipientEmail: 'admin@example.com',
      emailConfigured: true,
      nextCutoffSyncAt: '2026-12-30T23:00:00.000Z',
      technicians: [
        {
          technicianId: '11111111-1111-4111-8111-111111111111',
          technicianName: 'Carlos Pérez',
          technicianInvoice: 'No',
          ordersCount: 2,
          totalAmount: '5200.00',
        },
      ],
      pendingOrders: [
        {
          orderId: '22222222-2222-4222-8222-222222222222',
          folio: 'ORD-001',
          status: 'COMPLETED',
          serviceType: 'INSTALLATION',
          clientName: 'Cliente Demo',
          technicianId: '11111111-1111-4111-8111-111111111111',
          technicianName: 'Carlos Pérez',
          technicianInvoice: 'No',
          completedAt: '2026-12-28T10:00:00.000Z',
          amount: '5200.00',
        },
      ],
    });

    expect(summary.thresholdReached).toBe(true);
  });
});
