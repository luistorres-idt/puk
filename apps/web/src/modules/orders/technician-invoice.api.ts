import type {
  SendTechnicianInvoiceEmailResult,
  TechnicianInvoiceContext,
  TechnicianPortalInvoiceOrder,
  TechnicianPortalInvoicesResponse,
  ValidateTechnicianInvoice,
} from '@puk/contracts';
import { api, type ApiResponse } from '@/shared/http/client.js';

export async function fetchTechnicianInvoiceContext(
  orderId: string,
): Promise<TechnicianInvoiceContext> {
  const response = await api.get<ApiResponse<TechnicianInvoiceContext>>(
    `/orders/${orderId}/technician-invoice`,
  );
  return response.data.data;
}

export async function uploadTechnicianInvoicePdf(
  orderId: string,
  file: File,
): Promise<TechnicianInvoiceContext> {
  const response = await api.put<ApiResponse<TechnicianInvoiceContext>>(
    `/orders/${orderId}/technician-invoice`,
    file,
    {
      headers: {
        'Content-Type': 'application/pdf',
        'X-File-Name': encodeURIComponent(file.name),
      },
    },
  );
  return response.data.data;
}

export async function validateTechnicianInvoice(
  orderId: string,
  input: ValidateTechnicianInvoice,
): Promise<TechnicianInvoiceContext> {
  const response = await api.post<ApiResponse<TechnicianInvoiceContext>>(
    `/orders/${orderId}/technician-invoice/validate`,
    input,
  );
  return response.data.data;
}

export async function sendTechnicianInvoiceEmail(
  orderId: string,
): Promise<SendTechnicianInvoiceEmailResult> {
  const response = await api.post<ApiResponse<SendTechnicianInvoiceEmailResult>>(
    `/orders/${orderId}/technician-invoice/send`,
  );
  return response.data.data;
}

export async function verifyTechnicianInvoiceSat(
  orderId: string,
): Promise<TechnicianInvoiceContext> {
  const response = await api.post<ApiResponse<TechnicianInvoiceContext>>(
    `/orders/${orderId}/technician-invoice/verify-sat`,
  );
  return response.data.data;
}

export async function fetchTechnicianInvoiceFileUrl(
  orderId: string,
  fallbackFileName = 'factura-tecnico.pdf',
): Promise<{ url: string; fileName: string }> {
  const response = await api.get<Blob>(`/orders/${orderId}/technician-invoice/file`, {
    responseType: 'blob',
  });
  const disposition = String(response.headers['content-disposition'] ?? '');
  const match = disposition.match(/filename="([^"]+)"/i);
  const fileName = match?.[1] ?? fallbackFileName;
  const blob =
    response.data instanceof Blob
      ? response.data
      : new Blob([response.data], { type: 'application/pdf' });
  return {
    url: URL.createObjectURL(blob),
    fileName,
  };
}

export async function uploadTechnicianInvoicePaymentReceipt(
  orderId: string,
  file: File,
  notes?: string | null,
): Promise<TechnicianInvoiceContext> {
  const headers: Record<string, string> = {
    'Content-Type': file.type || 'application/octet-stream',
    'X-File-Name': encodeURIComponent(file.name),
  };
  if (notes?.trim()) {
    headers['X-Receipt-Notes'] = encodeURIComponent(notes.trim());
  }
  const response = await api.put<ApiResponse<TechnicianInvoiceContext>>(
    `/orders/${orderId}/technician-invoice/payment-receipt`,
    file,
    { headers },
  );
  return response.data.data;
}

export async function fetchTechnicianInvoicePaymentReceiptUrl(
  orderId: string,
  fallbackFileName = 'comprobante-pago.pdf',
): Promise<{ url: string; fileName: string; mimeType: string }> {
  const response = await api.get<Blob>(
    `/orders/${orderId}/technician-invoice/payment-receipt/file`,
    { responseType: 'blob' },
  );
  const disposition = String(response.headers['content-disposition'] ?? '');
  const match = disposition.match(/filename="([^"]+)"/i);
  const fileName = match?.[1] ?? fallbackFileName;
  const mimeType = String(response.headers['content-type'] ?? 'application/pdf');
  const blob =
    response.data instanceof Blob
      ? response.data
      : new Blob([response.data], { type: mimeType });
  return {
    url: URL.createObjectURL(blob),
    fileName,
    mimeType,
  };
}

export async function fetchMyTechnicianInvoiceOrders(): Promise<TechnicianPortalInvoicesResponse> {
  const response = await api.get<ApiResponse<TechnicianPortalInvoicesResponse>>(
    '/technician-invoices/my-orders',
  );
  return response.data.data;
}

export async function uploadMyTechnicianInvoicePdf(
  orderId: string,
  file: File,
): Promise<TechnicianPortalInvoiceOrder> {
  const response = await api.put<ApiResponse<TechnicianPortalInvoiceOrder>>(
    `/technician-invoices/my-orders/${orderId}`,
    file,
    {
      headers: {
        'Content-Type': 'application/pdf',
        'X-File-Name': encodeURIComponent(file.name),
      },
    },
  );
  return response.data.data;
}

export async function fetchMyTechnicianInvoiceFileUrl(
  orderId: string,
  fallbackFileName = 'factura.pdf',
): Promise<{ url: string; fileName: string }> {
  const response = await api.get<Blob>(`/technician-invoices/my-orders/${orderId}/file`, {
    responseType: 'blob',
  });
  const disposition = String(response.headers['content-disposition'] ?? '');
  const match = disposition.match(/filename="([^"]+)"/i);
  const fileName = match?.[1] ?? fallbackFileName;
  const blob =
    response.data instanceof Blob
      ? response.data
      : new Blob([response.data], { type: 'application/pdf' });
  return {
    url: URL.createObjectURL(blob),
    fileName,
  };
}
