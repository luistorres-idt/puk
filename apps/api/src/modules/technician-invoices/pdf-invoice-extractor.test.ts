import PDFDocument from 'pdfkit';
import { describe, expect, it } from 'vitest';
import {
  extractInvoiceFromPdf,
  parseInvoiceFieldsFromText,
  parseSatQrPayload,
} from './pdf-invoice-extractor.js';

function createPdfBytes(lines: string[]): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument();
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    doc.on('error', reject);
    for (const line of lines) {
      doc.text(line);
    }
    doc.end();
  });
}

describe('pdf invoice extractor', () => {
  it('parses MXN subtotal, 16% IVA, total, and folio from digital invoice text', () => {
    const result = parseInvoiceFieldsFromText(`
      Factura Electrónica
      Folio: A-1024
      Subtotal: $1,250.00 MXN
      IVA 16%: $200.00
      Total a pagar: $1,450.00 MXN
    `);

    expect(result).toEqual({
      extractionStatus: 'EXTRACTED',
      extractedSubtotal: '1250.00',
      extractedIva: '200.00',
      extractedTotal: '1450.00',
      extractedFolio: 'A-1024',
    });
  });

  it('extracts fields from a real digital PDF generated with pdfkit', async () => {
    const pdf = await createPdfBytes([
      'COMPROBANTE DE SERVICIO',
      'Folio: FAC-900',
      'Subtotal: $1,000.00',
      'IVA (16%): $160.00',
      'Total: $1,160.00',
    ]);

    const result = await extractInvoiceFromPdf(pdf);
    expect(result).toEqual({
      extractionStatus: 'EXTRACTED',
      extractedSubtotal: '1000.00',
      extractedIva: '160.00',
      extractedTotal: '1160.00',
      extractedFolio: 'FAC-900',
      satQr: null,
    });
  });

  it('returns PARTIAL when only some invoice fields are detected', () => {
    const result = parseInvoiceFieldsFromText('Folio: B-22\nTotal: $580.00');
    expect(result).toEqual({
      extractionStatus: 'PARTIAL',
      extractedSubtotal: null,
      extractedIva: null,
      extractedTotal: '580.00',
      extractedFolio: 'B-22',
    });
  });

  it('returns UNREADABLE when text is empty or PDF extraction fails', async () => {
    const blankPdf = await createPdfBytes([]);
    expect(await extractInvoiceFromPdf(blankPdf)).toEqual({
      extractionStatus: 'UNREADABLE',
      extractedSubtotal: null,
      extractedIva: null,
      extractedTotal: null,
      extractedFolio: null,
      satQr: null,
    });

    const failing = await extractInvoiceFromPdf(new Uint8Array([1, 2, 3]), {
      extractText: async () => {
        throw new Error('corrupt pdf');
      },
    });
    expect(failing.extractionStatus).toBe('UNREADABLE');
  });

  it('extracts Aspel FACTURE style multi-city CFDI text with IVA (16) %', () => {
    const result = parseInvoiceFieldsFromText(`
      Folio fiscal: fdbb0e11-d413-48c9-a945-a09d5f3c4ace
      2 SERVICIO Instalación GPS, Ciudad A 700.00 1,400.00
      1 SERVICIO Viático, Ciudad A 700.00 700.00
      1 SERVICIO Desinstalación GPS, Ciudad B 600.00 600.00
      3 SERVICIO Instalación GPS, Ciudad B 700.00 2,100.00
      1 SERVICIO Viático, Ciudad B 200.00 200.00
      Subtotal 5,000.00
      Descuento
      IVA (16) % 800.00
      Total 5,800.00
    `);

    expect(result).toEqual({
      extractionStatus: 'EXTRACTED',
      extractedSubtotal: '5000.00',
      extractedIva: '800.00',
      extractedTotal: '5800.00',
      extractedFolio: 'FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
    });
  });

  it('supports common Mexican PAC tax labels and kerning variants', () => {
    expect(
      parseInvoiceFieldsFromText('Sub total 1,000.00\nI V A (16) % 160.00\nTotal 1,160.00'),
    ).toMatchObject({
      extractionStatus: 'EXTRACTED',
      extractedSubtotal: '1000.00',
      extractedIva: '160.00',
      extractedTotal: '1160.00',
    });

    expect(
      parseInvoiceFieldsFromText('Subtotal: $1,000.00\nIVA 16.00%: $160.00\nTotal: $1,160.00'),
    ).toMatchObject({ extractionStatus: 'EXTRACTED', extractedIva: '160.00' });

    expect(
      parseInvoiceFieldsFromText('Subtotal: $1,000.00\nIVA 0.160000 $160.00\nTotal: $1,160.00'),
    ).toMatchObject({ extractionStatus: 'EXTRACTED', extractedIva: '160.00' });

    expect(
      parseInvoiceFieldsFromText(
        'Subtotal: $1,000.00\nTotal impuestos trasladados: $160.00\nTotal: $1,160.00',
      ),
    ).toMatchObject({
      extractionStatus: 'EXTRACTED',
      extractedSubtotal: '1000.00',
      extractedIva: '160.00',
      extractedTotal: '1160.00',
    });
  });

  it('parses SAT CFDI verification QR URLs and ignores unrelated URLs', () => {
    expect(
      parseSatQrPayload(
        'https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?id=fdbb0e11-d413-48c9-a945-a09d5f3c4ace&re=aaa010101aaa&rr=bbb020202bbb&tt=0000005800.000000&fe=abc123',
      ),
    ).toEqual({
      uuid: 'FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
      total: '5800.00',
      issuerRfc: 'AAA010101AAA',
      recipientRfc: 'BBB020202BBB',
    });

    expect(
      parseSatQrPayload(
        'https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?&id=fdbb0e11-d413-48c9-a945-a09d5f3c4ace&re=aaa010101aaa&rr=bbb020202bbb&tt=5800.000000&fe=9KUbrg==',
      ),
    ).toEqual({
      uuid: 'FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
      total: '5800.00',
      issuerRfc: 'AAA010101AAA',
      recipientRfc: 'BBB020202BBB',
    });

    expect(parseSatQrPayload('https://example.com/?foo=bar')).toBeNull();
    expect(parseSatQrPayload('not a url')).toBeNull();
  });

  it('recovers total and UUID from SAT QR payload when PDF text is empty', async () => {
    const result = await extractInvoiceFromPdf(new Uint8Array([1, 2, 3]), {
      extractText: async () => '',
      extractQrPayloads: async () => [
        'https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?id=fdbb0e11-d413-48c9-a945-a09d5f3c4ace&re=aaa010101aaa&rr=bbb020202bbb&tt=0000005800.000000',
      ],
    });

    expect(result).toEqual({
      extractionStatus: 'PARTIAL',
      extractedSubtotal: null,
      extractedIva: null,
      extractedTotal: '5800.00',
      extractedFolio: 'FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
      satQr: {
        uuid: 'FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
        total: '5800.00',
        issuerRfc: 'AAA010101AAA',
        recipientRfc: 'BBB020202BBB',
      },
    });
  });
});
