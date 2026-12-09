import ExcelJS from 'exceljs';
import {
  DEFAULT_INVOICE_DUE_DAYS,
  type BillingImportKind,
  type ClientAccountStatus,
  type InvoicePaymentStatus,
  type InvoiceType,
} from '@puk/contracts';
import { AppError } from '../../shared/errors.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const IGNORED_PLACEHOLDER_EMAILS = new Set(['facturacion@idttecnologias.mx']);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ParsedClientImportRow {
  rowNumber: number;
  erpClientId: string | null;
  legalName: string;
  rfc: string | null;
  platformClient: string | null;
  contactName: string | null;
  contactPhone: string | null;
  accountStatus: ClientAccountStatus | null;
  paymentPromiseDate: Date | null;
  suspendedAt: Date | null;
  emails: string[];
}

export interface ParsedInvoiceImportRow {
  rowNumber: number;
  folio: string;
  clientLegalName: string;
  issuedAt: Date;
  dueAt: Date;
  totalAmountCents: number;
  paidAmountCents: number | null;
  paidAt: Date | null;
  paymentStatus: InvoicePaymentStatus;
  invoiceType: InvoiceType | null;
  extraNotes: string | null;
}

export interface ParsedBillingWorkbook {
  kind: BillingImportKind;
  sheetsDetected: string[];
  clients: ParsedClientImportRow[];
  invoices: ParsedInvoiceImportRow[];
  ignoredPlaceholderEmails: number;
  warnings: string[];
}

export function normalizeClientMatchKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export async function parseBillingExcelWorkbook(buffer: Buffer): Promise<ParsedBillingWorkbook> {
  if (buffer.length === 0) {
    throw new AppError(400, 'EMPTY_IMPORT_FILE', 'El archivo Excel está vacío.');
  }

  const workbook = new ExcelJS.Workbook();
  try {
    // ExcelJS expects a standard Buffer at runtime; cast avoids Node 24 Buffer<ArrayBufferLike> mismatch.
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch {
    throw new AppError(
      400,
      'INVALID_EXCEL_FILE',
      'No se pudo leer el archivo .xlsx. Verifica que sea un libro de Excel válido.',
    );
  }

  const sheetsDetected = workbook.worksheets.map((sheet) => sheet.name);
  if (workbook.worksheets.length === 0) {
    throw new AppError(400, 'EMPTY_IMPORT_FILE', 'El archivo Excel no contiene hojas.');
  }

  const contactoSheet = findWorksheetByName(workbook, 'contacto');
  const adeudoSheet = findWorksheetByName(workbook, 'adeudo');

  if (contactoSheet || adeudoSheet) {
    return parseCollectionsWorkbook(sheetsDetected, contactoSheet, adeudoSheet);
  }

  for (const sheet of workbook.worksheets) {
    const headers = extractHeaderIndex(sheet);
    if (
      findHeaderColumn(headers, ['folio']) &&
      findHeaderColumn(headers, ['razon social', 'nombre, denominacion o razon social'])
    ) {
      return parseCollectionsWorkbook(sheetsDetected, null, sheet);
    }
    if (
      findHeaderColumn(headers, ['nombre, denominacion o razon social', 'razon social']) &&
      (findHeaderColumn(headers, ['rfc']) || findHeaderColumn(headers, ['id (base de datos)']))
    ) {
      return parseErpClientsWorkbook(sheetsDetected, sheet);
    }
  }

  throw new AppError(
    400,
    'UNSUPPORTED_EXCEL_FORMAT',
    'No se reconoció el formato del archivo. Sube el catálogo de clientes del ERP o el archivo de cobranza (hojas CONTACTO / ADEUDO).',
  );
}

function parseErpClientsWorkbook(
  sheetsDetected: string[],
  sheet: ExcelJS.Worksheet,
): ParsedBillingWorkbook {
  const headers = extractHeaderIndex(sheet);
  const nameCol = findHeaderColumn(headers, [
    'nombre, denominacion o razon social',
    'razon social',
    'nombre',
  ]);
  const rfcCol = findHeaderColumn(headers, ['rfc']);
  const phoneCol = findHeaderColumn(headers, ['telefono', 'numero']);
  const emailCol = findHeaderColumn(headers, ['correo electronico', 'correo', 'email']);
  const erpIdCol = findHeaderColumn(headers, ['id (base de datos)', 'id']);

  if (!nameCol) {
    throw new AppError(
      400,
      'MISSING_IMPORT_COLUMNS',
      'La hoja de clientes debe incluir la columna "Nombre, denominación o razón Social".',
    );
  }

  const clients: ParsedClientImportRow[] = [];
  const warnings: string[] = [];
  let ignoredPlaceholderEmails = 0;

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const legalName = readStringCell(row.getCell(nameCol));
    if (!legalName) continue;

    const erpClientId = erpIdCol ? readStringCell(row.getCell(erpIdCol)) : null;
    const rfc = rfcCol ? readStringCell(row.getCell(rfcCol))?.toUpperCase() ?? null : null;
    const contactPhone = phoneCol ? readStringCell(row.getCell(phoneCol)) : null;
    const rawEmail = emailCol ? readStringCell(row.getCell(emailCol)) : null;
    const parsedEmails = parseEmailList(rawEmail);
    ignoredPlaceholderEmails += parsedEmails.ignoredPlaceholderCount;

    if (parsedEmails.invalidEmails.length > 0) {
      warnings.push(
        `Fila ${rowNumber} (${legalName}): correo inválido ignorado (${parsedEmails.invalidEmails.join(', ')}).`,
      );
    }

    clients.push({
      rowNumber,
      erpClientId,
      legalName,
      rfc,
      platformClient: null,
      contactName: null,
      contactPhone,
      accountStatus: null,
      paymentPromiseDate: null,
      suspendedAt: null,
      emails: parsedEmails.validEmails,
    });
  }

  return {
    kind: 'ERP_CLIENTS',
    sheetsDetected,
    clients,
    invoices: [],
    ignoredPlaceholderEmails,
    warnings,
  };
}

function parseCollectionsWorkbook(
  sheetsDetected: string[],
  contactoSheet: ExcelJS.Worksheet | null,
  adeudoSheet: ExcelJS.Worksheet | null,
): ParsedBillingWorkbook {
  const clients: ParsedClientImportRow[] = [];
  const invoices: ParsedInvoiceImportRow[] = [];
  const warnings: string[] = [];
  let ignoredPlaceholderEmails = 0;

  if (contactoSheet) {
    const headers = extractHeaderIndex(contactoSheet);
    const statusCol = findHeaderColumn(headers, ['estatus de cuenta', 'estatus']);
    const legalNameCol = findHeaderColumn(headers, ['razon social']);
    const platformCol = findHeaderColumn(headers, ['cliente en plataforma', 'plataforma']);
    const promiseCol = findHeaderColumn(headers, ['fecha promesa pago', 'promesa de pago']);
    const suspendedCol = findHeaderColumn(headers, [
      'fecha de suspencion',
      'fecha de suspension',
    ]);
    const contactNameCol = findHeaderColumn(headers, ['nombre', 'contacto']);
    const phoneCol = findHeaderColumn(headers, ['numero', 'telefono']);
    const emailCol = findHeaderColumn(headers, ['correo', 'correo electronico', 'email']);

    if (!legalNameCol) {
      warnings.push('La hoja CONTACTO no tiene columna "RAZÓN SOCIAL" y fue omitida.');
    } else {
      for (let rowNumber = 2; rowNumber <= contactoSheet.rowCount; rowNumber += 1) {
        const row = contactoSheet.getRow(rowNumber);
        const legalName = readStringCell(row.getCell(legalNameCol));
        if (!legalName) continue;

        const rawStatus = statusCol ? readStringCell(row.getCell(statusCol)) : null;
        const parsedStatus = parseAccountStatus(rawStatus);
        const paymentPromiseDate = promiseCol ? readDateCell(row.getCell(promiseCol)) : null;
        const suspendedAt = suspendedCol ? readDateCell(row.getCell(suspendedCol)) : null;

        let accountStatus = parsedStatus;
        if (accountStatus === 'PAYMENT_PROMISE' && !paymentPromiseDate) {
          accountStatus = 'ACTIVE';
          warnings.push(
            `CONTACTO fila ${rowNumber} (${legalName}): estatus "Promesa de pago" sin fecha válida; se ajustó a Activo.`,
          );
        }

        const rawEmail = emailCol ? readStringCell(row.getCell(emailCol)) : null;
        const parsedEmails = parseEmailList(rawEmail);
        ignoredPlaceholderEmails += parsedEmails.ignoredPlaceholderCount;

        if (parsedEmails.invalidEmails.length > 0) {
          warnings.push(
            `CONTACTO fila ${rowNumber} (${legalName}): correo inválido ignorado (${parsedEmails.invalidEmails.join(', ')}).`,
          );
        }

        clients.push({
          rowNumber,
          erpClientId: null,
          legalName,
          rfc: null,
          platformClient: platformCol ? readStringCell(row.getCell(platformCol)) : null,
          contactName: contactNameCol ? readStringCell(row.getCell(contactNameCol)) : null,
          contactPhone: phoneCol ? readStringCell(row.getCell(phoneCol)) : null,
          accountStatus,
          paymentPromiseDate,
          suspendedAt,
          emails: parsedEmails.validEmails,
        });
      }
    }
  }

  if (adeudoSheet) {
    const headers = extractHeaderIndex(adeudoSheet);
    const legalNameCol = findHeaderColumn(headers, ['razon social']);
    const issuedAtCol = findHeaderColumn(headers, ['fecha facturacion', 'fecha de facturacion']);
    const dueAtCol = findHeaderColumn(headers, ['fecha vencimiento factura', 'fecha vencimiento']);
    const folioCol = findHeaderColumn(headers, ['folio']);
    const totalCol = findHeaderColumn(headers, ['total factura', 'total']);
    const paidCol = findHeaderColumn(headers, ['total pagado', 'pagado']);
    const paidAtCol = findHeaderColumn(headers, ['fecha pago', 'fecha de pago']);
    const statusCol = findHeaderColumn(headers, ['estatus de pago', 'estatus']);
    const typeCol = findHeaderColumn(headers, ['tipo de factura', 'tipo']);

    if (!legalNameCol || !folioCol || !totalCol || !issuedAtCol) {
      throw new AppError(
        400,
        'MISSING_IMPORT_COLUMNS',
        'La hoja ADEUDO debe incluir las columnas RAZON SOCIAL, FECHA FACTURACION, FOLIO y TOTAL FACTURA.',
      );
    }

    const seenFolios = new Map<string, number>();

    for (let rowNumber = 2; rowNumber <= adeudoSheet.rowCount; rowNumber += 1) {
      const row = adeudoSheet.getRow(rowNumber);
      const clientLegalName = readStringCell(row.getCell(legalNameCol));
      const folio = readStringCell(row.getCell(folioCol));
      if (!clientLegalName && !folio) continue;

      if (!clientLegalName || !folio) {
        warnings.push(`ADEUDO fila ${rowNumber}: omitida por faltar razón social o folio.`);
        continue;
      }

      const issuedAt = readDateCell(row.getCell(issuedAtCol));
      if (!issuedAt) {
        warnings.push(`ADEUDO fila ${rowNumber} (${folio}): omitida por fecha de facturación inválida.`);
        continue;
      }

      const totalAmountCents = readMoneyCentsCell(row.getCell(totalCol));
      if (totalAmountCents === null || totalAmountCents <= 0) {
        warnings.push(`ADEUDO fila ${rowNumber} (${folio}): omitida por total de factura inválido.`);
        continue;
      }

      const parsedDueAt = dueAtCol ? readDateCell(row.getCell(dueAtCol)) : null;
      const dueAt =
        parsedDueAt && parsedDueAt.getTime() >= issuedAt.getTime()
          ? parsedDueAt
          : new Date(issuedAt.getTime() + DEFAULT_INVOICE_DUE_DAYS * MS_PER_DAY);

      const paidAmountCents = paidCol ? readMoneyCentsCell(row.getCell(paidCol)) : null;
      const paidAt = paidAtCol ? readDateCell(row.getCell(paidAtCol)) : null;
      const rawStatus = statusCol ? readStringCell(row.getCell(statusCol)) : null;
      const paymentStatus = parsePaymentStatus(rawStatus);
      const rawType = typeCol ? readStringCell(row.getCell(typeCol)) : null;
      const { invoiceType, extraNotes } = parseInvoiceType(rawType);

      const parsedRow: ParsedInvoiceImportRow = {
        rowNumber,
        folio,
        clientLegalName,
        issuedAt,
        dueAt,
        totalAmountCents,
        paidAmountCents,
        paidAt,
        paymentStatus,
        invoiceType,
        extraNotes,
      };

      const folioKey = folio.toUpperCase();
      const existingIndex = seenFolios.get(folioKey);
      if (existingIndex !== undefined) {
        warnings.push(
          `ADEUDO fila ${rowNumber}: folio duplicado "${folio}" en el archivo; se usará la última fila.`,
        );
        invoices[existingIndex] = parsedRow;
      } else {
        seenFolios.set(folioKey, invoices.length);
        invoices.push(parsedRow);
      }
    }
  }

  return {
    kind: 'COLLECTIONS_WORKBOOK',
    sheetsDetected,
    clients,
    invoices,
    ignoredPlaceholderEmails,
    warnings,
  };
}

function findWorksheetByName(
  workbook: ExcelJS.Workbook,
  normalizedTarget: string,
): ExcelJS.Worksheet | null {
  return (
    workbook.worksheets.find((sheet) => normalizeHeader(sheet.name) === normalizedTarget) ?? null
  );
}

function extractHeaderIndex(sheet: ExcelJS.Worksheet): Map<string, number> {
  const index = new Map<string, number>();
  const headerRow = sheet.getRow(1);
  for (let col = 1; col <= sheet.columnCount; col += 1) {
    const text = readStringCell(headerRow.getCell(col));
    if (!text) continue;
    const normalized = normalizeHeader(text);
    if (!index.has(normalized)) {
      index.set(normalized, col);
    }
  }
  return index;
}

function findHeaderColumn(headers: Map<string, number>, candidates: string[]): number | null {
  for (const candidate of candidates) {
    const col = headers.get(normalizeHeader(candidate));
    if (col !== undefined) return col;
  }
  return null;
}

function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function unwrapCellValue(cell: ExcelJS.Cell): unknown {
  const raw = cell.value;
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') {
    if (raw instanceof Date) return raw;
    if ('result' in raw) return (raw as { result?: unknown }).result ?? null;
    if ('text' in raw && typeof (raw as { text?: unknown }).text === 'string') {
      return (raw as { text: string }).text;
    }
    if ('richText' in raw && Array.isArray((raw as { richText?: unknown[] }).richText)) {
      return (raw as { richText: Array<{ text?: string }> }).richText
        .map((part) => part.text ?? '')
        .join('');
    }
  }
  return raw;
}

function readStringCell(cell: ExcelJS.Cell): string | null {
  const value = unwrapCellValue(cell);
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const str = String(value).replace(/\s+/g, ' ').trim();
  return str.length === 0 ? null : str;
}

function readDateCell(cell: ExcelJS.Cell): Date | null {
  const value = unwrapCellValue(cell);
  if (value === null || value === undefined) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 20_000 && value < 80_000) {
    // Excel serial date (days since 1899-12-30)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(value) * MS_PER_DAY;
    return new Date(utcMs);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(trimmed);
    if (dmy) {
      const day = Number(dmy[1]);
      const month = Number(dmy[2]);
      const year = dmy[3]!.length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return new Date(Date.UTC(year, month - 1, day));
      }
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) return new Date(parsed);
  }
  return null;
}

function readMoneyCentsCell(cell: ExcelJS.Cell): number | null {
  const value = unwrapCellValue(cell);
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value * 100);
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[$,\s]/g, '').trim();
    if (!cleaned) return null;
    const numeric = Number(cleaned);
    if (Number.isFinite(numeric)) return Math.round(numeric * 100);
  }
  return null;
}

function parseAccountStatus(raw: string | null): ClientAccountStatus | null {
  if (!raw) return null;
  const normalized = normalizeHeader(raw);
  if (normalized.includes('suspend')) return 'SUSPENDED';
  if (normalized.includes('promesa')) return 'PAYMENT_PROMISE';
  if (normalized.includes('proceso')) return 'PAYMENT_IN_PROGRESS';
  if (normalized.includes('activo')) return 'ACTIVE';
  return null;
}

function parsePaymentStatus(raw: string | null): InvoicePaymentStatus {
  if (!raw) return 'UNPAID';
  const normalized = normalizeHeader(raw);
  if (normalized === 'pagada' || normalized === 'pagado') return 'PAID';
  return 'UNPAID';
}

function parseInvoiceType(raw: string | null): {
  invoiceType: InvoiceType | null;
  extraNotes: string | null;
} {
  if (!raw) return { invoiceType: null, extraNotes: null };
  const normalized = normalizeHeader(raw);
  if (normalized.includes('mensualidad')) {
    return { invoiceType: 'MONTHLY', extraNotes: null };
  }
  if (normalized.includes('servicio tecnico') || normalized.includes('servicip tecnico')) {
    return { invoiceType: 'TECHNICAL_SERVICE', extraNotes: null };
  }
  return { invoiceType: null, extraNotes: `Tipo en ERP: ${raw}` };
}

function parseEmailList(raw: string | null): {
  validEmails: string[];
  invalidEmails: string[];
  ignoredPlaceholderCount: number;
} {
  if (!raw) {
    return { validEmails: [], invalidEmails: [], ignoredPlaceholderCount: 0 };
  }
  const validEmails: string[] = [];
  const invalidEmails: string[] = [];
  const seen = new Set<string>();
  let ignoredPlaceholderCount = 0;

  for (const token of raw.split(/[;,/\s]+/)) {
    const email = token.trim().toLowerCase();
    if (!email) continue;
    if (IGNORED_PLACEHOLDER_EMAILS.has(email)) {
      ignoredPlaceholderCount += 1;
      continue;
    }
    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      invalidEmails.push(token.trim());
      continue;
    }
    if (!seen.has(email)) {
      seen.add(email);
      validEmails.push(email);
    }
  }

  return { validEmails, invalidEmails, ignoredPlaceholderCount };
}
