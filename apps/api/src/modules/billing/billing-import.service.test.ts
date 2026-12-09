import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { parseBillingExcelWorkbook } from './billing-import.parser.js';
import { BillingImportService } from './billing-import.service.js';

async function buildWorkbookBuffer(
  configure: (workbook: ExcelJS.Workbook) => void,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  configure(workbook);
  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

describe('billing Excel import parser & service', () => {
  it('parses ERP clients workbook and ignores internal placeholder emails', async () => {
    const buffer = await buildWorkbookBuffer((wb) => {
      const sheet = wb.addWorksheet('Clientes');
      sheet.addRow([
        'RFC',
        'Nombre, denominación o razón Social',
        'Telefono',
        'Correo Electronico',
        'ID (Base de datos)',
      ]);
      sheet.addRow([
        'CMA920907GJ0',
        'COMESTIBLES MALDONADO',
        '6621002030',
        'despinoza@comestiblesmaldonado.com',
        '1042',
      ]);
      sheet.addRow([
        'UME090714GU5',
        'UBIKNOS MEXICO',
        '',
        'facturacion@idttecnologias.mx',
        '1043',
      ]);
    });

    const parsed = await parseBillingExcelWorkbook(buffer);
    expect(parsed.kind).toBe('ERP_CLIENTS');
    expect(parsed.clients).toHaveLength(2);
    expect(parsed.clients[0]).toMatchObject({
      erpClientId: '1042',
      legalName: 'COMESTIBLES MALDONADO',
      rfc: 'CMA920907GJ0',
      contactPhone: '6621002030',
      emails: ['despinoza@comestiblesmaldonado.com'],
    });
    expect(parsed.clients[1]?.emails).toEqual([]);
    expect(parsed.ignoredPlaceholderEmails).toBe(1);
  });

  it('parses CONTACTO + ADEUDO workbook, fixes invoice type typos, and preserves unknown types in notes', async () => {
    const buffer = await buildWorkbookBuffer((wb) => {
      const contacto = wb.addWorksheet('CONTACTO');
      contacto.addRow([
        'ESTATUS DE CUENTA',
        'RAZÓN SOCIAL',
        'CLIENTE EN PLATAFORMA',
        'DEUDA TOTAL',
        'PAGAS/PENDIENTES',
        'TIPOS DE FACTURA',
        'FECHA PROMESA PAGO',
        'FECHA DE SUSPENCION',
        'NOMBRE',
        'NUMERO',
        'CORREO',
      ]);
      contacto.addRow([
        'SUSPENDIDO',
        'TECNOLOGIA EN SEGURIDAD TECAREGAMX',
        'AREGA',
        79900.8,
        '12 Pagadas / 2 No pagadas',
        '2 MENSUALIDAD / 0 Servicio Técnico',
        '',
        new Date('2026-08-01T00:00:00.000Z'),
        'Susana Martinez',
        '49 196 9269',
        'contabilidad@arega.com.mx',
      ]);

      const adeudo = wb.addWorksheet('ADEUDO');
      adeudo.addRow([
        'RAZON SOCIAL',
        'FECHA FACTURACION',
        'FECHA VENCIMIENTO FACTURA',
        'FOLIO',
        'TOTAL FACTURA',
        'TOTAL PAGADO',
        'FECHA PAGO',
        'ESTATUS DE PAGO',
        'TIPO DE FACTURA',
      ]);
      adeudo.addRow([
        'TECNOLOGIA EN SEGURIDAD TECAREGAMX',
        new Date('2026-08-01T00:00:00.000Z'),
        '',
        'F16657',
        '1,396.64',
        '',
        '',
        'NO PAGADA',
        'SERVICIP TECNICO',
      ]);
      adeudo.addRow([
        'CLIENTE HUERFANO SA',
        new Date('2026-08-05T00:00:00.000Z'),
        new Date('2026-08-30T00:00:00.000Z'),
        'F16658',
        500,
        500,
        new Date('2026-08-10T00:00:00.000Z'),
        'PAGADA',
        'ANUALIDAD',
      ]);
    });

    const parsed = await parseBillingExcelWorkbook(buffer);
    expect(parsed.kind).toBe('COLLECTIONS_WORKBOOK');
    expect(parsed.clients).toHaveLength(1);
    expect(parsed.clients[0]).toMatchObject({
      legalName: 'TECNOLOGIA EN SEGURIDAD TECAREGAMX',
      platformClient: 'AREGA',
      contactName: 'Susana Martinez',
      contactPhone: '49 196 9269',
      accountStatus: 'SUSPENDED',
    });
    expect(parsed.invoices).toHaveLength(2);
    expect(parsed.invoices[0]).toMatchObject({
      folio: 'F16657',
      totalAmountCents: 139664,
      invoiceType: 'TECHNICAL_SERVICE',
      paymentStatus: 'UNPAID',
    });
    expect(parsed.invoices[1]).toMatchObject({
      folio: 'F16658',
      invoiceType: null,
      extraNotes: 'Tipo en ERP: ANUALIDAD',
      paymentStatus: 'PAID',
    });
  });

  it('previews and applies non-destructive client fills and automatic invoice payment reconciliation', async () => {
    const buffer = await buildWorkbookBuffer((wb) => {
      const contacto = wb.addWorksheet('CONTACTO');
      contacto.addRow([
        'ESTATUS DE CUENTA',
        'RAZÓN SOCIAL',
        'CLIENTE EN PLATAFORMA',
        'NOMBRE',
        'NUMERO',
        'CORREO',
      ]);
      contacto.addRow([
        'ACTIVO',
        'ACME LOGISTICA',
        'ACME-PLATAFORMA',
        'María López',
        '6629998888',
        'cobranza@acme.com',
      ]);

      const adeudo = wb.addWorksheet('ADEUDO');
      adeudo.addRow([
        'RAZON SOCIAL',
        'FECHA FACTURACION',
        'FECHA VENCIMIENTO FACTURA',
        'FOLIO',
        'TOTAL FACTURA',
        'TOTAL PAGADO',
        'FECHA PAGO',
        'ESTATUS DE PAGO',
        'TIPO DE FACTURA',
      ]);
      adeudo.addRow([
        'ACME LOGISTICA',
        new Date('2026-09-01T00:00:00.000Z'),
        new Date('2026-09-26T00:00:00.000Z'),
        'F-100',
        1000,
        1000,
        new Date('2026-09-12T00:00:00.000Z'),
        'PAGADA',
        'MENSUALIDAD',
      ]);
      adeudo.addRow([
        'NUEVA EMPRESA SA',
        new Date('2026-09-02T00:00:00.000Z'),
        new Date('2026-09-27T00:00:00.000Z'),
        'F-101',
        2500,
        '',
        '',
        'NO PAGADA',
        'MENSUALIDAD',
      ]);
      adeudo.addRow([
        'ACME LOGISTICA',
        new Date('2026-09-03T00:00:00.000Z'),
        new Date('2026-09-28T00:00:00.000Z'),
        'F-DELETED',
        500,
        '',
        '',
        'NO PAGADA',
        'MENSUALIDAD',
      ]);
    });

    const txClientCreateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txClientUpdate = vi.fn().mockResolvedValue({});
    const txEmailCreateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txInvoiceCreateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txInvoiceUpdate = vi.fn().mockResolvedValue({});
    const txPaymentCreateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txAuditCreate = vi.fn().mockResolvedValue({});

    const prisma = {
      client: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: '00000000-0000-4000-8000-000000000001',
            erpClientId: '900',
            name: 'ACME LOGISTICA',
            legalName: 'ACME LOGISTICA',
            rfc: 'ACM010101AAA',
            platformClient: null,
            contactName: 'Nombre Editado Manualmente',
            contactPhone: '6621112222',
            accountStatus: 'ACTIVE',
            suspendedAt: null,
            paymentPromiseDate: null,
            emails: [{ email: 'pagos@acme.com' }],
          },
        ]),
      },
      invoice: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: '00000000-0000-4000-8000-000000000100',
            folio: 'F-100',
            clientId: '00000000-0000-4000-8000-000000000001',
            invoiceType: null,
            paymentStatus: 'UNPAID',
            totalAmount: '1000.00',
            paidAt: null,
            notes: null,
            deletedAt: null,
            payments: [{ amount: '400.00', paidAt: new Date('2026-09-05T00:00:00.000Z') }],
          },
          {
            id: '00000000-0000-4000-8000-000000000102',
            folio: 'F-DELETED',
            clientId: '00000000-0000-4000-8000-000000000001',
            invoiceType: 'MONTHLY',
            paymentStatus: 'UNPAID',
            totalAmount: '500.00',
            paidAt: null,
            notes: null,
            deletedAt: new Date('2026-09-10T00:00:00.000Z'),
            payments: [],
          },
        ]),
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          client: { createMany: txClientCreateMany, update: txClientUpdate },
          clientEmail: { createMany: txEmailCreateMany },
          invoice: { createMany: txInvoiceCreateMany, update: txInvoiceUpdate },
          invoicePayment: { createMany: txPaymentCreateMany },
          auditLog: { create: txAuditCreate },
        }),
      ),
    } as unknown as PrismaClient;

    const service = new BillingImportService(prisma);
    const preview = await service.previewExcel(buffer, 'Clientes Morosos.xlsx');

    expect(preview.kind).toBe('COLLECTIONS_WORKBOOK');
    expect(preview.summary).toMatchObject({
      clientsToCreate: 1,
      clientsToUpdate: 1,
      emailsToAdd: 1,
      invoicesToCreate: 1,
      invoicesToUpdate: 1,
      invoicesUnchanged: 1,
      paymentsToRecord: 1,
      totalPaymentAmountToRecord: 600,
      warningsCount: 1,
    });
    expect(preview.warnings[0]).toContain('F-DELETED');

    await service.applyExcel('00000000-0000-4000-8000-000000000099', buffer, 'Clientes Morosos.xlsx');

    // Non-destructive update: fills null platformClient, does NOT overwrite contactName or contactPhone
    expect(txClientUpdate).toHaveBeenCalledWith({
      where: { id: '00000000-0000-4000-8000-000000000001' },
      data: { platformClient: 'ACME-PLATAFORMA' },
    });
    // Records only the missing 600.00 delta payment to settle F-100
    expect(txPaymentCreateMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          invoiceId: '00000000-0000-4000-8000-000000000100',
          amount: '600.00',
          reference: 'IMPORT-EXCEL',
        }),
      ],
    });
    expect(txInvoiceUpdate).toHaveBeenCalledWith({
      where: { id: '00000000-0000-4000-8000-000000000100' },
      data: expect.objectContaining({
        invoiceType: 'MONTHLY',
        paymentStatus: 'PAID',
      }),
    });
  });
});
