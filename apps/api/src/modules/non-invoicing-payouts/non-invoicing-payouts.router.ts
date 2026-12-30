import { IdParamsSchema } from '@puk/contracts';
import { Router, type RequestHandler } from 'express';
import { authorize } from '../../auth/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../shared/http.js';
import type { NonInvoicingPayoutService } from './non-invoicing-payout.service.js';

export function createNonInvoicingPayoutsRouter(options: {
  nonInvoicingPayoutService: NonInvoicingPayoutService;
  requireAccess: RequestHandler;
}): Router {
  const router = Router();
  router.use(options.requireAccess, authorize('sync:retry'));

  router.get('/summary', async (_request, response) => {
    sendSuccess(response, await options.nonInvoicingPayoutService.getSummary());
  });

  router.get('/batches', async (_request, response) => {
    sendSuccess(response, await options.nonInvoicingPayoutService.listBatches());
  });

  router.get(
    '/batches/:id',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      sendSuccess(
        response,
        await options.nonInvoicingPayoutService.getBatchDetail(String(request.params.id)),
      );
    },
  );

  router.get(
    '/batches/:id/excel',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      const file = await options.nonInvoicingPayoutService.exportBatchExcel(
        String(request.params.id),
      );
      response.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      response.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
      response.setHeader('Cache-Control', 'private, no-store');
      response.send(Buffer.from(file.content));
    },
  );

  router.post('/dispatch', async (request, response) => {
    sendSuccess(
      response,
      await options.nonInvoicingPayoutService.dispatchManual(request.auth!.userId),
    );
  });

  router.post(
    '/batches/:id/retry',
    validate({ params: IdParamsSchema }),
    async (request, response) => {
      sendSuccess(
        response,
        await options.nonInvoicingPayoutService.retryFailedBatch(
          request.auth!.userId,
          String(request.params.id),
        ),
      );
    },
  );

  return router;
}
