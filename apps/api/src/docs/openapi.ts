import { toJsonSchema } from '@valibot/to-json-schema';
import {
  SendReportEmailSchema,
  ReportEmailResultSchema,
  ReportEmailRecipientsSchema,
  ValidateTechnicianInvoiceSchema,
  TechnicianInvoiceContextSchema,
  SendTechnicianInvoiceEmailResultSchema,
  TechnicianPortalInvoiceOrderSchema,
  TechnicianPortalInvoicesResponseSchema,
  NonInvoicingPayoutSummarySchema,
  NonInvoicingPayoutBatchSummarySchema,
  NonInvoicingPayoutBatchDetailSchema,
  DispatchNonInvoicingPayoutResultSchema,
  UpdateTechnicalReportSyncScheduleSchema,
  ClientSchema,
  ClientEmailSchema,
  CreateClientSchema,
  UpdateClientSchema,
  SaveClientEmailSchema,
  RegisterEquipmentSchema,
  HealthResponseSchema,
  LoginRequestSchema,
  CreateOrderSchema,
  CreateTechnicianSchema,
  TechnicianOptionSchema,
  OrderServiceTypeSchema,
  OrderAdministrationDetailSchema,
  OrderExecutionDetailSchema,
  AssignEquipmentSchema,
  CreateUnitSchema,
  UpdateOrderSchema,
  MeOrderAccessResponseSchema,
  SharedTechnicianAccessConfigSchema,
  UpdateSharedTechnicianAccessAccountSchema,
  UpdateSharedTechnicianAccessOrderSchema,
  InvoiceSchema,
  InvoiceDetailSchema,
  InvoicePaginationSchema,
  CreateInvoiceSchema,
  UpdateInvoiceSchema,
  RecordInvoicePaymentSchema,
  BillingClientAccountSchema,
  BillingSummarySchema,
  UpdateBillingClientAccountSchema,
  BillingImportPreviewSchema,
  BillingImportApplyResultSchema,
  TechnicalReportResponseSchema,
  TechnicalReportOrderSchema,
  UpdateOrderDhlShippingSchema,
} from '@puk/contracts';

const schemaConfig = { errorMode: 'ignore' as const };
const standardHealthResponse = toJsonSchema(HealthResponseSchema, schemaConfig);
const loginRequestSchema = toJsonSchema(LoginRequestSchema, schemaConfig);
const createOrderSchema = toJsonSchema(CreateOrderSchema, schemaConfig);
const createTechnicianSchema = toJsonSchema(CreateTechnicianSchema, schemaConfig);
const technicianOptionSchema = toJsonSchema(TechnicianOptionSchema, schemaConfig);
const sharedTechnicianAccessConfigSchema = toJsonSchema(
  SharedTechnicianAccessConfigSchema,
  schemaConfig,
);
const updateSharedTechnicianAccessAccountSchema = toJsonSchema(
  UpdateSharedTechnicianAccessAccountSchema,
  schemaConfig,
);
const updateSharedTechnicianAccessOrderSchema = toJsonSchema(
  UpdateSharedTechnicianAccessOrderSchema,
  schemaConfig,
);
const invoiceSchema = toJsonSchema(InvoiceSchema, schemaConfig);
const invoiceDetailSchema = toJsonSchema(InvoiceDetailSchema, schemaConfig);
const invoicePaginationSchema = toJsonSchema(InvoicePaginationSchema, schemaConfig);
const createInvoiceSchema = toJsonSchema(CreateInvoiceSchema, schemaConfig);
const updateInvoiceSchema = toJsonSchema(UpdateInvoiceSchema, schemaConfig);
const recordInvoicePaymentSchema = toJsonSchema(RecordInvoicePaymentSchema, schemaConfig);
const billingClientAccountSchema = toJsonSchema(BillingClientAccountSchema, schemaConfig);
const billingSummarySchema = toJsonSchema(BillingSummarySchema, schemaConfig);
const updateBillingClientAccountSchema = toJsonSchema(
  UpdateBillingClientAccountSchema,
  schemaConfig,
);
const billingImportPreviewSchema = toJsonSchema(BillingImportPreviewSchema, schemaConfig);
const billingImportApplyResultSchema = toJsonSchema(BillingImportApplyResultSchema, schemaConfig);
const technicalReportResponseSchema = toJsonSchema(TechnicalReportResponseSchema, schemaConfig);
const technicalReportOrderSchema = toJsonSchema(TechnicalReportOrderSchema, schemaConfig);
const updateOrderDhlShippingSchema = toJsonSchema(UpdateOrderDhlShippingSchema, schemaConfig);
const meOrderAccessResponseSchema = toJsonSchema(MeOrderAccessResponseSchema, schemaConfig);
const orderAdministrationDetailSchema = toJsonSchema(OrderAdministrationDetailSchema, schemaConfig);
const orderExecutionDetailSchema = toJsonSchema(OrderExecutionDetailSchema, schemaConfig);
const orderIdParameter = {
  in: 'path',
  name: 'id',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};

const clientResponses = {
  '400': { description: 'Invalid request or unknown Sheets client identity.' },
  '401': { description: 'Authentication required.' },
  '403': { description: 'Administrator role required.' },
  '404': { description: 'Client or recipient not found for this client.' },
  '409': { description: 'Client identity or normalized recipient already registered.' },
};
function clientRequest(schema: Parameters<typeof toJsonSchema>[0]) {
  return {
    required: true,
    content: { 'application/json': { schema: toJsonSchema(schema, schemaConfig) } },
  };
}
function clientResponse(schema: Parameters<typeof toJsonSchema>[0]) {
  return {
    description: 'Successful administrator operation.',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: { data: toJsonSchema(schema, schemaConfig), meta: { type: 'object' } },
          required: ['data', 'meta'],
        },
      },
    },
  };
}
const emailIdParameter = { ...orderIdParameter, name: 'emailId' };

export const openApiDocument = {
  info: {
    title: 'Service Orders API — Bull Dog Solution',
    description: 'API for vehicular service order management, execution and Google Sheets sync',
    version: '0.1.0',
  },
  jsonSchemaDialect: 'https://json-schema.org/draft/2020-12/schema',
  openapi: '3.1.0',
  paths: {
    '/api/v1/orders/{id}/report/recipients': {
      get: {
        operationId: 'getReportEmailRecipients',
        summary: 'Read registered recipients for a completed order (ADMIN only)',
        parameters: [orderIdParameter],
        responses: { ...clientResponses, '200': clientResponse(ReportEmailRecipientsSchema) },
      },
    },
    '/api/v1/orders/{id}/report/send': {
      post: {
        operationId: 'sendReportEmail',
        summary: 'Manually send the selected READY report individually through Gmail (ADMIN only)',
        parameters: [orderIdParameter],
        requestBody: clientRequest(SendReportEmailSchema),
        responses: {
          ...clientResponses,
          '200': clientResponse(ReportEmailResultSchema),
          '413': { description: 'PDF exceeds the 20 MiB application attachment cap.' },
          '503': {
            description: 'Dedicated Gmail sender is not configured or PDF storage is unavailable.',
          },
        },
      },
    },
    '/api/v1/orders/{id}/technician-invoice': {
      get: {
        operationId: 'getTechnicianInvoiceContext',
        summary: 'Read technician PDF invoice context and eligibility for an order (ADMIN only)',
        parameters: [orderIdParameter],
        responses: {
          ...clientResponses,
          '200': clientResponse(TechnicianInvoiceContextSchema),
        },
      },
      put: {
        operationId: 'uploadTechnicianInvoice',
        summary: 'Upload or replace the technician PDF invoice before sending (ADMIN only)',
        parameters: [orderIdParameter],
        requestBody: {
          required: true,
          content: {
            'application/pdf': { schema: { type: 'string', format: 'binary' } },
          },
        },
        responses: {
          ...clientResponses,
          '200': clientResponse(TechnicianInvoiceContextSchema),
          '409': {
            description:
              'Order is not eligible or the invoice is locked after being sent by email.',
          },
          '413': { description: 'PDF exceeds the 15 MiB upload limit.' },
          '415': { description: 'Uploaded file is not a valid PDF.' },
          '503': { description: 'Google Drive storage is disabled.' },
        },
      },
    },
    '/api/v1/orders/{id}/technician-invoice/file': {
      get: {
        operationId: 'getTechnicianInvoiceFile',
        summary: 'Stream the stored technician PDF invoice inline (ADMIN only)',
        parameters: [orderIdParameter],
        responses: {
          ...clientResponses,
          '200': {
            description: 'PDF file stream.',
            content: {
              'application/pdf': { schema: { type: 'string', format: 'binary' } },
            },
          },
          '503': { description: 'Google Drive storage is disabled.' },
        },
      },
    },
    '/api/v1/orders/{id}/technician-invoice/validate': {
      post: {
        operationId: 'validateTechnicianInvoice',
        summary:
          'Confirm invoice amounts against order total + 16% IVA with exact 2-decimal matching (ADMIN only)',
        parameters: [orderIdParameter],
        requestBody: clientRequest(ValidateTechnicianInvoiceSchema),
        responses: {
          ...clientResponses,
          '200': clientResponse(TechnicianInvoiceContextSchema),
          '409': {
            description:
              'Order is not eligible or the invoice is locked after being sent by email.',
          },
        },
      },
    },
    '/api/v1/orders/{id}/technician-invoice/verify-sat': {
      post: {
        operationId: 'verifyTechnicianInvoiceSat',
        summary:
          'Re-run informational SAT CFDI verification using stored QR metadata (ADMIN only, non-blocking)',
        parameters: [orderIdParameter],
        responses: {
          ...clientResponses,
          '200': clientResponse(TechnicianInvoiceContextSchema),
        },
      },
    },
    '/api/v1/orders/{id}/technician-invoice/send': {
      post: {
        operationId: 'sendTechnicianInvoiceEmail',
        summary:
          'Send a reviewed technician PDF invoice once to adminRecipientEmail (ADMIN only; alerts discrepancyRecipientEmail when MISMATCH)',
        parameters: [orderIdParameter],
        responses: {
          ...clientResponses,
          '200': clientResponse(SendTechnicianInvoiceEmailResultSchema),
          '409': {
            description:
              'Invoice already sent, not reviewed, pricing stale, or admin recipient missing.',
          },
          '413': { description: 'PDF exceeds the 20 MiB Gmail attachment cap.' },
          '503': { description: 'Gmail sender or Google Drive storage is unavailable.' },
        },
      },
    },
    '/api/v1/orders/{id}/technician-invoice/payment-receipt': {
      put: {
        operationId: 'uploadTechnicianInvoicePaymentReceipt',
        summary:
          'Upload payment receipt (PDF, JPG, PNG, WebP) to close a sent technician invoice and stop daily reminders (ADMIN only)',
        parameters: [orderIdParameter],
        requestBody: {
          required: true,
          content: {
            'application/pdf': { schema: { type: 'string', format: 'binary' } },
            'image/jpeg': { schema: { type: 'string', format: 'binary' } },
            'image/png': { schema: { type: 'string', format: 'binary' } },
            'image/webp': { schema: { type: 'string', format: 'binary' } },
          },
        },
        responses: {
          ...clientResponses,
          '200': clientResponse(TechnicianInvoiceContextSchema),
          '409': {
            description: 'Invoice has not been sent yet or payment receipt is already uploaded.',
          },
          '413': { description: 'File exceeds the 15 MiB upload limit.' },
          '415': { description: 'File must be a valid PDF, JPG, PNG, or WebP.' },
          '503': { description: 'Google Drive storage is disabled.' },
        },
      },
    },
    '/api/v1/orders/{id}/technician-invoice/payment-receipt/file': {
      get: {
        operationId: 'getTechnicianInvoicePaymentReceiptFile',
        summary: 'Stream the stored payment receipt file inline (ADMIN only)',
        parameters: [orderIdParameter],
        responses: {
          ...clientResponses,
          '200': {
            description: 'Payment receipt file stream.',
            content: {
              'application/pdf': { schema: { type: 'string', format: 'binary' } },
              'image/jpeg': { schema: { type: 'string', format: 'binary' } },
              'image/png': { schema: { type: 'string', format: 'binary' } },
              'image/webp': { schema: { type: 'string', format: 'binary' } },
            },
          },
          '503': { description: 'Google Drive storage is disabled.' },
        },
      },
    },
    '/api/v1/technician-invoices/my-orders': {
      get: {
        operationId: 'listMyTechnicianInvoiceOrders',
        summary: 'List billable orders and invoice status for the linked individual technician',
        responses: {
          '200': clientResponse(TechnicianPortalInvoicesResponseSchema),
          '401': { description: 'Authentication required.' },
          '403': { description: 'Individual technician account with linked technician required.' },
        },
      },
    },
    '/api/v1/technician-invoices/my-orders/{id}': {
      put: {
        operationId: 'uploadMyTechnicianInvoicePdf',
        summary:
          'Upload or replace the PDF invoice for an order assigned to the linked individual technician (before admin sends it). Automatically validates and emails Administration (AWAITING_PAYMENT) when extracted amounts match exactly and SAT verification returns VERIFIED_ACTIVE without warnings; otherwise remains in PENDING_REVIEW for manual review.',
        parameters: [orderIdParameter],
        requestBody: {
          required: true,
          content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
        },
        responses: {
          '200': clientResponse(TechnicianPortalInvoiceOrderSchema),
          '401': { description: 'Authentication required.' },
          '403': { description: 'Individual technician owning this order required.' },
          '404': { description: 'Order not found.' },
          '409': { description: 'Order is ineligible or invoice was already sent.' },
          '413': { description: 'PDF exceeds the 15 MiB upload limit.' },
          '415': { description: 'File must be a valid PDF.' },
          '503': { description: 'Google Drive storage is disabled.' },
        },
      },
    },
    '/api/v1/technician-invoices/my-orders/{id}/file': {
      get: {
        operationId: 'getMyTechnicianInvoiceFile',
        summary:
          'Stream the stored PDF invoice inline for an order assigned to the linked individual technician',
        parameters: [orderIdParameter],
        responses: {
          '200': {
            description: 'PDF file stream.',
            content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
          },
          '401': { description: 'Authentication required.' },
          '403': { description: 'Individual technician owning this order required.' },
          '404': { description: 'Order or invoice not found.' },
          '503': { description: 'Google Drive storage is disabled.' },
        },
      },
    },
    '/api/v1/sync/schedule': {
      put: {
        operationId: 'updateTechnicalReportSyncSchedule',
        summary:
          'Update cutoff schedule, recipient emails, and non-invoicing payout limit (ADMIN only)',
        requestBody: clientRequest(UpdateTechnicalReportSyncScheduleSchema),
        responses: {
          ...clientResponses,
          '200': { description: 'Updated schedule configuration.' },
        },
      },
    },
    '/api/v1/non-invoicing-payouts/summary': {
      get: {
        operationId: 'getNonInvoicingPayoutSummary',
        summary:
          'Read current pending balance and eligible orders for non-invoicing technicians (ADMIN only)',
        responses: {
          ...clientResponses,
          '200': clientResponse(NonInvoicingPayoutSummarySchema),
        },
      },
    },
    '/api/v1/non-invoicing-payouts/batches': {
      get: {
        operationId: 'listNonInvoicingPayoutBatches',
        summary: 'List recent consolidated payout batches for non-invoicing technicians (ADMIN only)',
        responses: {
          ...clientResponses,
          '200': {
            description: 'Recent payout batches.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['data'],
                  properties: {
                    data: {
                      type: 'array',
                      items: toJsonSchema(NonInvoicingPayoutBatchSummarySchema),
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/non-invoicing-payouts/batches/{id}': {
      get: {
        operationId: 'getNonInvoicingPayoutBatchDetail',
        summary: 'Read a consolidated payout batch and its included orders (ADMIN only)',
        parameters: [orderIdParameter],
        responses: {
          ...clientResponses,
          '200': clientResponse(NonInvoicingPayoutBatchDetailSchema),
        },
      },
    },
    '/api/v1/non-invoicing-payouts/batches/{id}/excel': {
      get: {
        operationId: 'downloadNonInvoicingPayoutBatchExcel',
        summary: 'Download Excel workbook for a consolidated payout batch (ADMIN only)',
        parameters: [orderIdParameter],
        responses: {
          ...clientResponses,
          '200': {
            description: 'Excel workbook stream.',
            content: {
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
                schema: { type: 'string', format: 'binary' },
              },
            },
          },
        },
      },
    },
    '/api/v1/non-invoicing-payouts/dispatch': {
      post: {
        operationId: 'dispatchNonInvoicingPayoutManual',
        summary: 'Manually send current pending non-invoicing payout batch to admin (ADMIN only)',
        responses: {
          ...clientResponses,
          '200': clientResponse(DispatchNonInvoicingPayoutResultSchema),
        },
      },
    },
    '/api/v1/non-invoicing-payouts/batches/{id}/retry': {
      post: {
        operationId: 'retryNonInvoicingPayoutBatch',
        summary: 'Retry email delivery for a failed consolidated payout batch (ADMIN only)',
        parameters: [orderIdParameter],
        responses: {
          ...clientResponses,
          '200': clientResponse(DispatchNonInvoicingPayoutResultSchema),
          '409': { description: 'Batch is already sent or not in FAILED state.' },
        },
      },
    },
    '/api/v1/clients': {
      get: {
        operationId: 'listClients',
        summary: 'List stored clients and recipients (ADMIN only)',
        responses: {
          ...clientResponses,
          '200': { description: 'Stored clients with recipient emails.' },
        },
      },
      post: {
        operationId: 'createClient',
        summary: 'Register an existing Sheets client without editing Sheets (ADMIN only)',
        requestBody: clientRequest(CreateClientSchema),
        responses: {
          ...clientResponses,
          '201': clientResponse(ClientSchema),
          '503': { description: 'Sheets identity verification unavailable; no client saved.' },
        },
      },
    },
    '/api/v1/clients/{id}': {
      get: {
        operationId: 'getClient',
        summary: 'Read a stored client (ADMIN only)',
        parameters: [orderIdParameter],
        responses: { ...clientResponses, '200': clientResponse(ClientSchema) },
      },
      patch: {
        operationId: 'updateClient',
        summary: 'Edit the local name; Sheets identity is immutable (ADMIN only)',
        parameters: [orderIdParameter],
        requestBody: clientRequest(UpdateClientSchema),
        responses: { ...clientResponses, '200': clientResponse(ClientSchema) },
      },
    },
    '/api/v1/clients/{id}/emails': {
      post: {
        operationId: 'addClientEmail',
        summary: 'Add a format-validated recipient (ADMIN only)',
        parameters: [orderIdParameter],
        requestBody: clientRequest(SaveClientEmailSchema),
        responses: { ...clientResponses, '201': clientResponse(ClientEmailSchema) },
      },
    },
    '/api/v1/clients/{id}/emails/{emailId}': {
      patch: {
        operationId: 'updateClientEmail',
        summary: 'Edit a recipient belonging to the client (ADMIN only)',
        parameters: [orderIdParameter, emailIdParameter],
        requestBody: clientRequest(SaveClientEmailSchema),
        responses: { ...clientResponses, '200': clientResponse(ClientEmailSchema) },
      },
      delete: {
        operationId: 'deleteClientEmail',
        summary: 'Remove a recipient belonging to the client (ADMIN only)',
        parameters: [orderIdParameter, emailIdParameter],
        responses: {
          ...clientResponses,
          '200': { description: 'Recipient removed; data.deleted is true.' },
        },
      },
    },
    '/api/v1/inventory/equipment': {
      post: {
        operationId: 'registerInventoryEquipment',
        summary: 'Register administrator-owned database inventory independently of an order',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toJsonSchema(RegisterEquipmentSchema, schemaConfig) },
          },
        },
        responses: {
          '201': {
            description: 'Equipment persisted, or the original registration returned on retry.',
          },
          '400': { description: 'Required equipment or installed unit context is invalid.' },
          '403': { description: 'Administrator role required.' },
          '409': { description: 'Duplicate IMEI or a reused registration key.' },
          '503': { description: 'Registration paused until Sheets identity checks recover.' },
        },
      },
    },
    '/health/live': {
      get: {
        operationId: 'getLiveness',
        summary: 'Check API liveness',
        responses: {
          '200': {
            description: 'The API process is running.',
            content: { 'application/json': { schema: standardHealthResponse } },
          },
        },
      },
    },
    '/health/ready': {
      get: {
        operationId: 'getReadiness',
        summary: 'Check API readiness',
        responses: {
          '200': {
            description: 'All required dependencies are available.',
            content: { 'application/json': { schema: standardHealthResponse } },
          },
          '503': {
            description: 'At least one required dependency is unavailable.',
            content: { 'application/json': { schema: standardHealthResponse } },
          },
        },
      },
    },
    '/metrics': {
      get: {
        operationId: 'getMetricsPrometheus',
        summary: 'Prometheus metrics exposition',
        description: 'Internal API network only; blocked at the public web ingress.',
        responses: {
          '200': {
            description: 'Plain text Prometheus metrics',
            content: { 'text/plain': { schema: { type: 'string' } } },
          },
        },
      },
    },
    '/health/metrics': {
      get: {
        operationId: 'getMetricsJson',
        summary: 'JSON snapshot of application metrics',
        description: 'Internal API network only; blocked at the public web ingress.',
        responses: {
          '200': {
            description: 'JSON metrics snapshot',
            content: { 'application/json': { schema: { type: 'object' } } },
          },
        },
      },
    },
    '/api/v1/auth/login': {
      post: {
        operationId: 'login',
        summary: 'User and technician authentication',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: loginRequestSchema } },
        },
        responses: {
          '200': {
            description: 'Session authenticated, returns user and sets refresh cookie',
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          '400': { description: 'Validation error' },
          '401': { description: 'Invalid credentials' },
        },
      },
    },
    '/api/v1/auth/refresh': {
      post: {
        operationId: 'refresh',
        summary: 'Refresh access token with rotating refresh cookie',
        responses: {
          '200': { description: 'New access token emitted' },
          '401': { description: 'Invalid or revoked refresh token' },
        },
      },
    },
    '/api/v1/auth/logout': {
      post: {
        operationId: 'logout',
        summary: 'Revoke active refresh token and clear cookie',
        responses: {
          '200': { description: 'Logged out successfully' },
        },
      },
    },
    '/api/v1/auth/logout-all': {
      post: {
        operationId: 'logoutAll',
        summary: 'Revoke every refresh session for the current active principal',
        responses: {
          '200': { description: 'All refresh sessions revoked' },
          '401': { description: 'Invalid token or SESSION_REVOKED' },
          '503': { description: 'AUTHORITY_UNAVAILABLE while resolving current authorization' },
        },
      },
    },
    '/api/v1/auth/me': {
      get: {
        operationId: 'getCurrentSessionUser',
        summary: 'Get the current active user using live authorization state',
        responses: {
          '200': { description: 'Current session user' },
          '401': { description: 'Invalid token or SESSION_REVOKED' },
          '503': { description: 'AUTHORITY_UNAVAILABLE while resolving current authorization' },
        },
      },
    },
    '/api/v1/technicians': {
      get: {
        operationId: 'listTechnicians',
        summary: 'Directory of technicians',
        responses: {
          '200': { description: 'List of registered technicians' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
        },
      },
      post: {
        operationId: 'createTechnician',
        summary: 'Register new technician',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: createTechnicianSchema } },
        },
        responses: {
          '201': { description: 'Technician created' },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
        },
      },
    },
    '/api/v1/technicians/selectable': {
      get: {
        operationId: 'listSelectableTechnicians',
        summary: 'Active technicians for order creation without contact or billing data',
        responses: {
          '200': {
            description: 'Selectable local technicians',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { data: { type: 'array', items: technicianOptionSchema } },
                  required: ['data'],
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
        },
      },
    },
    '/api/v1/orders': {
      get: {
        operationId: 'listOrders',
        summary: 'Paginated list of service orders',
        parameters: [
          {
            in: 'query',
            name: 'serviceType',
            required: false,
            schema: toJsonSchema(OrderServiceTypeSchema, schemaConfig),
          },
        ],
        responses: {
          '200': { description: 'List of orders with pagination metadata' },
          '401': { description: 'Unauthorized' },
        },
      },
      post: {
        operationId: 'createOrder',
        summary: 'Create draft service order with a required active technician',
        description:
          'Initial units and equipment are provided in this request. Later additions are allowed only for installation drafts. FUEL_SENSOR and EQUIPMENT_REPLACEMENT are recognized domain values whose creation is unavailable until their workflows are defined.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: createOrderSchema } },
        },
        responses: {
          '201': { description: 'Draft order created with the selected technician' },
          '400': {
            description: 'Validation error, inactive technician, or unavailable service workflow',
          },
          '404': { description: 'Selected technician does not exist' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
        },
      },
    },
    '/api/v1/orders/{id}': {
      get: {
        operationId: 'getOrderAdministrationDetail',
        summary: 'Get the explicit administrative order detail',
        parameters: [orderIdParameter],
        responses: {
          '200': {
            description: 'Administrative order detail',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { data: orderAdministrationDetailSchema },
                  required: ['data'],
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Administrator permission required' },
          '404': { description: 'Order not found' },
        },
      },
      patch: {
        operationId: 'updateOrder',
        summary: 'Update an editable order; technician selection cannot be cleared',
        parameters: [orderIdParameter],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toJsonSchema(UpdateOrderSchema, schemaConfig) },
          },
        },
        responses: {
          '200': { description: 'Order updated' },
          '400': {
            description:
              'Validation error, invalid state, inactive technician, or unavailable service workflow',
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Order or technician not found' },
          '409': { description: 'Order version conflict' },
        },
      },
    },
    '/api/v1/orders/{id}/execution': {
      get: {
        operationId: 'getOrderExecutionDetail',
        summary: 'Get the least-privilege order detail required for service execution',
        parameters: [orderIdParameter],
        responses: {
          '200': {
            description: 'Execution order detail without administrative or billing data',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { data: orderExecutionDetailSchema },
                  required: ['data'],
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Order is not accessible to the current technician' },
          '404': { description: 'Order not found' },
        },
      },
    },
    '/api/v1/orders/{id}/units': {
      post: {
        operationId: 'addOrderUnit',
        summary: 'Add a unit to an INSTALLATION draft after creation',
        parameters: [orderIdParameter],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toJsonSchema(CreateUnitSchema, schemaConfig) } },
        },
        responses: {
          '201': { description: 'Unit added' },
          '400': {
            description: 'Validation error, INVALID_ORDER_STATE, or ORDER_ADDITIONS_NOT_ALLOWED',
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Order not found' },
          '409': { description: 'Duplicate unit serial number' },
        },
      },
    },
    '/api/v1/orders/{id}/units/{unitId}/equipment': {
      post: {
        operationId: 'addOrderEquipment',
        summary: 'Add equipment to an INSTALLATION draft after creation',
        parameters: [
          orderIdParameter,
          {
            in: 'path',
            name: 'unitId',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toJsonSchema(AssignEquipmentSchema, schemaConfig) },
          },
        },
        responses: {
          '201': { description: 'Equipment added' },
          '400': {
            description: 'Validation error, INVALID_ORDER_STATE, or ORDER_ADDITIONS_NOT_ALLOWED',
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Order or unit not found' },
          '409': { description: 'Equipment already assigned' },
        },
      },
    },
    '/api/v1/orders/{id}/report': {
      get: {
        operationId: 'getCurrentServiceOrderReport',
        summary: 'Get current service order PDF status',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': { description: 'Current report metadata or null' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Order does not belong to the technician' },
        },
      },
    },
    '/api/v1/orders/{id}/reports': {
      get: {
        operationId: 'listServiceOrderReports',
        summary: 'List generated report versions',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': { description: 'Versioned reports' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Order does not belong to the technician' },
        },
      },
    },
    '/api/v1/orders/{id}/report/generate': {
      post: {
        operationId: 'generateServiceOrderReport',
        summary: 'Generate or retry the service order PDF',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '202': { description: 'Report generation requested' },
          '400': { description: 'Order is not completed' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Administrator permission required' },
        },
      },
    },
    '/api/v1/orders/{id}/report/file': {
      get: {
        operationId: 'downloadCurrentServiceOrderReport',
        summary: 'Download the current private service order PDF',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'PDF file',
            content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Order does not belong to the technician' },
          '409': { description: 'Report is not ready' },
        },
      },
    },
    '/api/v1/orders/{id}/reports/{version}/file': {
      get: {
        operationId: 'downloadServiceOrderReportVersion',
        summary: 'Download a private service order PDF version',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'version', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        responses: {
          '200': {
            description: 'PDF file',
            content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Order does not belong to the technician' },
          '404': { description: 'Report version not found' },
          '409': { description: 'Report is not ready' },
        },
      },
    },
    '/api/v1/shared-technician-access': {
      get: {
        operationId: 'getSharedTechnicianAccess',
        summary: 'Get shared technician access configuration',
        responses: {
          '200': {
            description: 'Shared technician access configuration',
            content: { 'application/json': { schema: sharedTechnicianAccessConfigSchema } },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires users:manage' },
        },
      },
    },
    '/api/v1/shared-technician-access/account': {
      put: {
        operationId: 'updateSharedTechnicianAccessAccount',
        summary: 'Designate or clear shared technician account',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: updateSharedTechnicianAccessAccountSchema } },
        },
        responses: {
          '200': {
            description: 'Updated shared technician access configuration',
            content: { 'application/json': { schema: sharedTechnicianAccessConfigSchema } },
          },
          '400': { description: 'Validation error or invalid technician account' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires users:manage' },
          '409': { description: 'Order access revision conflict' },
        },
      },
    },
    '/api/v1/shared-technician-access/order': {
      put: {
        operationId: 'updateSharedTechnicianAccessOrder',
        summary: 'Enable or revoke order for shared technician access',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: updateSharedTechnicianAccessOrderSchema } },
        },
        responses: {
          '200': {
            description: 'Updated shared technician access configuration',
            content: { 'application/json': { schema: sharedTechnicianAccessConfigSchema } },
          },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires orders:manage' },
          '404': { description: 'Order not found' },
          '409': { description: 'Order access revision conflict or order not eligible' },
        },
      },
    },
    '/api/v1/me/order-access': {
      get: {
        operationId: 'getMeOrderAccess',
        summary: 'Get current user order access mode and active shared order context',
        responses: {
          '200': {
            description: 'Current order access context',
            content: { 'application/json': { schema: meOrderAccessResponseSchema } },
          },
          '401': { description: 'Unauthorized' },
        },
      },
    },
    '/api/v1/billing/summary': {
      get: {
        operationId: 'getBillingSummary',
        summary: 'Get monthly (dueAt/paidAt) and accumulated billing KPIs (ADMIN or BILLING)',
        responses: {
          '200': {
            description: 'Monthly and accumulated billing summary',
            content: { 'application/json': { schema: billingSummarySchema } },
          },
          '400': { description: 'Invalid month format' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
        },
      },
    },
    '/api/v1/billing/invoices': {
      get: {
        operationId: 'listBillingInvoices',
        summary: 'List paginated invoices with derived paid/balance metrics (ADMIN or BILLING)',
        responses: {
          '200': {
            description: 'Paginated list of invoices',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: { type: 'array', items: invoiceSchema },
                    meta: {
                      type: 'object',
                      properties: { pagination: invoicePaginationSchema },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
        },
      },
      post: {
        operationId: 'createBillingInvoice',
        summary: 'Create an invoice (ADMIN or BILLING)',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: createInvoiceSchema } },
        },
        responses: {
          '201': {
            description: 'Created invoice detail',
            content: { 'application/json': { schema: invoiceDetailSchema } },
          },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
          '404': { description: 'Client not found' },
          '409': { description: 'Invoice folio already exists' },
        },
      },
    },
    '/api/v1/billing/invoices/{id}': {
      get: {
        operationId: 'getBillingInvoice',
        summary: 'Get invoice detail with payment history (ADMIN or BILLING)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': {
            description: 'Invoice detail',
            content: { 'application/json': { schema: invoiceDetailSchema } },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
          '404': { description: 'Invoice not found' },
        },
      },
      patch: {
        operationId: 'updateBillingInvoice',
        summary: 'Update invoice metadata (ADMIN or BILLING)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: updateInvoiceSchema } },
        },
        responses: {
          '200': {
            description: 'Updated invoice detail',
            content: { 'application/json': { schema: invoiceDetailSchema } },
          },
          '400': { description: 'Validation error or total below paid amount' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
          '404': { description: 'Invoice or client not found' },
          '409': { description: 'Invoice folio already exists' },
        },
      },
      delete: {
        operationId: 'deleteBillingInvoice',
        summary: 'Soft delete an invoice (ADMIN or BILLING)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          '200': { description: 'Invoice deleted' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
          '404': { description: 'Invoice not found' },
        },
      },
    },
    '/api/v1/billing/invoices/{id}/payments': {
      post: {
        operationId: 'recordBillingInvoicePayment',
        summary: 'Record a partial or full payment against an invoice (ADMIN or BILLING)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: recordInvoicePaymentSchema } },
        },
        responses: {
          '201': {
            description: 'Updated invoice detail with payment history',
            content: { 'application/json': { schema: invoiceDetailSchema } },
          },
          '400': { description: 'Validation error or overpayment' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
          '404': { description: 'Invoice not found' },
          '409': { description: 'Invoice already paid' },
        },
      },
    },
    '/api/v1/billing/invoices/{id}/payments/{paymentId}': {
      delete: {
        operationId: 'deleteBillingInvoicePayment',
        summary: 'Delete a recorded payment and recalculate invoice status (ADMIN or BILLING)',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'paymentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Updated invoice detail after removing payment',
            content: { 'application/json': { schema: invoiceDetailSchema } },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
          '404': { description: 'Invoice or payment not found' },
        },
      },
    },
    '/api/v1/billing/clients': {
      get: {
        operationId: 'listBillingClients',
        summary: 'List client billing accounts with total debt and active unpaid invoice count (ADMIN or BILLING)',
        responses: {
          '200': {
            description: 'List of client billing accounts',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { data: { type: 'array', items: billingClientAccountSchema } },
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
        },
      },
    },
    '/api/v1/billing/clients/{id}': {
      patch: {
        operationId: 'updateBillingClient',
        summary: 'Update client billing account fields and status (ADMIN or BILLING)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: updateBillingClientAccountSchema } },
        },
        responses: {
          '200': {
            description: 'Updated client billing account',
            content: { 'application/json': { schema: billingClientAccountSchema } },
          },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
          '404': { description: 'Client not found' },
        },
      },
    },
    '/api/v1/billing/imports/preview': {
      post: {
        operationId: 'previewBillingExcelImport',
        summary: 'Preview changes from an ERP clients or collections Excel workbook (ADMIN or BILLING)',
        requestBody: {
          required: true,
          content: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
              schema: { type: 'string', format: 'binary' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Preview of detected Excel changes without modifying the database',
            content: { 'application/json': { schema: billingImportPreviewSchema } },
          },
          '400': { description: 'Invalid or unsupported Excel workbook' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
        },
      },
    },
    '/api/v1/billing/imports/apply': {
      post: {
        operationId: 'applyBillingExcelImport',
        summary: 'Apply an ERP clients or collections Excel workbook import (ADMIN or BILLING)',
        requestBody: {
          required: true,
          content: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
              schema: { type: 'string', format: 'binary' },
            },
          },
        },
        responses: {
          '201': {
            description: 'Import applied successfully',
            content: { 'application/json': { schema: billingImportApplyResultSchema } },
          },
          '400': { description: 'Invalid or unsupported Excel workbook' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires billing:manage' },
        },
      },
    },
    '/api/v1/technical-reports': {
      get: {
        operationId: 'getTechnicalReport',
        summary: 'Get weekly technical settlement report grouped by technician (ADMIN or BILLING)',
        responses: {
          '200': {
            description: 'Weekly technical report data',
            content: { 'application/json': { schema: technicalReportResponseSchema } },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires technical-reports:manage' },
        },
      },
    },
    '/api/v1/technical-reports/orders/{id}/dhl': {
      patch: {
        operationId: 'updateTechnicalReportOrderDhl',
        summary: 'Update DHL shipping cost for a reportable order (ADMIN or BILLING)',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: updateOrderDhlShippingSchema } },
        },
        responses: {
          '200': {
            description: 'Updated reportable order',
            content: { 'application/json': { schema: technicalReportOrderSchema } },
          },
          '400': { description: 'Validation error' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires technical-reports:manage' },
          '404': { description: 'Order not found' },
          '409': { description: 'Order is not reportable' },
        },
      },
    },
    '/api/v1/technical-reports/export': {
      get: {
        operationId: 'exportTechnicalReportExcel',
        summary: 'Download weekly consolidated or per-technician Excel report (ADMIN or BILLING)',
        responses: {
          '200': {
            description: 'Excel workbook binary stream',
            content: {
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
                schema: { type: 'string', format: 'binary' },
              },
            },
          },
          '401': { description: 'Unauthorized' },
          '403': { description: 'Forbidden - requires technical-reports:manage' },
          '404': { description: 'Technician not found' },
        },
      },
    },
  },
} as const;
