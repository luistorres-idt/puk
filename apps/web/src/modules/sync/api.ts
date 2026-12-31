import type {
  DispatchNonInvoicingPayoutResult,
  NonInvoicingPayoutBatchDetail,
  NonInvoicingPayoutBatchSummary,
  NonInvoicingPayoutSummary,
  SyncStatus,
  UpdateTechnicalReportSyncSchedule,
} from '@puk/contracts';

import { api } from '@/shared/http/client.js';

interface ApiResponse<T> {
  data: T;
}

export interface SyncOperationItem {
  attempts: number;
  createdAt: string;
  id: string;
  lastAttemptAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  nextAttemptAt: string | null;
  operationType: string;
  orderId: string | null;
  scheduledFor: string | null;
  status: SyncStatus;
  syncedAt: string | null;
  updatedAt: string;
  order: {
    clientNameSnapshot: string;
    folio: string;
    technicianNameSnapshot: string | null;
  } | null;
}

export interface SyncSchedule extends UpdateTechnicalReportSyncSchedule {
  nextSyncAt: string;
  updatedAt: string | null;
}

export interface SyncOperationsResult {
  operations: SyncOperationItem[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  summary: Partial<Record<SyncStatus, number>>;
}

export async function fetchSyncOperations(params: {
  operationType?: string;
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
}): Promise<SyncOperationsResult> {
  const response = await api.get<ApiResponse<SyncOperationsResult>>('/sync', { params });
  return response.data.data;
}

export async function fetchSyncSchedule(): Promise<SyncSchedule> {
  const response = await api.get<ApiResponse<SyncSchedule>>('/sync/schedule');
  return response.data.data;
}

export async function updateSyncSchedule(
  input: UpdateTechnicalReportSyncSchedule,
): Promise<SyncSchedule> {
  const response = await api.put<ApiResponse<SyncSchedule>>('/sync/schedule', input);
  return response.data.data;
}

export async function retrySyncOperation(id: string): Promise<void> {
  await api.post(`/sync/${id}/retry`);
}

export interface DispatchTechnicianReportsResult {
  status: 'SUCCESS' | 'PARTIAL_FAILURE' | 'FAILURE' | 'NO_ORDERS' | 'SKIPPED';
  reason?: string;
  sentCount: number;
  failedCount: number;
  recipient?: string | null;
  consolidatedRecipient?: string | null;
  consolidatedSent?: boolean;
}

export async function dispatchTechnicianReports(): Promise<DispatchTechnicianReportsResult> {
  const response = await api.post<ApiResponse<DispatchTechnicianReportsResult>>(
    '/sync/technician-reports/dispatch',
  );
  return response.data.data;
}

export async function fetchNonInvoicingPayoutSummary(): Promise<NonInvoicingPayoutSummary> {
  const response = await api.get<ApiResponse<NonInvoicingPayoutSummary>>(
    '/non-invoicing-payouts/summary',
  );
  return response.data.data;
}

export async function fetchNonInvoicingPayoutBatches(): Promise<NonInvoicingPayoutBatchSummary[]> {
  const response = await api.get<ApiResponse<NonInvoicingPayoutBatchSummary[]>>(
    '/non-invoicing-payouts/batches',
  );
  return response.data.data;
}

export async function fetchNonInvoicingPayoutBatchDetail(
  id: string,
): Promise<NonInvoicingPayoutBatchDetail> {
  const response = await api.get<ApiResponse<NonInvoicingPayoutBatchDetail>>(
    `/non-invoicing-payouts/batches/${id}`,
  );
  return response.data.data;
}

export async function dispatchNonInvoicingPayout(): Promise<DispatchNonInvoicingPayoutResult> {
  const response = await api.post<ApiResponse<DispatchNonInvoicingPayoutResult>>(
    '/non-invoicing-payouts/dispatch',
  );
  return response.data.data;
}

export async function retryNonInvoicingPayoutBatch(
  id: string,
): Promise<DispatchNonInvoicingPayoutResult> {
  const response = await api.post<ApiResponse<DispatchNonInvoicingPayoutResult>>(
    `/non-invoicing-payouts/batches/${id}/retry`,
  );
  return response.data.data;
}

export async function downloadNonInvoicingPayoutExcel(id: string): Promise<{
  blob: Blob;
  fileName: string;
}> {
  const response = await api.get<Blob>(`/non-invoicing-payouts/batches/${id}/excel`, {
    responseType: 'blob',
  });
  const disposition = response.headers['content-disposition'] as string | undefined;
  const match = disposition?.match(/filename="?([^"]+)"?/i);
  return {
    blob: response.data,
    fileName: match?.[1] ?? `cuenta-consolidada-${id}.xlsx`,
  };
}
