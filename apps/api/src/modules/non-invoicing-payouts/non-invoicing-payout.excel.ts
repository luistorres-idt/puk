import ExcelJS from 'exceljs';
import {
  formatOrderServiceType,
  type NonInvoicingPayoutTriggerType,
  type OrderServiceType,
} from '@puk/contracts';
import { formatReportDate } from '../reports/index.js';

export interface PayoutExcelItem {
  readonly orderFolio: string;
  readonly orderCompletedAt: Date | null;
  readonly technicianId: string;
  readonly technicianName: string;
  readonly technicianInvoice: string | null;
  readonly clientName: string;
  readonly serviceType: OrderServiceType;
  readonly amount: number;
}

export interface GenerateNonInvoicingPayoutExcelInput {
  readonly batchCode: string;
  readonly triggerType: NonInvoicingPayoutTriggerType;
  readonly thresholdLimit: string | null;
  readonly cutoffWindowEnd: Date | null;
  readonly generatedAt: Date;
  readonly timeZone: string;
  readonly items: ReadonlyArray<PayoutExcelItem>;
}

export function formatPayoutTriggerLabel(triggerType: NonInvoicingPayoutTriggerType): string {
  switch (triggerType) {
    case 'THRESHOLD_LIMIT':
      return 'Cuenta por límite';
    case 'CUTOFF_SCHEDULE':
      return 'Cuenta de corte';
    case 'MANUAL':
      return 'Cuenta manual';
  }
}

export function formatTechnicianInvoiceClassification(invoice: string | null | undefined): string {
  const trimmed = invoice?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : 'Sin especificar';
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function applyHeaderStyle(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'center' };
  row.height = 24;
}

export async function generateNonInvoicingPayoutExcel(
  input: GenerateNonInvoicingPayoutExcelInput,
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'PUK Technical Platform';
  workbook.created = input.generatedAt;

  const sortedItems = [...input.items].sort((a, b) => {
    const byTech = a.technicianName.localeCompare(b.technicianName, 'es-MX');
    if (byTech !== 0) return byTech;
    const dateA = a.orderCompletedAt?.getTime() ?? 0;
    const dateB = b.orderCompletedAt?.getTime() ?? 0;
    if (dateA !== dateB) return dateA - dateB;
    return a.orderFolio.localeCompare(b.orderFolio, 'es-MX');
  });

  const grandTotal = roundMoney(sortedItems.reduce((sum, item) => sum + item.amount, 0));
  const triggerLabel = formatPayoutTriggerLabel(input.triggerType);
  const triggerDescription =
    input.triggerType === 'THRESHOLD_LIMIT' && input.thresholdLimit
      ? `${triggerLabel} ($${input.thresholdLimit} MXN)`
      : input.triggerType === 'CUTOFF_SCHEDULE' && input.cutoffWindowEnd
        ? `${triggerLabel} (${formatReportDate(input.cutoffWindowEnd, input.timeZone)})`
        : triggerLabel;

  // Sheet 1: Summary by technician
  const summarySheet = workbook.addWorksheet('Resumen por Técnico', {
    views: [{ state: 'frozen', ySplit: 7 }],
  });
  summarySheet.columns = [
    { key: 'technicianName', width: 34 },
    { key: 'classification', width: 20 },
    { key: 'ordersCount', width: 14 },
    { key: 'totalAmount', width: 22, style: { numFmt: '$#,##0.00' } },
  ];

  const titleRow = summarySheet.addRow(['Cuenta consolidada - Técnicos sin factura']);
  titleRow.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
  summarySheet.mergeCells('A1:D1');

  summarySheet.addRow(['Folio de lote', input.batchCode]);
  summarySheet.addRow(['Tipo de cuenta', triggerDescription]);
  summarySheet.addRow(['Fecha de generación', formatReportDate(input.generatedAt, input.timeZone)]);
  summarySheet.addRow(['Total de órdenes', sortedItems.length]);
  const totalMetaRow = summarySheet.addRow(['Total a pagar (MXN, sin IVA)', grandTotal]);
  totalMetaRow.getCell(2).numFmt = '$#,##0.00';
  totalMetaRow.font = { bold: true };

  const headerRow = summarySheet.addRow([
    'Técnico',
    'Clasificación',
    'Órdenes',
    'Total a pagar (MXN)',
  ]);
  applyHeaderStyle(headerRow);

  const byTechnician = new Map<
    string,
    { technicianName: string; classification: string; ordersCount: number; totalAmount: number }
  >();
  for (const item of sortedItems) {
    const existing = byTechnician.get(item.technicianId);
    if (existing) {
      existing.ordersCount += 1;
      existing.totalAmount = roundMoney(existing.totalAmount + item.amount);
    } else {
      byTechnician.set(item.technicianId, {
        technicianName: item.technicianName,
        classification: formatTechnicianInvoiceClassification(item.technicianInvoice),
        ordersCount: 1,
        totalAmount: roundMoney(item.amount),
      });
    }
  }

  for (const row of byTechnician.values()) {
    const added = summarySheet.addRow([
      row.technicianName,
      row.classification,
      row.ordersCount,
      row.totalAmount,
    ]);
    added.getCell(3).alignment = { horizontal: 'center' };
    added.getCell(4).numFmt = '$#,##0.00';
  }

  const summaryGrandTotal = summarySheet.addRow([
    'TOTAL GENERAL',
    '',
    sortedItems.length,
    grandTotal,
  ]);
  summaryGrandTotal.font = { bold: true };
  summaryGrandTotal.getCell(3).alignment = { horizontal: 'center' };
  summaryGrandTotal.getCell(4).numFmt = '$#,##0.00';

  // Sheet 2: Detailed orders
  const detailSheet = workbook.addWorksheet('Detalle de Órdenes', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  detailSheet.columns = [
    { header: 'Folio', key: 'folio', width: 16 },
    { header: 'Fecha', key: 'date', width: 14 },
    { header: 'Técnico', key: 'technicianName', width: 30 },
    { header: 'Clasificación', key: 'classification', width: 18 },
    { header: 'Cliente', key: 'clientName', width: 30 },
    { header: 'Servicio', key: 'service', width: 22 },
    {
      header: 'Monto sin IVA (MXN)',
      key: 'amount',
      width: 22,
      style: { numFmt: '$#,##0.00' },
    },
  ];
  applyHeaderStyle(detailSheet.getRow(1));

  for (const item of sortedItems) {
    detailSheet.addRow({
      folio: item.orderFolio,
      date: item.orderCompletedAt
        ? formatReportDate(item.orderCompletedAt, input.timeZone)
        : '—',
      technicianName: item.technicianName,
      classification: formatTechnicianInvoiceClassification(item.technicianInvoice),
      clientName: item.clientName,
      service: formatOrderServiceType(item.serviceType),
      amount: roundMoney(item.amount),
    });
  }

  const detailTotalRow = detailSheet.addRow({
    folio: 'TOTAL',
    date: '',
    technicianName: `${sortedItems.length} orden(es)`,
    classification: '',
    clientName: '',
    service: '',
    amount: grandTotal,
  });
  detailTotalRow.font = { bold: true };
  detailTotalRow.getCell(7).numFmt = '$#,##0.00';

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
