import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../middleware/error-handler.js';
import type { Role } from '../../auth/capabilities.js';
import type { TechnicianInvoiceService } from './technician-invoice.service.js';
import {
  createTechnicianInvoicePortalRouter,
  createTechnicianInvoicesRouter,
} from './technician-invoices.router.js';

const ORDER_ID = '00000000-0000-4000-8000-000000000001';

function buildApp(role: Role, service: Partial<TechnicianInvoiceService>) {
  const app = express();
  app.use(express.json());
  const requireAccess: RequestHandler = (req, _res, next) => {
    req.auth = { userId: '00000000-0000-4000-8000-000000000099', role };
    next();
  };
  app.use(
    '/api/v1/orders',
    createTechnicianInvoicesRouter({
      technicianInvoiceService: service as TechnicianInvoiceService,
      requireAccess,
    }),
  );
  app.use(
    '/api/v1/technician-invoices',
    createTechnicianInvoicePortalRouter({
      technicianInvoiceService: service as TechnicianInvoiceService,
      requireAccess,
    }),
  );
  app.use(errorHandler);
  return app;
}

describe('technician invoices router', () => {
  it.each(['TECHNICIAN', 'BILLING'] as const)('forbids %s on all endpoints', async (role) => {
    const app = buildApp(role, {
      getContext: vi.fn(),
      upload: vi.fn(),
      getFile: vi.fn(),
      validate: vi.fn(),
      verifySat: vi.fn(),
      sendEmail: vi.fn(),
      uploadPaymentReceipt: vi.fn(),
      getPaymentReceiptFile: vi.fn(),
    });

    expect((await request(app).get(`/api/v1/orders/${ORDER_ID}/technician-invoice`)).status).toBe(
      403,
    );
    expect(
      (
        await request(app)
          .put(`/api/v1/orders/${ORDER_ID}/technician-invoice`)
          .set('Content-Type', 'application/pdf')
          .send(Buffer.from('%PDF-1.4'))
      ).status,
    ).toBe(403);
    expect(
      (await request(app).get(`/api/v1/orders/${ORDER_ID}/technician-invoice/file`)).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/orders/${ORDER_ID}/technician-invoice/validate`)
          .send({ subtotal: 100, iva: 16, total: 116 })
      ).status,
    ).toBe(403);
    expect(
      (await request(app).post(`/api/v1/orders/${ORDER_ID}/technician-invoice/verify-sat`)).status,
    ).toBe(403);
    expect(
      (await request(app).post(`/api/v1/orders/${ORDER_ID}/technician-invoice/send`)).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .put(`/api/v1/orders/${ORDER_ID}/technician-invoice/payment-receipt`)
          .set('Content-Type', 'application/pdf')
          .send(Buffer.from('%PDF-1.4'))
      ).status,
    ).toBe(403);
    expect(
      (await request(app).get(`/api/v1/orders/${ORDER_ID}/technician-invoice/payment-receipt/file`))
        .status,
    ).toBe(403);
  });

  it('allows ADMIN operations and streams inline PDF headers', async () => {
    const service = {
      getContext: vi.fn(async () => ({ eligible: true })),
      upload: vi.fn(async () => ({ eligible: true, uploaded: true })),
      getFile: vi.fn(async () => ({
        bytes: new Uint8Array(Buffer.from('%PDF-1.4 test')),
        fileName: 'factura-os-1.pdf',
        mimeType: 'application/pdf',
      })),
      validate: vi.fn(async () => ({ eligible: true, validated: true })),
      verifySat: vi.fn(async () => ({ eligible: true, verifiedSat: true })),
      sendEmail: vi.fn(async () => ({
        attemptId: '00000000-0000-4000-8000-000000000002',
        status: 'SENT',
        recipient: 'pagos@example.com',
      })),
      uploadPaymentReceipt: vi.fn(async () => ({ eligible: true, paid: true })),
      getPaymentReceiptFile: vi.fn(async () => ({
        bytes: new Uint8Array(Buffer.from('%PDF-1.4 receipt')),
        fileName: 'comprobante-os-1.pdf',
        mimeType: 'application/pdf',
      })),
    };
    const app = buildApp('ADMIN', service as unknown as Partial<TechnicianInvoiceService>);

    expect((await request(app).get(`/api/v1/orders/${ORDER_ID}/technician-invoice`)).status).toBe(
      200,
    );

    const uploadRes = await request(app)
      .put(`/api/v1/orders/${ORDER_ID}/technician-invoice`)
      .set('Content-Type', 'application/pdf')
      .set('X-File-Name', encodeURIComponent('mi factura.pdf'))
      .send(Buffer.from('%PDF-1.4 test'));
    expect(uploadRes.status).toBe(200);
    expect(service.upload).toHaveBeenCalledWith(
      ORDER_ID,
      '00000000-0000-4000-8000-000000000099',
      'mi factura.pdf',
      expect.any(Buffer),
    );

    const fileRes = await request(app).get(`/api/v1/orders/${ORDER_ID}/technician-invoice/file`);
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers['content-type']).toMatch(/application\/pdf/);
    expect(fileRes.headers['content-disposition']).toBe('inline; filename="factura-os-1.pdf"');
    expect(fileRes.headers['cache-control']).toBe('private, no-store');

    const badValidate = await request(app)
      .post(`/api/v1/orders/${ORDER_ID}/technician-invoice/validate`)
      .send({ subtotal: 100.123, iva: 16, total: 116 });
    expect(badValidate.status).toBe(400);

    expect(
      (
        await request(app)
          .post(`/api/v1/orders/${ORDER_ID}/technician-invoice/validate`)
          .send({ subtotal: 100, iva: 16, total: 116 })
      ).status,
    ).toBe(200);
    expect(
      (await request(app).post(`/api/v1/orders/${ORDER_ID}/technician-invoice/verify-sat`)).status,
    ).toBe(200);
    expect(
      (await request(app).post(`/api/v1/orders/${ORDER_ID}/technician-invoice/send`)).status,
    ).toBe(200);

    const receiptUploadRes = await request(app)
      .put(`/api/v1/orders/${ORDER_ID}/technician-invoice/payment-receipt`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', encodeURIComponent('comprobante.png'))
      .set('X-Receipt-Notes', encodeURIComponent('SPEI 9876'))
      .send(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(receiptUploadRes.status).toBe(200);
    expect(service.uploadPaymentReceipt).toHaveBeenCalledWith(
      ORDER_ID,
      '00000000-0000-4000-8000-000000000099',
      'comprobante.png',
      expect.any(Buffer),
      'SPEI 9876',
    );

    const receiptFileRes = await request(app).get(
      `/api/v1/orders/${ORDER_ID}/technician-invoice/payment-receipt/file`,
    );
    expect(receiptFileRes.status).toBe(200);
    expect(receiptFileRes.headers['content-type']).toMatch(/application\/pdf/);
    expect(receiptFileRes.headers['content-disposition']).toBe(
      'inline; filename="comprobante-os-1.pdf"',
    );
  });

  it('allows individual TECHNICIAN on portal routes and forbids ADMIN and BILLING', async () => {
    const portalOrder = { orderId: ORDER_ID, folio: 'OS-1001', status: 'MISSING' };
    const service = {
      listPortalOrders: vi.fn(async () => ({ technician: { id: ORDER_ID, name: 'Tech', externalKey: null, issuesInvoice: true }, orders: [portalOrder] })),
      uploadForTechnician: vi.fn(async () => portalOrder),
      getFileForTechnician: vi.fn(async () => ({
        bytes: new Uint8Array(Buffer.from('%PDF-1.4 tech')),
        fileName: 'factura-tech.pdf',
        mimeType: 'application/pdf',
      })),
    };

    const techApp = buildApp('TECHNICIAN', service as unknown as Partial<TechnicianInvoiceService>);
    expect((await request(techApp).get('/api/v1/technician-invoices/my-orders')).status).toBe(200);
    const upRes = await request(techApp)
      .put(`/api/v1/technician-invoices/my-orders/${ORDER_ID}`)
      .set('Content-Type', 'application/pdf')
      .set('X-File-Name', encodeURIComponent('mi factura.pdf'))
      .send(Buffer.from('%PDF-1.4 tech'));
    expect(upRes.status).toBe(200);
    expect(service.uploadForTechnician).toHaveBeenCalledWith(
      ORDER_ID,
      '00000000-0000-4000-8000-000000000099',
      'mi factura.pdf',
      expect.any(Buffer),
    );
    const fileRes = await request(techApp).get(
      `/api/v1/technician-invoices/my-orders/${ORDER_ID}/file`,
    );
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers['cache-control']).toBe('private, no-store');

    const adminApp = buildApp('ADMIN', service as unknown as Partial<TechnicianInvoiceService>);
    const billingApp = buildApp('BILLING', service as unknown as Partial<TechnicianInvoiceService>);
    expect((await request(adminApp).get('/api/v1/technician-invoices/my-orders')).status).toBe(403);
    expect((await request(billingApp).get('/api/v1/technician-invoices/my-orders')).status).toBe(
      403,
    );
  });
});
