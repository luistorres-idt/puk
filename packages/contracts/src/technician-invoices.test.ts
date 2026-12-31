import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { OrderListQuerySchema } from './orders.js';
import {
  SendTechnicianInvoiceEmailResultSchema,
  TechnicianInvoiceContextSchema,
  TechnicianPortalInvoicesResponseSchema,
  ValidateTechnicianInvoiceSchema,
} from './technician-invoices.js';

describe('technician invoice contracts', () => {
  it('accepts valid validation amounts up to 2 decimals and trims optional text to null', () => {
    const parsed = v.parse(ValidateTechnicianInvoiceSchema, {
      subtotal: 1000,
      iva: 160,
      total: 1160,
      invoiceFolio: '  F-001  ',
      notes: '   ',
    });

    expect(parsed).toEqual({
      subtotal: 1000,
      iva: 160,
      total: 1160,
      invoiceFolio: 'F-001',
      notes: null,
    });
  });

  it('rejects negative amounts, >2 decimals, out-of-range values, and extra properties', () => {
    expect(
      v.safeParse(ValidateTechnicianInvoiceSchema, { subtotal: -1, iva: 0, total: 0 }).success,
    ).toBe(false);
    expect(
      v.safeParse(ValidateTechnicianInvoiceSchema, { subtotal: 10.123, iva: 1.62, total: 11.74 })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(ValidateTechnicianInvoiceSchema, {
        subtotal: 100_000_000,
        iva: 0,
        total: 100_000_000,
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(ValidateTechnicianInvoiceSchema, {
        subtotal: 100,
        iva: 16,
        total: 116,
        unexpected: true,
      }).success,
    ).toBe(false);
  });

  it('validates technician invoice context and email result schemas', () => {
    const context = v.parse(TechnicianInvoiceContextSchema, {
      orderId: '00000000-0000-4000-8000-000000000001',
      orderFolio: 'OS-0001',
      orderStatus: 'COMPLETED',
      eligible: true,
      ineligibleReason: null,
      expectedPricing: {
        pricingVersion: 1,
        subtotal: '1000.00',
        ivaRate: '0.1600',
        ivaAmount: '160.00',
        totalWithIva: '1160.00',
      },
      isPricingStale: false,
      canUpload: true,
      canValidate: false,
      canSend: false,
      canUploadPaymentReceipt: false,
      adminRecipientEmail: 'admin@example.com',
      discrepancyRecipientEmail: 'alertas@example.com',
      invoiceReminderTime: '09:00',
      emailConfigured: true,
      invoice: null,
    });

    expect(context.eligible).toBe(true);

    const failedResult = v.parse(SendTechnicianInvoiceEmailResultSchema, {
      attemptId: '00000000-0000-4000-8000-000000000002',
      status: 'FAILED',
      recipient: 'admin@example.com',
      failureCode: 'DELIVERY_UNCONFIRMED',
      discrepancyAlertStatus: 'NOT_NEEDED',
    });
    expect(failedResult.status).toBe('FAILED');

    const withSat = v.parse(TechnicianInvoiceContextSchema, {
      ...context,
      invoice: {
        id: '00000000-0000-4000-8000-000000000010',
        orderId: context.orderId,
        fileName: 'factura.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1200,
        checksum: 'abc',
        extractionStatus: 'EXTRACTED',
        extractedSubtotal: '1000.00',
        extractedIva: '160.00',
        extractedTotal: '1160.00',
        extractedFolio: 'FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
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
        validatedByName: null,
        validatedAt: null,
        emailStatus: 'NOT_SENT',
        sentToEmail: null,
        sentAt: null,
        sentById: null,
        sentByName: null,
        lastMessageId: null,
        paymentStatus: 'PENDING_PAYMENT',
        paymentReceiptFileName: null,
        paymentReceiptMimeType: null,
        paymentReceiptSizeBytes: null,
        paymentReceiptNotes: null,
        paymentReceiptUploadedById: null,
        paymentReceiptUploadedByName: null,
        paymentReceiptUploadedAt: null,
        reminderCount: 0,
        lastReminderSentAt: null,
        discrepancyAlertSentAt: null,
        discrepancyAlertRecipient: null,
        satUuid: 'FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
        satIssuerRfc: 'AAA010101AAA',
        satRecipientRfc: 'BBB020202BBB',
        satTotal: '1160.00',
        satVerificationStatus: 'VERIFIED_ACTIVE',
        satStatusCode: 'S - Comprobante obtenido satisfactoriamente.',
        satEstado: 'Vigente',
        satEsCancelable: 'Cancelable sin aceptación',
        satEstatusCancelacion: null,
        satValidacionEfos: '200',
        satCheckedAt: '2026-12-28T18:00:00.000Z',
        duplicateOrderFolios: [],
        satWarnings: [],
        uploadedById: '00000000-0000-4000-8000-000000000099',
        uploadedByName: 'Admin',
        createdAt: '2026-12-28T18:00:00.000Z',
        updatedAt: '2026-12-28T18:00:00.000Z',
        comparison: null,
      },
    });
    expect(withSat.invoice?.satVerificationStatus).toBe('VERIFIED_ACTIVE');
  });

  it('accepts supported technicianInvoiceFilter values on order list queries and rejects invalid ones', () => {
    for (const filter of [
      'MISSING',
      'IN_PROGRESS',
      'SENT',
      'AWAITING_PAYMENT',
      'PAID',
      'CONSOLIDATED_PENDING',
      'CONSOLIDATED_SENT',
    ] as const) {
      expect(v.parse(OrderListQuerySchema, { technicianInvoiceFilter: filter })).toEqual({
        technicianInvoiceFilter: filter,
      });
    }
    expect(
      v.safeParse(OrderListQuerySchema, { technicianInvoiceFilter: 'INVALID' }).success,
    ).toBe(false);
  });

  it('validates technician portal invoices response without exposing admin recipient fields', () => {
    const parsed = v.parse(TechnicianPortalInvoicesResponseSchema, {
      technician: {
        id: '00000000-0000-4000-8000-000000000050',
        name: 'Roberto Vázquez',
        externalKey: 'TEC-0050',
        issuesInvoice: true,
      },
      orders: [
        {
          orderId: '00000000-0000-4000-8000-000000000001',
          folio: 'OS-1001',
          serviceType: 'INSTALLATION',
          orderStatus: 'COMPLETED',
          clientName: 'Cliente Norte',
          scheduledAt: '2026-12-28T17:00:00.000Z',
          completedAt: '2026-12-28T18:00:00.000Z',
          expectedPricing: {
            pricingVersion: 1,
            subtotal: '1000.00',
            ivaRate: '0.1600',
            ivaAmount: '160.00',
            totalWithIva: '1160.00',
          },
          status: 'MISMATCH',
          canUpload: true,
          isPricingStale: false,
          invoice: {
            fileName: 'factura.pdf',
            invoiceFolio: 'FAC-1',
            uploadedAt: '2026-12-28T19:00:00.000Z',
            confirmedTotal: '1165.00',
            hasDiscrepancy: true,
            discrepancySummary: 'Diferencia en IVA: $5.00 MXN.',
            paymentReceiptUploadedAt: null,
          },
        },
      ],
    });
    expect(parsed.orders).toHaveLength(1);
    expect(parsed.orders[0]?.status).toBe('MISMATCH');
  });
});
