import { IdParamsSchema, ValidateTechnicianInvoiceSchema } from '@puk/contracts';
import express, { Router, type RequestHandler } from 'express';
import { authorize } from '../../auth/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../shared/errors.js';
import { sendSuccess } from '../../shared/http.js';
import type { TechnicianInvoiceService } from './technician-invoice.service.js';

const pdfUploadMiddleware = express.raw({
  type: ['application/pdf', 'application/octet-stream'],
  limit: '15mb',
});

const receiptUploadMiddleware = express.raw({
  type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'],
  limit: '15mb',
});

function readHeaderText(
  headerValue: string | string[] | undefined,
  maxLength = 200,
): string | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw) return null;
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded.slice(0, maxLength) : null;
  } catch {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed.slice(0, maxLength) : null;
  }
}

function readUploadFileName(headerValue: string | string[] | undefined): string | null {
  return readHeaderText(headerValue, 200);
}

function requirePdfBuffer(body: unknown): Buffer {
  if (!Buffer.isBuffer(body) || body.length === 0) {
    throw new AppError(400, 'EMPTY_INVOICE_FILE', 'Adjunta un archivo PDF válido.');
  }
  return body;
}

export function createTechnicianInvoicesRouter(options: {
  technicianInvoiceService: TechnicianInvoiceService;
  requireAccess: RequestHandler;
}): Router {
  const router = Router();
  router.use(options.requireAccess, authorize('orders:manage'));

  router.get(
    '/:id/technician-invoice',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const context = await options.technicianInvoiceService.getContext(String(request.params.id));
      sendSuccess(response, context);
    },
  );

  router.put(
    '/:id/technician-invoice',
    pdfUploadMiddleware,
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const bytes = requirePdfBuffer(request.body);
      const fileName = readUploadFileName(request.headers['x-file-name']);
      const context = await options.technicianInvoiceService.upload(
        String(request.params.id),
        request.auth!.userId,
        fileName,
        bytes,
      );
      sendSuccess(response, context);
    },
  );

  router.get(
    '/:id/technician-invoice/file',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const file = await options.technicianInvoiceService.getFile(String(request.params.id));
      response.setHeader('Content-Type', file.mimeType);
      response.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
      response.setHeader('Cache-Control', 'private, no-store');
      response.send(Buffer.from(file.bytes));
    },
  );

  router.post(
    '/:id/technician-invoice/validate',
    validate({ params: IdParamsSchema, body: ValidateTechnicianInvoiceSchema }),
    async (request, response) => {
      const context = await options.technicianInvoiceService.validate(
        String(request.params.id),
        request.auth!.userId,
        request.body,
      );
      sendSuccess(response, context);
    },
  );

  router.post(
    '/:id/technician-invoice/verify-sat',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const context = await options.technicianInvoiceService.verifySat(
        String(request.params.id),
        request.auth!.userId,
      );
      sendSuccess(response, context);
    },
  );

  router.post(
    '/:id/technician-invoice/send',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const result = await options.technicianInvoiceService.sendEmail(
        String(request.params.id),
        request.auth!.userId,
      );
      sendSuccess(response, result);
    },
  );

  router.put(
    '/:id/technician-invoice/payment-receipt',
    receiptUploadMiddleware,
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
        throw new AppError(400, 'EMPTY_PAYMENT_RECEIPT_FILE', 'Adjunta un comprobante válido.');
      }
      const fileName = readUploadFileName(request.headers['x-file-name']);
      const notes = readHeaderText(request.headers['x-receipt-notes'], 500);
      const context = await options.technicianInvoiceService.uploadPaymentReceipt(
        String(request.params.id),
        request.auth!.userId,
        fileName,
        request.body,
        notes,
      );
      sendSuccess(response, context);
    },
  );

  router.get(
    '/:id/technician-invoice/payment-receipt/file',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const file = await options.technicianInvoiceService.getPaymentReceiptFile(
        String(request.params.id),
      );
      response.setHeader('Content-Type', file.mimeType);
      response.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
      response.setHeader('Cache-Control', 'private, no-store');
      response.send(Buffer.from(file.bytes));
    },
  );

  return router;
}

export function createTechnicianInvoicePortalRouter(options: {
  technicianInvoiceService: TechnicianInvoiceService;
  requireAccess: RequestHandler;
}): Router {
  const router = Router();
  router.use(options.requireAccess, authorize('orders:execute'));

  router.get('/my-orders', async (request, response) => {
    const result = await options.technicianInvoiceService.listPortalOrders(request.auth!.userId);
    sendSuccess(response, result);
  });

  router.put(
    '/my-orders/:id',
    pdfUploadMiddleware,
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const bytes = requirePdfBuffer(request.body);
      const fileName = readUploadFileName(request.headers['x-file-name']);
      const order = await options.technicianInvoiceService.uploadForTechnician(
        String(request.params.id),
        request.auth!.userId,
        fileName,
        bytes,
      );
      sendSuccess(response, order);
    },
  );

  router.get(
    '/my-orders/:id/file',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const file = await options.technicianInvoiceService.getFileForTechnician(
        String(request.params.id),
        request.auth!.userId,
      );
      response.setHeader('Content-Type', file.mimeType);
      response.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
      response.setHeader('Cache-Control', 'private, no-store');
      response.send(Buffer.from(file.bytes));
    },
  );

  return router;
}
