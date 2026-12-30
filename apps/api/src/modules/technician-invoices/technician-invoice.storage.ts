import { createHash } from 'node:crypto';
import type { DriveFolderResolver } from '../../integrations/google-drive/drive-folder-resolver.js';
import type { GoogleDriveClient } from '../../integrations/google-drive/google-drive.client.js';
import { AppError } from '../../shared/errors.js';

export const MAX_TECHNICIAN_INVOICE_BYTES = 15 * 1024 * 1024;
export const MAX_PAYMENT_RECEIPT_BYTES = 15 * 1024 * 1024;
export const MAX_TECHNICIAN_INVOICE_EMAIL_BYTES = 20 * 1024 * 1024;

export interface TechnicianInvoiceDrivePort {
  client: Pick<GoogleDriveClient, 'generateId' | 'headFile' | 'uploadFile' | 'getFile'>;
  folders: Pick<DriveFolderResolver, 'ensureSharedOrderFolder'>;
}

export interface StoredTechnicianInvoicePdf {
  readonly objectKey: string;
  readonly fileName: string;
  readonly mimeType: 'application/pdf';
  readonly sizeBytes: number;
  readonly checksum: string;
}

export type PaymentReceiptMimeType =
  | 'application/pdf'
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp';

export interface StoredPaymentReceiptFile {
  readonly objectKey: string;
  readonly fileName: string;
  readonly mimeType: PaymentReceiptMimeType;
  readonly sizeBytes: number;
  readonly checksum: string;
}

const PDF_MAGIC_HEADER = Buffer.from('%PDF-', 'ascii');
const PNG_MAGIC_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC_HEADER = Buffer.from([0xff, 0xd8, 0xff]);
const RIFF_MAGIC_HEADER = Buffer.from('RIFF', 'ascii');
const WEBP_MAGIC_HEADER = Buffer.from('WEBP', 'ascii');

export function sanitizePdfFileName(rawFileName: string | null | undefined, fallback: string): string {
  const base = (rawFileName ?? '').trim().replaceAll('\\', '/').split('/').pop() ?? '';
  const cleaned = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  const withoutExt = cleaned.replace(/\.pdf$/i, '').slice(0, 140);
  const stem = withoutExt.length > 0 ? withoutExt : fallback;
  return `${stem}.pdf`;
}

export function sanitizePaymentReceiptFileName(
  rawFileName: string | null | undefined,
  fallback: string,
  extension: 'pdf' | 'png' | 'jpg' | 'webp',
): string {
  const base = (rawFileName ?? '').trim().replaceAll('\\', '/').split('/').pop() ?? '';
  const cleaned = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  const withoutExt = cleaned.replace(/\.(pdf|png|jpe?g|webp)$/i, '').slice(0, 140);
  const stem = withoutExt.length > 0 ? withoutExt : fallback;
  return `${stem}.${extension}`;
}

export function detectPaymentReceiptFileType(body: Uint8Array): {
  mimeType: PaymentReceiptMimeType;
  extension: 'pdf' | 'png' | 'jpg' | 'webp';
} {
  if (body.byteLength === 0) {
    throw new AppError(400, 'EMPTY_PAYMENT_RECEIPT_FILE', 'Adjunta un comprobante válido.');
  }
  if (body.byteLength > MAX_PAYMENT_RECEIPT_BYTES) {
    throw new AppError(
      413,
      'PAYMENT_RECEIPT_FILE_TOO_LARGE',
      'El comprobante excede el tamaño máximo permitido de 15 MiB.',
    );
  }
  const head = Buffer.from(body.subarray(0, 16));
  if (head.byteLength >= PDF_MAGIC_HEADER.byteLength && head.subarray(0, 5).equals(PDF_MAGIC_HEADER)) {
    return { mimeType: 'application/pdf', extension: 'pdf' };
  }
  if (head.byteLength >= PNG_MAGIC_HEADER.byteLength && head.subarray(0, 8).equals(PNG_MAGIC_HEADER)) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  if (head.byteLength >= JPEG_MAGIC_HEADER.byteLength && head.subarray(0, 3).equals(JPEG_MAGIC_HEADER)) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (
    head.byteLength >= 12 &&
    head.subarray(0, 4).equals(RIFF_MAGIC_HEADER) &&
    head.subarray(8, 12).equals(WEBP_MAGIC_HEADER)
  ) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  throw new AppError(
    415,
    'INVALID_PAYMENT_RECEIPT_FILE',
    'El comprobante debe ser un archivo PDF, JPG, PNG o WebP válido.',
  );
}

export function validateTechnicianInvoicePdf(body: Uint8Array): void {
  if (body.byteLength === 0) {
    throw new AppError(400, 'EMPTY_INVOICE_FILE', 'Adjunta un archivo PDF válido.');
  }
  if (body.byteLength > MAX_TECHNICIAN_INVOICE_BYTES) {
    throw new AppError(
      413,
      'INVOICE_FILE_TOO_LARGE',
      'El archivo PDF excede el tamaño máximo permitido de 15 MiB.',
    );
  }
  const header = Buffer.from(body.subarray(0, PDF_MAGIC_HEADER.byteLength));
  if (header.byteLength < PDF_MAGIC_HEADER.byteLength || !header.equals(PDF_MAGIC_HEADER)) {
    throw new AppError(415, 'INVALID_PDF_FILE', 'El archivo debe ser un PDF válido.');
  }
}

export function computePdfChecksum(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function storeTechnicianInvoicePdf(params: {
  drive: TechnicianInvoiceDrivePort;
  order: {
    id: string;
    folio: string;
    clientSheetId: string;
    clientNameSnapshot: string;
  };
  fileName: string;
  bytes: Uint8Array;
}): Promise<StoredTechnicianInvoicePdf> {
  const parentId = await params.drive.folders.ensureSharedOrderFolder({
    clientSheetId: params.order.clientSheetId,
    clientNameSnapshot: params.order.clientNameSnapshot,
    orderId: params.order.id,
    folio: params.order.folio,
  });

  const objectKey = await params.drive.client.generateId();
  const safeName = sanitizePdfFileName(params.fileName, `factura-${params.order.folio}`);
  const checksum = computePdfChecksum(params.bytes);

  await params.drive.client.uploadFile({
    id: objectKey,
    parentId,
    name: safeName,
    mimeType: 'application/pdf',
    body: params.bytes,
  });

  return {
    objectKey,
    fileName: safeName,
    mimeType: 'application/pdf',
    sizeBytes: params.bytes.byteLength,
    checksum,
  };
}

export async function storePaymentReceiptFile(params: {
  drive: TechnicianInvoiceDrivePort;
  order: {
    id: string;
    folio: string;
    clientSheetId: string;
    clientNameSnapshot: string;
  };
  fileName: string;
  mimeType: PaymentReceiptMimeType;
  extension: 'pdf' | 'png' | 'jpg' | 'webp';
  bytes: Uint8Array;
}): Promise<StoredPaymentReceiptFile> {
  const parentId = await params.drive.folders.ensureSharedOrderFolder({
    clientSheetId: params.order.clientSheetId,
    clientNameSnapshot: params.order.clientNameSnapshot,
    orderId: params.order.id,
    folio: params.order.folio,
  });

  const objectKey = await params.drive.client.generateId();
  const safeName = sanitizePaymentReceiptFileName(
    params.fileName,
    `comprobante-pago-${params.order.folio}`,
    params.extension,
  );
  const checksum = computePdfChecksum(params.bytes);

  await params.drive.client.uploadFile({
    id: objectKey,
    parentId,
    name: safeName,
    mimeType: params.mimeType,
    body: params.bytes,
  });

  return {
    objectKey,
    fileName: safeName,
    mimeType: params.mimeType,
    sizeBytes: params.bytes.byteLength,
    checksum,
  };
}

export async function readTechnicianInvoicePdf(
  drive: TechnicianInvoiceDrivePort,
  objectKey: string,
): Promise<Uint8Array | null> {
  return drive.client.getFile(objectKey);
}
