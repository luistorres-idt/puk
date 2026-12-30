import jsQRModule from 'jsqr';
import sharp from 'sharp';
import { extractImages, extractText, getDocumentProxy } from 'unpdf';
import type { TechnicianInvoiceExtractionStatus } from '@puk/contracts';

const decodeQr = typeof jsQRModule === 'function' ? jsQRModule : jsQRModule.default;

const MAX_QR_SCAN_PAGES = 5;
const MIN_QR_IMAGE_SIZE = 50;
const MAX_QR_IMAGE_SIZE = 2000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PdfTextExtractorPort {
  extractText(bytes: Uint8Array): Promise<string>;
  extractQrPayloads?(bytes: Uint8Array): Promise<string[]>;
}

export interface SatQrPayload {
  readonly uuid: string | null;
  readonly total: string | null;
  readonly issuerRfc: string | null;
  readonly recipientRfc: string | null;
}

export interface ExtractedInvoiceFields {
  readonly extractionStatus: TechnicianInvoiceExtractionStatus;
  readonly extractedSubtotal: string | null;
  readonly extractedIva: string | null;
  readonly extractedTotal: string | null;
  readonly extractedFolio: string | null;
  readonly satQr?: SatQrPayload | null;
}

export class UnpdfTextExtractor implements PdfTextExtractorPort {
  public async extractText(bytes: Uint8Array): Promise<string> {
    const result = await extractText(new Uint8Array(bytes), { mergePages: true });
    return typeof result.text === 'string' ? result.text : '';
  }

  public async extractQrPayloads(bytes: Uint8Array): Promise<string[]> {
    const payloads: string[] = [];
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    try {
      const pageLimit = Math.min(pdf.numPages, MAX_QR_SCAN_PAGES);
      for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
        const images = await extractImages(pdf, pageNumber);
        for (const image of images) {
          const { width, height, data } = image;
          const minDim = Math.min(width, height);
          const maxDim = Math.max(width, height);
          const aspectRatio = height > 0 ? width / height : 0;
          if (
            minDim < MIN_QR_IMAGE_SIZE ||
            maxDim > MAX_QR_IMAGE_SIZE ||
            aspectRatio < 0.75 ||
            aspectRatio > 1.33 ||
            data.byteLength !== width * height * 4
          ) {
            continue;
          }
          try {
            const clamped = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
            let decoded = decodeQr(clamped, width, height, { inversionAttempts: 'attemptBoth' });
            if (!decoded?.data && maxDim <= 600) {
              const { data: resized, info } = await sharp(
                Buffer.from(data.buffer, data.byteOffset, data.byteLength),
                { raw: { width, height, channels: 4 } },
              )
                .resize(width * 2, height * 2, { kernel: 'cubic' })
                .ensureAlpha()
                .raw()
                .toBuffer({ resolveWithObject: true });
              decoded = decodeQr(
                new Uint8ClampedArray(resized.buffer, resized.byteOffset, resized.byteLength),
                info.width,
                info.height,
                { inversionAttempts: 'attemptBoth' },
              );
            }
            if (decoded?.data) {
              payloads.push(decoded.data);
            }
          } catch {
            // Skip unreadable images without aborting remaining pages.
          }
        }
      }
    } finally {
      await pdf.cleanup?.();
    }
    return payloads;
  }
}

function normalizeMxnAmount(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[$\s,]/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0 || value > 99_999_999.99) {
    return null;
  }
  return value.toFixed(2);
}

function normalizeSatTotal(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(cleaned)) {
    return null;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0 || value > 99_999_999.99) {
    return null;
  }
  return value.toFixed(2);
}

function normalizeKerning(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\bI\s+V\s+A\b/gi, 'IVA')
    .replace(/\bSub\s+(total)\b/gi, 'Subtotal')
    .replace(/\bIm\s+(porte)\b/gi, 'Importe')
    .trim();
}

export function parseSatQrPayload(payload: string): SatQrPayload | null {
  const trimmed = payload.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    const id = url.searchParams.get('id')?.trim() ?? null;
    const tt = url.searchParams.get('tt');
    const re = url.searchParams.get('re')?.trim().toUpperCase() || null;
    const rr = url.searchParams.get('rr')?.trim().toUpperCase() || null;
    const isSatHost = url.hostname.toLowerCase().includes('verificacfdi.facturaelectronica.sat.gob.mx');
    if (!isSatHost && !(id && tt)) {
      return null;
    }
    const uuid = id && UUID_PATTERN.test(id) ? id.toUpperCase() : null;
    const total = normalizeSatTotal(tt);
    if (!uuid && !total && !re && !rr) {
      return null;
    }
    return { uuid, total, issuerRfc: re, recipientRfc: rr };
  } catch {
    return null;
  }
}

const AMOUNT_TOKEN =
  '(?:\\$\\s*(\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)|(\\d{1,3}(?:,\\d{3})*\\.\\d{1,2}|\\d+\\.\\d{1,2}))';

const IVA_RATE_SUFFIX =
  '(?:\\s+trasladado)?(?:\\s*\\(\\s*(?:16(?:\\.0{1,6})?\\s*%?|0\\.160{0,4})\\s*\\)|\\s+(?:16(?:\\.0{1,6})?\\s*%|0\\.160{0,4}))?(?:\\s*%)?';

function findLastAmount(text: string, labelPattern: string): string | null {
  const regex = new RegExp(
    `${labelPattern}[^\\d$\\n]{0,20}(?:MXN\\s*)?${AMOUNT_TOKEN}`,
    'gi',
  );
  let last: string | null = null;
  for (const match of text.matchAll(regex)) {
    const candidate = normalizeMxnAmount(match[1] ?? match[2]);
    if (candidate !== null) {
      last = candidate;
    }
  }
  return last;
}

function findFolio(text: string): string | null {
  const fiscalUuid = text.match(
    /\bfolio\s+fiscal\s*[:#]?\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i,
  );
  if (fiscalUuid?.[1]) {
    return fiscalUuid[1].toUpperCase();
  }

  const explicitFolio = text.match(
    /\bfolio(?:\s+de\s+factura)?\s*[:#]\s*([a-z0-9][a-z0-9-]{0,39})\b/i,
  );
  if (explicitFolio?.[1] && !/^(fiscal|factura)$/i.test(explicitFolio[1])) {
    return explicitFolio[1].toUpperCase();
  }

  const looseFolio = text.match(/\bfolio\s+([a-z]{0,6}-?\d[a-z0-9-]{0,30})\b/i);
  if (looseFolio?.[1]) {
    return looseFolio[1].toUpperCase();
  }

  return null;
}

function classifyExtraction(fields: {
  extractedSubtotal: string | null;
  extractedIva: string | null;
  extractedTotal: string | null;
  extractedFolio: string | null;
}): ExtractedInvoiceFields {
  if (
    fields.extractedSubtotal !== null &&
    fields.extractedIva !== null &&
    fields.extractedTotal !== null
  ) {
    return { extractionStatus: 'EXTRACTED', ...fields };
  }

  if (
    fields.extractedSubtotal !== null ||
    fields.extractedIva !== null ||
    fields.extractedTotal !== null ||
    fields.extractedFolio !== null
  ) {
    return { extractionStatus: 'PARTIAL', ...fields };
  }

  return { extractionStatus: 'UNREADABLE', ...fields };
}

export function parseInvoiceFieldsFromText(rawText: string): ExtractedInvoiceFields {
  const normalized = normalizeKerning(rawText);
  if (!normalized) {
    return {
      extractionStatus: 'UNREADABLE',
      extractedSubtotal: null,
      extractedIva: null,
      extractedTotal: null,
      extractedFolio: null,
    };
  }

  const extractedSubtotal = findLastAmount(normalized, '\\bsub\\s*-?\\s*total\\b');
  const extractedIva =
    findLastAmount(
      normalized,
      `\\b(?:i\\.?\\s*v\\.?\\s*a\\.?|impuesto\\s+al\\s+valor\\s+agregado)${IVA_RATE_SUFFIX}`,
    ) ??
    findLastAmount(normalized, '\\b(?:total\\s+)?impuestos?\\s+trasladados?\\b');
  const extractedTotal = findLastAmount(
    normalized,
    '(?<!sub[\\s-]*)\\btotal(?!\\s+impuestos?\\b)(?:\\s+con\\s+iva|\\s+a\\s+pagar|\\s+factura)?\\b',
  );
  const extractedFolio = findFolio(normalized);

  return classifyExtraction({
    extractedSubtotal,
    extractedIva,
    extractedTotal,
    extractedFolio,
  });
}

export async function extractInvoiceFromPdf(
  bytes: Uint8Array,
  extractor: PdfTextExtractorPort = new UnpdfTextExtractor(),
): Promise<ExtractedInvoiceFields> {
  let textFields: ExtractedInvoiceFields = {
    extractionStatus: 'UNREADABLE',
    extractedSubtotal: null,
    extractedIva: null,
    extractedTotal: null,
    extractedFolio: null,
  };

  try {
    const text = await extractor.extractText(bytes);
    textFields = parseInvoiceFieldsFromText(text);
  } catch {
    // Keep going so SAT QR extraction can still recover total/UUID if available.
  }

  let satQr: SatQrPayload | null = null;
  if (extractor.extractQrPayloads) {
    try {
      const payloads = await extractor.extractQrPayloads(bytes);
      for (const payload of payloads) {
        const parsed = parseSatQrPayload(payload);
        if (parsed) {
          satQr = parsed;
          break;
        }
      }
    } catch {
      // QR fallback is best-effort and must never fail invoice upload.
    }
  }

  return {
    ...classifyExtraction({
      extractedSubtotal: textFields.extractedSubtotal,
      extractedIva: textFields.extractedIva,
      extractedTotal: textFields.extractedTotal ?? satQr?.total ?? null,
      extractedFolio: textFields.extractedFolio ?? satQr?.uuid ?? null,
    }),
    satQr,
  };
}
