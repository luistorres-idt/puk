import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../middleware/error-handler.js';
import type { NonInvoicingPayoutService } from './non-invoicing-payout.service.js';
import { createNonInvoicingPayoutsRouter } from './non-invoicing-payouts.router.js';

function createTestApp(role: 'ADMIN' | 'TECHNICIAN') {
  const service = {
    getSummary: vi.fn().mockResolvedValue({ pendingTotalAmount: '0.00', pendingOrdersCount: 0 }),
    listBatches: vi.fn().mockResolvedValue([]),
    getBatchDetail: vi.fn().mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111' }),
    exportBatchExcel: vi.fn().mockResolvedValue({
      fileName: 'Cuenta_Limite_CXP-LIM-20261229-ABCD.xlsx',
      content: new Uint8Array([80, 75, 3, 4]),
    }),
    dispatchManual: vi.fn().mockResolvedValue({ status: 'NO_ORDERS' }),
    retryFailedBatch: vi.fn().mockResolvedValue({ status: 'SENT' }),
  } as unknown as NonInvoicingPayoutService;

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/non-invoicing-payouts',
    createNonInvoicingPayoutsRouter({
      nonInvoicingPayoutService: service,
      requireAccess: (req, _res, next) => {
        req.auth = {
          userId: '99999999-9999-4999-8999-999999999999',
          role,
        };
        next();
      },
    }),
  );
  app.use(errorHandler);
  return { app, service };
}

describe('non-invoicing payouts router', () => {
  it('blocks TECHNICIAN access with 403', async () => {
    const { app } = createTestApp('TECHNICIAN');
    const response = await request(app).get('/api/v1/non-invoicing-payouts/summary');
    expect(response.status).toBe(403);
  });

  it('allows ADMIN to read summary, download Excel, dispatch, and retry', async () => {
    const { app, service } = createTestApp('ADMIN');
    const id = '11111111-1111-4111-8111-111111111111';

    const summary = await request(app).get('/api/v1/non-invoicing-payouts/summary');
    expect(summary.status).toBe(200);
    expect(service.getSummary).toHaveBeenCalledTimes(1);

    const excel = await request(app).get(`/api/v1/non-invoicing-payouts/batches/${id}/excel`);
    expect(excel.status).toBe(200);
    expect(excel.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(excel.headers['content-disposition']).toContain('Cuenta_Limite_CXP-LIM-20261229-ABCD.xlsx');

    const dispatch = await request(app).post('/api/v1/non-invoicing-payouts/dispatch');
    expect(dispatch.status).toBe(200);
    expect(service.dispatchManual).toHaveBeenCalledWith('99999999-9999-4999-8999-999999999999');

    const retry = await request(app).post(`/api/v1/non-invoicing-payouts/batches/${id}/retry`);
    expect(retry.status).toBe(200);
    expect(service.retryFailedBatch).toHaveBeenCalledWith(
      '99999999-9999-4999-8999-999999999999',
      id,
    );
  });
});
