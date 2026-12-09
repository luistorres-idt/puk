import {
  BillingClientListQuerySchema,
  BillingSummaryQuerySchema,
  ClientEmailParamsSchema,
  CreateInvoiceSchema,
  IdParamsSchema,
  InvoiceListQuerySchema,
  InvoicePaymentParamsSchema,
  RecordInvoicePaymentSchema,
  SaveClientEmailSchema,
  UpdateBillingClientAccountSchema,
  UpdateInvoiceSchema,
  type BillingClientListQuery,
  type BillingSummaryQuery,
  type InvoiceListQuery,
} from '@puk/contracts';
import express, { Router, type RequestHandler } from 'express';
import { authorize } from '../../auth/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../shared/errors.js';
import { sendSuccess } from '../../shared/http.js';
import type { BillingService } from './billing.service.js';

const excelUploadMiddleware = express.raw({
  type: [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/octet-stream',
  ],
  limit: '15mb',
});

function readUploadFileName(headerValue: string | string[] | undefined): string | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw) return null;
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded.slice(0, 200) : null;
  } catch {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed.slice(0, 200) : null;
  }
}

function requireExcelBuffer(body: unknown): Buffer {
  if (!Buffer.isBuffer(body) || body.length === 0) {
    throw new AppError(
      400,
      'EMPTY_IMPORT_FILE',
      'Adjunta un archivo Excel (.xlsx) válido para importar.',
    );
  }
  return body;
}

export function createBillingRouter(
  service: BillingService,
  requireAccess: RequestHandler,
): Router {
  const router = Router();
  router.use(requireAccess, authorize('billing:manage'));

  router.get(
    '/summary',
    validate({ query: BillingSummaryQuerySchema }),
    async (request, response) =>
      sendSuccess(response, await service.getSummary(request.query as BillingSummaryQuery)),
  );

  router.get(
    '/invoices',
    validate({ query: InvoiceListQuerySchema }),
    async (request, response) => {
      const result = await service.listInvoices(request.query as InvoiceListQuery);
      sendSuccess(response, result.items, 200, { pagination: result.pagination });
    },
  );

  router.get(
    '/invoices/:id',
    validate({ params: IdParamsSchema }),
    async (request, response) =>
      sendSuccess(response, await service.getInvoice(String(request.params.id))),
  );

  router.post(
    '/invoices',
    validate({ body: CreateInvoiceSchema }),
    async (request, response) =>
      sendSuccess(response, await service.createInvoice(request.auth!.userId, request.body), 201),
  );

  router.patch(
    '/invoices/:id',
    validate({ params: IdParamsSchema, body: UpdateInvoiceSchema }),
    async (request, response) =>
      sendSuccess(
        response,
        await service.updateInvoice(request.auth!.userId, String(request.params.id), request.body),
      ),
  );

  router.delete(
    '/invoices/:id',
    validate({ params: IdParamsSchema }),
    async (request, response) =>
      sendSuccess(
        response,
        await service.deleteInvoice(request.auth!.userId, String(request.params.id)),
      ),
  );

  router.post(
    '/invoices/:id/payments',
    validate({ params: IdParamsSchema, body: RecordInvoicePaymentSchema }),
    async (request, response) =>
      sendSuccess(
        response,
        await service.recordPayment(request.auth!.userId, String(request.params.id), request.body),
        201,
      ),
  );

  router.delete(
    '/invoices/:id/payments/:paymentId',
    validate({ params: InvoicePaymentParamsSchema }),
    async (request, response) =>
      sendSuccess(
        response,
        await service.deletePayment(
          request.auth!.userId,
          String(request.params.id),
          String(request.params.paymentId),
        ),
      ),
  );

  router.get(
    '/clients',
    validate({ query: BillingClientListQuerySchema }),
    async (request, response) =>
      sendSuccess(
        response,
        await service.listClientAccounts(request.query as BillingClientListQuery),
      ),
  );

  router.patch(
    '/clients/:id',
    validate({ params: IdParamsSchema, body: UpdateBillingClientAccountSchema }),
    async (request, response) =>
      sendSuccess(
        response,
        await service.updateClientAccount(
          request.auth!.userId,
          String(request.params.id),
          request.body,
        ),
      ),
  );

  router.post(
    '/clients/:id/emails',
    validate({ params: IdParamsSchema, body: SaveClientEmailSchema }),
    async (request, response) =>
      sendSuccess(
        response,
        await service.addClientEmail(request.auth!.userId, String(request.params.id), request.body),
        201,
      ),
  );

  router.delete(
    '/clients/:id/emails/:emailId',
    validate({ params: ClientEmailParamsSchema }),
    async (request, response) =>
      sendSuccess(
        response,
        await service.removeClientEmail(
          request.auth!.userId,
          String(request.params.id),
          String(request.params.emailId),
        ),
      ),
  );

  router.post('/imports/preview', excelUploadMiddleware, async (request, response) => {
    const buffer = requireExcelBuffer(request.body);
    const fileName = readUploadFileName(request.headers['x-file-name']);
    sendSuccess(response, await service.previewExcelImport(buffer, fileName));
  });

  router.post('/imports/apply', excelUploadMiddleware, async (request, response) => {
    const buffer = requireExcelBuffer(request.body);
    const fileName = readUploadFileName(request.headers['x-file-name']);
    sendSuccess(
      response,
      await service.applyExcelImport(request.auth!.userId, buffer, fileName),
      201,
    );
  });

  return router;
}
