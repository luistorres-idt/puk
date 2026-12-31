import { ClientsService } from './modules/clients/index.js';
import { BillingService } from './modules/billing/index.js';
import { TechnicalReportsService } from './modules/technical-reports/index.js';
import { HybridEquipmentCatalog, InventoryService } from './modules/inventory/index.js';
import { createApp } from './app.js';
import { TokenService } from './auth/tokens.js';
import { loadEnvironment } from './config/environment.js';
import { createPrismaClient } from './database/client.js';
import { DevMockSheetsClient } from './integrations/google-sheets/dev-mock-sheets.client.js';
import { GoogleSheetsClient } from './integrations/google-sheets/google-sheets.client.js';
import { GoogleSheetsCatalogService } from './integrations/google-sheets/google-sheets.service.js';
import {
  OrderPricingService,
  OrdersService,
  SyncService,
  TechnicalReportSyncScheduleService,
} from './modules/orders/index.js';
import { ExecutionService } from './modules/execution/index.js';
import { GoogleDriveClient } from './integrations/google-drive/google-drive.client.js';
import { DriveFolderResolver } from './integrations/google-drive/drive-folder-resolver.js';
import { GmailClient } from './integrations/gmail/gmail.client.js';
import { SatCfdiSoapClient } from './integrations/sat/sat-cfdi.client.js';
import {
  ReportsService,
  ReportEmailService,
  TechnicianReportEmailService,
} from './modules/reports/index.js';
import { TechnicianInvoiceService } from './modules/technician-invoices/index.js';
import { NonInvoicingPayoutService } from './modules/non-invoicing-payouts/index.js';
import { SharedTechnicianAccessService } from './modules/shared-technician-access/index.js';
import { TechniciansService } from './modules/technicians/index.js';
import { CircuitBreaker, CircuitBreakerSheetsPort } from './resilience/index.js';
import { logger } from './observability/logger.js';

const environment = loadEnvironment();
const prisma = createPrismaClient(environment.DATABASE_URL);
const normalizePem = (value: string) => {
  let v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  return v.replaceAll('\\n', '\n').trim();
};
const tokenMetadata = {
  accessTtl: environment.JWT_ACCESS_TTL,
  audience: environment.JWT_AUDIENCE,
  issuer: environment.JWT_ISSUER,
  refreshTtl: environment.JWT_REFRESH_TTL,
};

const usesPlaceholderKeys =
  environment.NODE_ENV !== 'production' &&
  environment.JWT_ACCESS_PRIVATE_KEY.startsWith('development-only');

const tokens = usesPlaceholderKeys
  ? await TokenService.forDevelopment(tokenMetadata)
  : await TokenService.fromPem({
      ...tokenMetadata,
      accessPrivateKey: normalizePem(environment.JWT_ACCESS_PRIVATE_KEY),
      accessPublicKey: normalizePem(environment.JWT_ACCESS_PUBLIC_KEY),
      refreshPrivateKey: normalizePem(environment.JWT_REFRESH_PRIVATE_KEY),
      refreshPublicKey: normalizePem(environment.JWT_REFRESH_PUBLIC_KEY),
    });

const usesPlaceholderSheets =
  environment.NODE_ENV !== 'production' &&
  (environment.GOOGLE_PRIVATE_KEY.startsWith('development-only') ||
    environment.GOOGLE_SPREADSHEET_ID.startsWith('development-only'));

const rawSheetsPort = usesPlaceholderSheets
  ? new DevMockSheetsClient()
  : new GoogleSheetsClient({
      spreadsheetId: environment.GOOGLE_SPREADSHEET_ID,
      techniciansSpreadsheetId:
        environment.GOOGLE_TECHNICIANS_SPREADSHEET_ID ?? environment.GOOGLE_SPREADSHEET_ID,
      clientsSheetName: environment.GOOGLE_CLIENTS_SHEET,
      equipmentSheetName: environment.GOOGLE_EQUIPMENT_SHEET,
      techniciansSheetName: environment.GOOGLE_TECHNICIANS_SHEET_NAME,
      reportsSheetName: environment.GOOGLE_TECHNICIAN_REPORT_SHEET_NAME,
      clientEmail: environment.GOOGLE_CLIENT_EMAIL,
      privateKey: normalizePem(environment.GOOGLE_PRIVATE_KEY),
      timeoutMs: environment.SHEETS_TIMEOUT_MS,
    });

const sheetsBreaker = new CircuitBreaker({
  name: 'google-sheets',
  failureThreshold: environment.CIRCUIT_BREAKER_ERROR_THRESHOLD,
  resetTimeoutMs: environment.CIRCUIT_BREAKER_RESET_TIMEOUT_MS,
});
const sheetsPort = new CircuitBreakerSheetsPort(rawSheetsPort, sheetsBreaker);

const sheetsCatalogService = new GoogleSheetsCatalogService(
  sheetsPort,
  environment.CATALOG_CACHE_TTL_SECONDS,
);

const catalogsService = new HybridEquipmentCatalog(prisma, sheetsCatalogService);
const inventoryService = new InventoryService(prisma, sheetsCatalogService);

const techniciansService = new TechniciansService(prisma, sheetsPort);
const ordersService = new OrdersService(prisma, catalogsService);
const syncService = new SyncService(prisma, sheetsPort, {
  maxRetries: environment.SHEETS_RETRY_LIMIT,
});
const technicalReportSyncSchedule = new TechnicalReportSyncScheduleService(prisma, {
  cutoffWeekday: environment.TECHNICAL_REPORT_CUTOFF_WEEKDAY,
  syncTime: environment.TECHNICAL_REPORT_SYNC_TIME,
  syncWeekday: environment.TECHNICAL_REPORT_SYNC_WEEKDAY,
  timeZone: environment.TECHNICAL_REPORT_SYNC_TIMEZONE,
});
await technicalReportSyncSchedule.scheduleUnplannedOperations();

const syncInterval = setInterval(() => {
  syncService.processPendingOperations().catch((error) => {
    logger.error('Falló la ejecución programada del outbox de Google Sheets', { error });
  });
}, environment.OUTBOX_POLL_INTERVAL_MS);
syncInterval.unref();

const driveClient = environment.GOOGLE_DRIVE_CLIENT_EMAIL
  ? new GoogleDriveClient({
      clientEmail: environment.GOOGLE_DRIVE_CLIENT_EMAIL,
      privateKey: normalizePem(environment.GOOGLE_DRIVE_PRIVATE_KEY!),
      sharedDriveId: environment.GOOGLE_DRIVE_SHARED_DRIVE_ID!,
    })
  : undefined;
const driveFolders = driveClient
  ? new DriveFolderResolver(prisma, driveClient, environment.GOOGLE_DRIVE_SHARED_DRIVE_ID!)
  : undefined;
const driveStorage =
  driveClient && driveFolders ? { client: driveClient, folders: driveFolders } : undefined;

const reportsService = new ReportsService(prisma, {
  ...(driveStorage ? { drive: driveStorage } : {}),
});
const gmailSender =
  environment.GOOGLE_GMAIL_CLIENT_EMAIL &&
  environment.GOOGLE_GMAIL_PRIVATE_KEY &&
  environment.GOOGLE_GMAIL_SENDER_EMAIL
    ? new GmailClient({
        clientEmail: environment.GOOGLE_GMAIL_CLIENT_EMAIL,
        privateKey: normalizePem(environment.GOOGLE_GMAIL_PRIVATE_KEY),
        senderEmail: environment.GOOGLE_GMAIL_SENDER_EMAIL,
      })
    : undefined;
const reportEmailService = new ReportEmailService(prisma, reportsService, gmailSender);
const satCfdiVerifier = new SatCfdiSoapClient({
  timeoutMs: environment.SAT_VERIFY_TIMEOUT_MS,
});
const technicianInvoiceService = new TechnicianInvoiceService(prisma, technicalReportSyncSchedule, {
  ...(driveStorage ? { drive: driveStorage } : {}),
  ...(gmailSender ? { sender: gmailSender } : {}),
  satVerifier: satCfdiVerifier,
  expectedRecipientRfc: environment.SAT_EXPECTED_RECIPIENT_RFC ?? null,
});
const technicianReportEmailService = new TechnicianReportEmailService(
  prisma,
  technicalReportSyncSchedule,
  gmailSender,
);
const nonInvoicingPayoutService = new NonInvoicingPayoutService(
  prisma,
  technicalReportSyncSchedule,
  gmailSender,
);
const orderPricingService = new OrderPricingService(prisma, {
  technicalReportScheduling: technicalReportSyncSchedule,
  nonInvoicingPayoutTrigger: nonInvoicingPayoutService,
});
const technicianReportEmailInterval = setInterval(() => {
  technicianReportEmailService.processScheduledDispatch().catch((error) => {
    logger.error('Falló el despacho automático de reportes semanales a administración', { error });
  });
  nonInvoicingPayoutService.processScheduledCutoffDispatch().catch((error) => {
    logger.error('Falló el corte programado de la cuenta consolidada sin factura', { error });
  });
  nonInvoicingPayoutService.evaluateThresholdDispatch().catch((error) => {
    logger.error('Falló la evaluación periódica del límite sin factura', { error });
  });
  technicianInvoiceService.processDailyPaymentReminders().catch((error) => {
    logger.error('Falló el envío de recordatorios diarios de facturas pendientes de pago', {
      error,
    });
  });
}, environment.OUTBOX_POLL_INTERVAL_MS);
technicianReportEmailInterval.unref();

const sharedTechnicianAccessService = new SharedTechnicianAccessService(prisma);

const reportsInterval = setInterval(() => {
  reportsService.processPendingReports().catch((error) => {
    logger.error('Falló la ejecución programada del generador de reportes', { error });
  });
}, environment.OUTBOX_POLL_INTERVAL_MS);
reportsInterval.unref();

const executionService = new ExecutionService(prisma, {
  ...(driveStorage ? { drive: driveStorage } : {}),
  maxEvidenceBytes: environment.MAX_EVIDENCE_BYTES,
  maxSignatureBytes: environment.MAX_SIGNATURE_BYTES,
  reportGeneration: reportsService,
  technicalReportScheduling: technicalReportSyncSchedule,
  nonInvoicingPayoutTrigger: nonInvoicingPayoutService,
});

const server = createApp({
  administration: {
    prisma,
    techniciansService,
    syncService,
    technicalReportSyncSchedule,
    technicianReportEmailService,
    nonInvoicingPayoutService,
    minimumPasswordLength: environment.MIN_PASSWORD_LENGTH,
  },
  allowedOrigins: [environment.APP_ORIGIN],
  auth: {
    cookie: {
      httpOnly: true,
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/api/v1/auth',
      sameSite: environment.COOKIE_SAME_SITE,
      secure: environment.COOKIE_SECURE,
      ...(environment.COOKIE_DOMAIN === undefined ? {} : { domain: environment.COOKIE_DOMAIN }),
    },
    minimumPasswordLength: environment.MIN_PASSWORD_LENGTH,
    prisma,
    tokens,
  },
  catalogsService,
  clientsService: new ClientsService(prisma, sheetsCatalogService),
  billingService: new BillingService(prisma),
  technicalReportsService: new TechnicalReportsService(prisma, technicalReportSyncSchedule),
  inventoryService,
  ordersService,
  orderPricingService,
  syncService,
  executionService,
  reportsService,
  reportEmailService,
  technicianInvoiceService,
  nonInvoicingPayoutService,
  sharedTechnicianAccessService,
  dependencyCheck: async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  },
  trustProxy: environment.TRUST_PROXY,
}).listen(environment.PORT);

server.on('error', (error) => {
  process.stderr.write(`API server error: ${error.message}\n`);
  process.exitCode = 1;
});

function stopServer(): void {
  clearInterval(reportsInterval);
  clearInterval(syncInterval);
  clearInterval(technicianReportEmailInterval);
  const forceExitTimeout = setTimeout(() => process.exit(1), 10_000);
  forceExitTimeout.unref();

  server.close(async (error) => {
    clearTimeout(forceExitTimeout);
    await prisma.$disconnect();

    if (error !== undefined) {
      process.stderr.write(`API shutdown error: ${error.message}\n`);
      process.exit(1);
    }

    process.exit(0);
  });
}

process.once('SIGINT', stopServer);
process.once('SIGTERM', stopServer);
