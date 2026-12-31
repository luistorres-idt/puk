import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';

import { openApiDocument } from './docs/openapi.js';
import { authenticate } from './auth/authenticate.js';
import { PrismaPrincipalResolver } from './auth/principal-resolver.js';
import { errorHandler, notFound } from './middleware/error-handler.js';
import { generalRateLimit } from './middleware/rate-limits.js';
import { requestId } from './middleware/request-id.js';
import { createAuthRouter, type AuthRouterOptions } from './modules/auth/index.js';
import { createHealthRouter } from './modules/health/index.js';
import {
  createAdministrationRouter,
  type AdministrationRouterOptions,
} from './modules/administration/index.js';
import { createInventoryRouter, type InventoryService } from './modules/inventory/index.js';
import { createClientsRouter, type ClientsService } from './modules/clients/index.js';
import { createBillingRouter, type BillingService } from './modules/billing/index.js';
import {
  createTechnicalReportsRouter,
  type TechnicalReportsService,
} from './modules/technical-reports/index.js';
import { createCatalogsRouter } from './modules/catalogs/index.js';
import {
  createOrdersRouter,
  type OrderPricingService,
  type OrdersService,
  type SyncService,
} from './modules/orders/index.js';
import { createExecutionRouter, type ExecutionService } from './modules/execution/index.js';
import {
  createReportsRouter,
  type ReportsService,
  type ReportEmailService,
} from './modules/reports/index.js';
import {
  createTechnicianInvoicePortalRouter,
  createTechnicianInvoicesRouter,
  type TechnicianInvoiceService,
} from './modules/technician-invoices/index.js';
import {
  createNonInvoicingPayoutsRouter,
  type NonInvoicingPayoutService,
} from './modules/non-invoicing-payouts/index.js';
import {
  createSharedTechnicianAccessRouter,
  type SharedTechnicianAccessService,
} from './modules/shared-technician-access/index.js';
import type { CatalogServicePort } from './integrations/ports.js';
import { httpLogger } from './observability/logger.js';
import { metrics, metricsMiddleware } from './observability/metrics.js';

export interface AppOptions {
  administration?: Omit<AdministrationRouterOptions, 'requireAccess'>;
  allowedOrigins?: readonly string[];
  auth?: Omit<AuthRouterOptions, 'requireAccess'> & { minimumPasswordLength: number };
  catalogsService?: CatalogServicePort;
  clientsService?: ClientsService;
  billingService?: BillingService;
  technicalReportsService?: TechnicalReportsService;
  inventoryService?: InventoryService;
  ordersService?: OrdersService;
  orderPricingService?: OrderPricingService;
  syncService?: SyncService;
  executionService?: ExecutionService;
  reportsService?: ReportsService;
  reportEmailService?: ReportEmailService;
  technicianInvoiceService?: TechnicianInvoiceService;
  nonInvoicingPayoutService?: NonInvoicingPayoutService;
  sharedTechnicianAccessService?: SharedTechnicianAccessService;
  dependencyCheck?: () => Promise<boolean>;
  trustProxy?: boolean;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const allowedOrigins = options.allowedOrigins ?? ['http://localhost:5173'];

  app.disable('x-powered-by');
  app.set('trust proxy', options.trustProxy ?? false);
  app.use(requestId);
  app.use(metricsMiddleware);
  app.use(helmet());
  app.use(
    cors({
      credentials: true,
      exposedHeaders: ['X-Signer-Name'],
      origin(origin, callback) {
        callback(null, origin === undefined || allowedOrigins.includes(origin));
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(httpLogger);
  app.use(generalRateLimit);

  app.get('/metrics', async (_request, response) => {
    response.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    const body = await metrics.toPrometheusFormat(options.auth?.prisma);
    response.send(body);
  });

  app.get('/health/metrics', async (_request, response) => {
    const snapshot = await metrics.getSnapshot(options.auth?.prisma);
    response.json(snapshot);
  });

  app.use('/health', createHealthRouter(options.dependencyCheck ?? (async () => true)));
  if (options.auth !== undefined) {
    const principalResolver =
      options.auth.principalResolver ?? new PrismaPrincipalResolver(options.auth.prisma);
    const requireAccess = authenticate(options.auth.tokens, principalResolver);

    app.use('/api/v1/auth', createAuthRouter({ ...options.auth, requireAccess }));
    app.use(
      '/api/v1',
      createAdministrationRouter({
        ...(options.administration ?? options.auth),
        requireAccess,
      }),
    );
    if (options.sharedTechnicianAccessService !== undefined) {
      app.use(
        '/api/v1',
        createSharedTechnicianAccessRouter({
          service: options.sharedTechnicianAccessService,
          requireAccess,
        }),
      );
    }
    if (options.clientsService !== undefined)
      app.use('/api/v1/clients', createClientsRouter(options.clientsService, requireAccess));
    if (options.billingService !== undefined)
      app.use('/api/v1/billing', createBillingRouter(options.billingService, requireAccess));
    if (options.technicalReportsService !== undefined)
      app.use(
        '/api/v1/technical-reports',
        createTechnicalReportsRouter(options.technicalReportsService, requireAccess),
      );
    if (options.inventoryService !== undefined)
      app.use('/api/v1/inventory', createInventoryRouter(options.inventoryService, requireAccess));
    if (options.catalogsService !== undefined) {
      app.use(
        '/api/v1/external',
        createCatalogsRouter({
          catalogsService: options.catalogsService,
          prisma: options.auth.prisma,
          requireAccess,
        }),
      );
    }
    if (options.ordersService !== undefined) {
      app.use(
        '/api/v1/orders',
        createOrdersRouter({
          ordersService: options.ordersService,
          requireAccess,
          ...(options.syncService !== undefined ? { syncService: options.syncService } : {}),
          ...(options.orderPricingService !== undefined
            ? { orderPricingService: options.orderPricingService }
            : {}),
        }),
      );
    }
    if (options.executionService !== undefined) {
      app.use(
        '/api/v1',
        createExecutionRouter({
          executionService: options.executionService,
          requireAccess,
        }),
      );
    }
    if (options.reportsService !== undefined) {
      app.use(
        '/api/v1/orders',
        createReportsRouter({
          reportsService: options.reportsService,
          ...(options.reportEmailService ? { reportEmailService: options.reportEmailService } : {}),
          requireAccess,
        }),
      );
    }
    if (options.technicianInvoiceService !== undefined) {
      app.use(
        '/api/v1/orders',
        createTechnicianInvoicesRouter({
          technicianInvoiceService: options.technicianInvoiceService,
          requireAccess,
        }),
      );
      app.use(
        '/api/v1/technician-invoices',
        createTechnicianInvoicePortalRouter({
          technicianInvoiceService: options.technicianInvoiceService,
          requireAccess,
        }),
      );
    }
    if (options.nonInvoicingPayoutService !== undefined) {
      app.use(
        '/api/v1/non-invoicing-payouts',
        createNonInvoicingPayoutsRouter({
          nonInvoicingPayoutService: options.nonInvoicingPayoutService,
          requireAccess,
        }),
      );
    }
  }
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
