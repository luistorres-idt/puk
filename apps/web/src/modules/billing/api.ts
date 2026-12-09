import type {
  BillingClientAccount,
  BillingImportApplyResult,
  BillingImportPreview,
  BillingSummary,
  ClientEmail,
  CreateInvoice,
  Invoice,
  InvoiceDetail,
  InvoicePagination,
  InvoicePaymentStatus,
  InvoiceType,
  RecordInvoicePayment,
  SaveClientEmail,
  UpdateBillingClientAccount,
  UpdateInvoice,
} from '@puk/contracts';
import { api, type ApiResponse } from '@/shared/http/client.js';

export interface InvoiceFilterParams {
  clientId?: string;
  paymentStatus?: InvoicePaymentStatus;
  invoiceType?: InvoiceType;
  overdueOnly?: boolean;
  search?: string;
  month?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedInvoicesResponse {
  items: Invoice[];
  pagination: InvoicePagination;
}

interface PaginatedApiResponse<T> extends ApiResponse<T> {
  meta: {
    requestId: string;
    pagination?: InvoicePagination;
  };
}

export async function getBillingSummary(month?: string): Promise<BillingSummary> {
  const params = month ? { month } : undefined;
  return (await api.get<ApiResponse<BillingSummary>>('/billing/summary', { params })).data.data;
}

export async function listInvoices(
  filters: InvoiceFilterParams = {},
): Promise<PaginatedInvoicesResponse> {
  const params: Record<string, string> = {};
  if (filters.clientId) params.clientId = filters.clientId;
  if (filters.paymentStatus) params.paymentStatus = filters.paymentStatus;
  if (filters.invoiceType) params.invoiceType = filters.invoiceType;
  if (filters.overdueOnly) params.overdueOnly = 'true';
  if (filters.search?.trim()) params.search = filters.search.trim();
  if (filters.month) params.month = filters.month;
  if (filters.page) params.page = String(filters.page);
  if (filters.pageSize) params.pageSize = String(filters.pageSize);

  const response = (await api.get<PaginatedApiResponse<Invoice[]>>('/billing/invoices', { params }))
    .data;
  const items = response.data;
  const fallbackPageSize = filters.pageSize ?? 25;
  const pagination: InvoicePagination = response.meta?.pagination ?? {
    page: filters.page ?? 1,
    pageSize: fallbackPageSize,
    total: items.length,
    totalPages: Math.max(1, Math.ceil(items.length / fallbackPageSize)),
  };
  return { items, pagination };
}

export async function getInvoice(id: string): Promise<InvoiceDetail> {
  return (await api.get<ApiResponse<InvoiceDetail>>(`/billing/invoices/${id}`)).data.data;
}

export async function createInvoice(input: CreateInvoice): Promise<InvoiceDetail> {
  return (await api.post<ApiResponse<InvoiceDetail>>('/billing/invoices', input)).data.data;
}

export async function updateInvoice(id: string, input: UpdateInvoice): Promise<InvoiceDetail> {
  return (await api.patch<ApiResponse<InvoiceDetail>>(`/billing/invoices/${id}`, input)).data.data;
}

export async function deleteInvoice(id: string): Promise<void> {
  await api.delete(`/billing/invoices/${id}`);
}

export async function recordInvoicePayment(
  invoiceId: string,
  input: RecordInvoicePayment,
): Promise<InvoiceDetail> {
  return (
    await api.post<ApiResponse<InvoiceDetail>>(`/billing/invoices/${invoiceId}/payments`, input)
  ).data.data;
}

export async function deleteInvoicePayment(
  invoiceId: string,
  paymentId: string,
): Promise<InvoiceDetail> {
  return (
    await api.delete<ApiResponse<InvoiceDetail>>(
      `/billing/invoices/${invoiceId}/payments/${paymentId}`,
    )
  ).data.data;
}

export async function listBillingClients(month?: string): Promise<BillingClientAccount[]> {
  const params = month ? { month } : undefined;
  return (await api.get<ApiResponse<BillingClientAccount[]>>('/billing/clients', { params })).data
    .data;
}

export async function updateBillingClient(
  id: string,
  input: UpdateBillingClientAccount,
): Promise<BillingClientAccount> {
  return (await api.patch<ApiResponse<BillingClientAccount>>(`/billing/clients/${id}`, input)).data
    .data;
}

export async function addBillingClientEmail(
  id: string,
  input: SaveClientEmail,
): Promise<ClientEmail> {
  return (await api.post<ApiResponse<ClientEmail>>(`/billing/clients/${id}/emails`, input)).data
    .data;
}

export async function removeBillingClientEmail(id: string, emailId: string): Promise<void> {
  await api.delete(`/billing/clients/${id}/emails/${emailId}`);
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function previewBillingExcelImport(file: File): Promise<BillingImportPreview> {
  const buffer = await file.arrayBuffer();
  return (
    await api.post<ApiResponse<BillingImportPreview>>('/billing/imports/preview', buffer, {
      headers: {
        'Content-Type': XLSX_MIME,
        'x-file-name': encodeURIComponent(file.name),
      },
    })
  ).data.data;
}

export async function applyBillingExcelImport(file: File): Promise<BillingImportApplyResult> {
  const buffer = await file.arrayBuffer();
  return (
    await api.post<ApiResponse<BillingImportApplyResult>>('/billing/imports/apply', buffer, {
      headers: {
        'Content-Type': XLSX_MIME,
        'x-file-name': encodeURIComponent(file.name),
      },
    })
  ).data.data;
}
