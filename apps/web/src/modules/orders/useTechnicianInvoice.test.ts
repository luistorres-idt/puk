import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createRenderer, defineComponent } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TechnicianInvoiceContext } from '@puk/contracts';
import {
  fetchTechnicianInvoiceContext,
  sendTechnicianInvoiceEmail,
  uploadTechnicianInvoicePaymentReceipt,
  uploadTechnicianInvoicePdf,
  validateTechnicianInvoice,
  verifyTechnicianInvoiceSat,
} from './technician-invoice.api.js';
import { useTechnicianInvoice } from './useTechnicianInvoice.js';

vi.mock('./technician-invoice.api.js', () => ({
  fetchTechnicianInvoiceContext: vi.fn(),
  uploadTechnicianInvoicePdf: vi.fn(),
  validateTechnicianInvoice: vi.fn(),
  verifyTechnicianInvoiceSat: vi.fn(),
  sendTechnicianInvoiceEmail: vi.fn(),
  uploadTechnicianInvoicePaymentReceipt: vi.fn(),
}));

const ORDER_ID = '00000000-0000-4000-8000-000000000001';

const baseContext: TechnicianInvoiceContext = {
  orderId: ORDER_ID,
  orderFolio: 'OS-1001',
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
  adminRecipientEmail: 'pagos@example.com',
  discrepancyRecipientEmail: 'alertas@example.com',
  invoiceReminderTime: '09:00',
  emailConfigured: true,
  invoice: null,
};

function setupComposable() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  let composable!: ReturnType<typeof useTechnicianInvoice>;
  const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
    patchProp: () => {},
    insert: () => {},
    remove: () => {},
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: () => {},
    setElementText: () => {},
    parentNode: () => null,
    nextSibling: () => null,
  });
  const app = renderer.createApp(
    defineComponent({
      setup() {
        composable = useTechnicianInvoice(ORDER_ID);
        return () => null;
      },
    }),
  );
  app.use(VueQueryPlugin, { queryClient });
  app.mount({});
  return { app, composable, queryClient };
}

describe('useTechnicianInvoice', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(fetchTechnicianInvoiceContext).mockResolvedValue(baseContext);
  });

  it('loads context and updates cache on upload and validation', async () => {
    const { app, composable, queryClient } = setupComposable();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const uploadedContext: TechnicianInvoiceContext = {
      ...baseContext,
      canValidate: true,
      invoice: {
        id: '00000000-0000-4000-8000-000000000010',
        orderId: ORDER_ID,
        fileName: 'factura.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1200,
        checksum: 'abc',
        extractionStatus: 'EXTRACTED',
        extractedSubtotal: '1000.00',
        extractedIva: '160.00',
        extractedTotal: '1160.00',
        extractedFolio: 'FAC-1',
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
        duplicateOrderFolios: [],
        satWarnings: [],
        uploadedById: '00000000-0000-4000-8000-000000000099',
        uploadedByName: 'Admin',
        createdAt: '2026-12-23T18:00:00.000Z',
        updatedAt: '2026-12-23T18:00:00.000Z',
        comparison: null,
      },
    };

    const file = new File(['%PDF-1.4'], 'factura.pdf', { type: 'application/pdf' });
    vi.mocked(uploadTechnicianInvoicePdf).mockResolvedValue(uploadedContext);
    await composable.upload.mutateAsync(file);

    expect(uploadTechnicianInvoicePdf).toHaveBeenCalledWith(ORDER_ID, file);
    expect(queryClient.getQueryData(['order-technician-invoice', ORDER_ID])).toEqual(
      uploadedContext,
    );

    const validatedContext: TechnicianInvoiceContext = {
      ...uploadedContext,
      canSend: true,
      invoice: { ...uploadedContext.invoice!, validationStatus: 'VALIDATED' },
    };
    vi.mocked(validateTechnicianInvoice).mockResolvedValue(validatedContext);
    await composable.validate.mutateAsync({ subtotal: 1000, iva: 160, total: 1160 });

    expect(validateTechnicianInvoice).toHaveBeenCalledWith(ORDER_ID, {
      subtotal: 1000,
      iva: 160,
      total: 1160,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['orders'] });

    const receiptFile = new File(['%PDF-1.4'], 'comprobante.pdf', { type: 'application/pdf' });
    const paidContext: TechnicianInvoiceContext = {
      ...validatedContext,
      canUploadPaymentReceipt: false,
      invoice: {
        ...validatedContext.invoice!,
        emailStatus: 'SENT',
        paymentStatus: 'PAID',
        paymentReceiptFileName: 'comprobante.pdf',
      },
    };
    vi.mocked(uploadTechnicianInvoicePaymentReceipt).mockResolvedValue(paidContext);
    await composable.uploadPaymentReceipt.mutateAsync({ file: receiptFile, notes: 'SPEI 123' });
    expect(uploadTechnicianInvoicePaymentReceipt).toHaveBeenCalledWith(
      ORDER_ID,
      receiptFile,
      'SPEI 123',
    );
    expect(queryClient.getQueryData(['order-technician-invoice', ORDER_ID])).toEqual(paidContext);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['order', ORDER_ID] });

    app.unmount();
  });

  it('invalidates order, invoice, and audit queries on send and surfaces send failures', async () => {
    const { app, composable, queryClient } = setupComposable();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    vi.mocked(sendTechnicianInvoiceEmail).mockResolvedValueOnce({
      attemptId: '00000000-0000-4000-8000-000000000002',
      status: 'SENT',
      recipient: 'pagos@example.com',
      messageId: 'msg-1',
    });

    const result = await composable.send.mutateAsync();
    expect(result.status).toBe('SENT');
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['order-technician-invoice', ORDER_ID],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['orders'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['order', ORDER_ID] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['order-audit', ORDER_ID] });

    vi.mocked(sendTechnicianInvoiceEmail).mockRejectedValueOnce(new Error('network error'));
    await expect(composable.send.mutateAsync()).rejects.toThrow('network error');

    app.unmount();
  });

  it('refreshes SAT verification metadata and invalidates audit query', async () => {
    const { app, composable, queryClient } = setupComposable();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const refreshed: TechnicianInvoiceContext = { ...baseContext, isPricingStale: false };
    vi.mocked(verifyTechnicianInvoiceSat).mockResolvedValueOnce(refreshed);

    await composable.verifySat.mutateAsync();
    expect(verifyTechnicianInvoiceSat).toHaveBeenCalledWith(ORDER_ID);
    expect(queryClient.getQueryData(['order-technician-invoice', ORDER_ID])).toEqual(refreshed);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['order-audit', ORDER_ID] });

    app.unmount();
  });
});
