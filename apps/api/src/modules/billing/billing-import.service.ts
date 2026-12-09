import { randomUUID } from 'node:crypto';
import type {
  BillingImportApplyResult,
  BillingImportPreview,
  BillingImportSampleChange,
  BillingImportSummary,
  ClientAccountStatus,
  InvoiceType,
} from '@puk/contracts';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import {
  normalizeClientMatchKey,
  parseBillingExcelWorkbook,
  type ParsedBillingWorkbook,
  type ParsedClientImportRow,
  type ParsedInvoiceImportRow,
} from './billing-import.parser.js';

const MAX_SAMPLE_CHANGES = 25;
const MAX_WARNINGS = 50;
const IMPORT_PAYMENT_REFERENCE = 'IMPORT-EXCEL';

interface ExistingClientRecord {
  id: string;
  erpClientId: string | null;
  name: string;
  legalName: string | null;
  rfc: string | null;
  platformClient: string | null;
  contactName: string | null;
  contactPhone: string | null;
  accountStatus: ClientAccountStatus;
  suspendedAt: Date | null;
  paymentPromiseDate: Date | null;
  emails: Array<{ email: string }>;
}

interface ExistingInvoiceRecord {
  id: string;
  folio: string;
  clientId: string;
  invoiceType: InvoiceType | null;
  paymentStatus: 'UNPAID' | 'PAID';
  totalAmount: Prisma.Decimal;
  paidAt: Date | null;
  notes: string | null;
  deletedAt: Date | null;
  payments: Array<{ amount: Prisma.Decimal; paidAt: Date }>;
}

interface PlannedClientCreate {
  id: string;
  clientSheetId: string;
  erpClientId: string | null;
  name: string;
  legalName: string;
  rfc: string | null;
  platformClient: string | null;
  contactName: string | null;
  contactPhone: string | null;
  accountStatus: ClientAccountStatus;
  suspendedAt: Date | null;
  paymentPromiseDate: Date | null;
  emails: Set<string>;
}

interface PlannedClientUpdate {
  id: string;
  label: string;
  data: Prisma.ClientUpdateInput;
  fieldsChanged: string[];
}

interface PlannedEmailCreate {
  clientId: string;
  email: string;
}

interface PlannedInvoiceCreate {
  id: string;
  folio: string;
  clientId: string;
  invoiceType: InvoiceType | null;
  paymentStatus: 'UNPAID' | 'PAID';
  totalAmountCents: number;
  issuedAt: Date;
  dueAt: Date;
  paidAt: Date | null;
  notes: string | null;
}

interface PlannedInvoiceUpdate {
  id: string;
  folio: string;
  data: Prisma.InvoiceUpdateInput;
}

interface PlannedPaymentCreate {
  invoiceId: string;
  folio: string;
  amountCents: number;
  paidAt: Date;
  notes: string | null;
}

interface ImportExecutionPlan {
  parsed: ParsedBillingWorkbook;
  summary: BillingImportSummary;
  sampleChanges: BillingImportSampleChange[];
  warnings: string[];
  clientsToCreate: PlannedClientCreate[];
  clientsToUpdate: PlannedClientUpdate[];
  emailsToAdd: PlannedEmailCreate[];
  invoicesToCreate: PlannedInvoiceCreate[];
  invoicesToUpdate: PlannedInvoiceUpdate[];
  paymentsToCreate: PlannedPaymentCreate[];
}

export class BillingImportService {
  public constructor(private readonly prisma: PrismaClient) {}

  public async previewExcel(
    buffer: Buffer,
    fileName: string | null = null,
  ): Promise<BillingImportPreview> {
    const plan = await this.buildPlan(buffer);
    return {
      kind: plan.parsed.kind,
      fileName,
      sheetsDetected: plan.parsed.sheetsDetected,
      summary: plan.summary,
      sampleChanges: plan.sampleChanges,
      warnings: plan.warnings.slice(0, MAX_WARNINGS),
    };
  }

  public async applyExcel(
    actorUserId: string,
    buffer: Buffer,
    fileName: string | null = null,
  ): Promise<BillingImportApplyResult> {
    const plan = await this.buildPlan(buffer);
    const appliedAt = new Date();

    await this.prisma.$transaction(
      async (tx) => {
        if (plan.clientsToCreate.length > 0) {
          await tx.client.createMany({
            data: plan.clientsToCreate.map((client) => ({
              id: client.id,
              clientSheetId: client.clientSheetId,
              erpClientId: client.erpClientId,
              name: client.name,
              legalName: client.legalName,
              rfc: client.rfc,
              platformClient: client.platformClient,
              contactName: client.contactName,
              contactPhone: client.contactPhone,
              accountStatus: client.accountStatus,
              suspendedAt: client.suspendedAt,
              paymentPromiseDate: client.paymentPromiseDate,
            })),
          });
        }

        for (const update of plan.clientsToUpdate) {
          await tx.client.update({
            where: { id: update.id },
            data: update.data,
          });
        }

        if (plan.emailsToAdd.length > 0) {
          await tx.clientEmail.createMany({
            data: plan.emailsToAdd,
            skipDuplicates: true,
          });
        }

        if (plan.invoicesToCreate.length > 0) {
          await tx.invoice.createMany({
            data: plan.invoicesToCreate.map((invoice) => ({
              id: invoice.id,
              folio: invoice.folio,
              clientId: invoice.clientId,
              invoiceType: invoice.invoiceType,
              paymentStatus: invoice.paymentStatus,
              totalAmount: formatCentsToDecimal(invoice.totalAmountCents),
              currency: 'MXN',
              issuedAt: invoice.issuedAt,
              dueAt: invoice.dueAt,
              paidAt: invoice.paidAt,
              notes: invoice.notes,
              createdById: actorUserId,
            })),
          });
        }

        for (const update of plan.invoicesToUpdate) {
          await tx.invoice.update({
            where: { id: update.id },
            data: update.data,
          });
        }

        if (plan.paymentsToCreate.length > 0) {
          await tx.invoicePayment.createMany({
            data: plan.paymentsToCreate.map((payment) => ({
              invoiceId: payment.invoiceId,
              amount: formatCentsToDecimal(payment.amountCents),
              paidAt: payment.paidAt,
              reference: IMPORT_PAYMENT_REFERENCE,
              notes: payment.notes,
              recordedById: actorUserId,
            })),
          });
        }

        await tx.auditLog.create({
          data: {
            action: 'BILLING_EXCEL_IMPORTED',
            actorUserId,
            entityType: 'BillingImport',
            after: {
              kind: plan.parsed.kind,
              fileName,
              sheetsDetected: plan.parsed.sheetsDetected,
              summary: plan.summary,
            } as Prisma.InputJsonObject,
          },
        });
      },
      { timeout: 60_000 },
    );

    return {
      kind: plan.parsed.kind,
      fileName,
      sheetsDetected: plan.parsed.sheetsDetected,
      summary: plan.summary,
      warnings: plan.warnings.slice(0, MAX_WARNINGS),
      appliedAt: appliedAt.toISOString(),
    };
  }

  private async buildPlan(buffer: Buffer): Promise<ImportExecutionPlan> {
    const parsed = await parseBillingExcelWorkbook(buffer);
    const warnings = [...parsed.warnings];
    const sampleChanges: BillingImportSampleChange[] = [];

    const existingClients = await this.prisma.client.findMany({
      select: {
        id: true,
        erpClientId: true,
        name: true,
        legalName: true,
        rfc: true,
        platformClient: true,
        contactName: true,
        contactPhone: true,
        accountStatus: true,
        suspendedAt: true,
        paymentPromiseDate: true,
        emails: { select: { email: true } },
      },
    });

    const clientByErpId = new Map<string, ExistingClientRecord>();
    const clientByNameKey = new Map<string, ExistingClientRecord>();
    const knownEmailsByClientId = new Map<string, Set<string>>();

    for (const client of existingClients) {
      if (client.erpClientId) {
        clientByErpId.set(client.erpClientId.trim(), client);
      }
      if (client.legalName) {
        clientByNameKey.set(normalizeClientMatchKey(client.legalName), client);
      }
      const nameKey = normalizeClientMatchKey(client.name);
      if (!clientByNameKey.has(nameKey)) {
        clientByNameKey.set(nameKey, client);
      }
      knownEmailsByClientId.set(
        client.id,
        new Set(client.emails.map((item) => item.email.trim().toLowerCase())),
      );
    }

    const clientsToCreate: PlannedClientCreate[] = [];
    const createdByErpId = new Map<string, PlannedClientCreate>();
    const createdByNameKey = new Map<string, PlannedClientCreate>();
    const updatesByClientId = new Map<string, PlannedClientUpdate>();
    const emailsToAdd: PlannedEmailCreate[] = [];
    let clientsUnchanged = 0;

    const pushSample = (change: BillingImportSampleChange) => {
      if (sampleChanges.length < MAX_SAMPLE_CHANGES) {
        sampleChanges.push(change);
      }
    };

    const mergeClientRow = (row: ParsedClientImportRow) => {
      const nameKey = normalizeClientMatchKey(row.legalName);
      const erpKey = row.erpClientId?.trim() || null;

      const existing =
        (erpKey ? clientByErpId.get(erpKey) : undefined) ?? clientByNameKey.get(nameKey);

      if (existing) {
        const update = updatesByClientId.get(existing.id) ?? {
          id: existing.id,
          label: existing.legalName ?? existing.name,
          data: {},
          fieldsChanged: [],
        };

        if (erpKey && !existing.erpClientId && !update.data.erpClientId && !clientByErpId.has(erpKey)) {
          update.data.erpClientId = erpKey;
          update.fieldsChanged.push('ID ERP');
          clientByErpId.set(erpKey, existing);
        }
        if (row.legalName && !existing.legalName && !update.data.legalName) {
          update.data.legalName = row.legalName;
          update.fieldsChanged.push('Razón social');
        }
        if (row.rfc && !existing.rfc && !update.data.rfc) {
          update.data.rfc = row.rfc;
          update.fieldsChanged.push('RFC');
        }
        if (row.platformClient && !existing.platformClient && !update.data.platformClient) {
          update.data.platformClient = row.platformClient;
          update.fieldsChanged.push('Plataforma');
        }
        if (row.contactName && !existing.contactName && !update.data.contactName) {
          update.data.contactName = row.contactName;
          update.fieldsChanged.push('Contacto');
        }
        if (row.contactPhone && !existing.contactPhone && !update.data.contactPhone) {
          update.data.contactPhone = row.contactPhone;
          update.fieldsChanged.push('Teléfono');
        }
        if (
          row.accountStatus === 'SUSPENDED' &&
          existing.accountStatus === 'ACTIVE' &&
          !update.data.accountStatus
        ) {
          update.data.accountStatus = 'SUSPENDED';
          update.data.suspendedAt = row.suspendedAt ?? new Date();
          update.fieldsChanged.push('Estatus (Suspendido)');
        } else if (
          row.accountStatus === 'PAYMENT_PROMISE' &&
          row.paymentPromiseDate &&
          existing.accountStatus === 'ACTIVE' &&
          !update.data.accountStatus
        ) {
          update.data.accountStatus = 'PAYMENT_PROMISE';
          update.data.paymentPromiseDate = row.paymentPromiseDate;
          update.fieldsChanged.push('Promesa de pago');
        }

        const emailSet = knownEmailsByClientId.get(existing.id) ?? new Set<string>();
        knownEmailsByClientId.set(existing.id, emailSet);
        let addedEmailsForClient = 0;
        for (const email of row.emails) {
          if (!emailSet.has(email)) {
            emailSet.add(email);
            emailsToAdd.push({ clientId: existing.id, email });
            addedEmailsForClient += 1;
          }
        }

        if (update.fieldsChanged.length > 0) {
          updatesByClientId.set(existing.id, update);
        } else if (addedEmailsForClient === 0) {
          clientsUnchanged += 1;
        }
        return existing.id;
      }

      const pendingCreate =
        (erpKey ? createdByErpId.get(erpKey) : undefined) ?? createdByNameKey.get(nameKey);

      if (pendingCreate) {
        if (erpKey && !pendingCreate.erpClientId && !createdByErpId.has(erpKey)) {
          pendingCreate.erpClientId = erpKey;
          createdByErpId.set(erpKey, pendingCreate);
        }
        if (row.rfc && !pendingCreate.rfc) pendingCreate.rfc = row.rfc;
        if (row.platformClient && !pendingCreate.platformClient) {
          pendingCreate.platformClient = row.platformClient;
        }
        if (row.contactName && !pendingCreate.contactName) {
          pendingCreate.contactName = row.contactName;
        }
        if (row.contactPhone && !pendingCreate.contactPhone) {
          pendingCreate.contactPhone = row.contactPhone;
        }
        for (const email of row.emails) {
          if (!pendingCreate.emails.has(email)) {
            pendingCreate.emails.add(email);
            emailsToAdd.push({ clientId: pendingCreate.id, email });
          }
        }
        return pendingCreate.id;
      }

      const newId = randomUUID();
      const status: ClientAccountStatus = row.accountStatus ?? 'ACTIVE';
      const created: PlannedClientCreate = {
        id: newId,
        clientSheetId: `DB:${newId}`,
        erpClientId: erpKey && !createdByErpId.has(erpKey) ? erpKey : null,
        name: row.legalName,
        legalName: row.legalName,
        rfc: row.rfc,
        platformClient: row.platformClient,
        contactName: row.contactName,
        contactPhone: row.contactPhone,
        accountStatus: status,
        suspendedAt: status === 'SUSPENDED' ? (row.suspendedAt ?? new Date()) : null,
        paymentPromiseDate: row.paymentPromiseDate,
        emails: new Set<string>(),
      };

      clientsToCreate.push(created);
      createdByNameKey.set(nameKey, created);
      if (created.erpClientId) {
        createdByErpId.set(created.erpClientId, created);
      }
      for (const email of row.emails) {
        created.emails.add(email);
        emailsToAdd.push({ clientId: newId, email });
      }
      pushSample({
        entity: 'CLIENT',
        action: 'CREATE',
        label: created.legalName,
        detail: created.erpClientId
          ? `Nuevo cliente (ID ERP ${created.erpClientId})`
          : 'Nuevo cliente desde Excel',
      });
      return newId;
    };

    for (const clientRow of parsed.clients) {
      mergeClientRow(clientRow);
    }

    const clientsToUpdate = Array.from(updatesByClientId.values());
    for (const update of clientsToUpdate) {
      pushSample({
        entity: 'CLIENT',
        action: 'UPDATE',
        label: update.label,
        detail: `Completa: ${update.fieldsChanged.join(', ')}`,
      });
    }

    const invoicesToCreate: PlannedInvoiceCreate[] = [];
    const invoicesToUpdate: PlannedInvoiceUpdate[] = [];
    const paymentsToCreate: PlannedPaymentCreate[] = [];
    let invoicesUnchanged = 0;

    if (parsed.invoices.length > 0) {
      const existingInvoices = await this.prisma.invoice.findMany({
        select: {
          id: true,
          folio: true,
          clientId: true,
          invoiceType: true,
          paymentStatus: true,
          totalAmount: true,
          paidAt: true,
          notes: true,
          deletedAt: true,
          payments: { select: { amount: true, paidAt: true } },
        },
      });

      const invoiceByFolio = new Map<string, ExistingInvoiceRecord>();
      for (const inv of existingInvoices) {
        invoiceByFolio.set(inv.folio.trim().toUpperCase(), inv);
      }

      for (const row of parsed.invoices) {
        const existing = invoiceByFolio.get(row.folio.trim().toUpperCase());
        if (existing?.deletedAt) {
          warnings.push(
            `ADEUDO fila ${row.rowNumber} (${row.folio}): omitida porque el folio fue eliminado previamente en la aplicación.`,
          );
          invoicesUnchanged += 1;
          continue;
        }

        const clientId = resolveOrCreateInvoiceClientId(
          row,
          clientByNameKey,
          createdByNameKey,
          mergeClientRow,
        );

        const targetPaidCents = computeTargetPaidCents(row);
        const effectivePaidAt = row.paidAt ?? row.issuedAt;

        if (!existing) {
          const newInvoiceId = randomUUID();
          const willBePaid = targetPaidCents >= row.totalAmountCents;
          invoicesToCreate.push({
            id: newInvoiceId,
            folio: row.folio,
            clientId,
            invoiceType: row.invoiceType,
            paymentStatus: willBePaid ? 'PAID' : 'UNPAID',
            totalAmountCents: row.totalAmountCents,
            issuedAt: row.issuedAt,
            dueAt: row.dueAt,
            paidAt: willBePaid ? effectivePaidAt : null,
            notes: row.extraNotes,
          });

          if (targetPaidCents > 0) {
            paymentsToCreate.push({
              invoiceId: newInvoiceId,
              folio: row.folio,
              amountCents: targetPaidCents,
              paidAt: effectivePaidAt,
              notes: buildImportPaymentNotes(row, targetPaidCents),
            });
          }

          pushSample({
            entity: 'INVOICE',
            action: 'CREATE',
            label: `${row.folio} · ${row.clientLegalName}`,
            detail: willBePaid
              ? `Factura nueva pagada ($${(row.totalAmountCents / 100).toFixed(2)})`
              : `Factura nueva pendiente ($${(row.totalAmountCents / 100).toFixed(2)})`,
          });
          continue;
        }

        const existingTotalCents = toCents(existing.totalAmount);
        const existingPaidCents = existing.payments.reduce(
          (sum, payment) => sum + toCents(payment.amount),
          0,
        );
        const boundedTargetPaidCents = Math.min(targetPaidCents, existingTotalCents);
        const deltaPaidCents = Math.max(0, boundedTargetPaidCents - existingPaidCents);

        const updateData: Prisma.InvoiceUpdateInput = {};
        let changed = false;

        if (!existing.invoiceType && row.invoiceType) {
          updateData.invoiceType = row.invoiceType;
          changed = true;
        }
        if (!existing.notes && row.extraNotes) {
          updateData.notes = row.extraNotes;
          changed = true;
        }

        if (deltaPaidCents > 0) {
          const nextPaidCents = existingPaidCents + deltaPaidCents;
          const nextStatus: 'PAID' | 'UNPAID' =
            nextPaidCents >= existingTotalCents ? 'PAID' : 'UNPAID';
          const nextPaidAt = nextStatus === 'PAID' ? effectivePaidAt : null;

          paymentsToCreate.push({
            invoiceId: existing.id,
            folio: existing.folio,
            amountCents: deltaPaidCents,
            paidAt: effectivePaidAt,
            notes: buildImportPaymentNotes(row, deltaPaidCents),
          });

          updateData.paymentStatus = nextStatus;
          updateData.paidAt = nextPaidAt;
          changed = true;

          pushSample({
            entity: 'PAYMENT',
            action: 'PAYMENT',
            label: `${existing.folio} · ${row.clientLegalName}`,
            detail: `Registra pago de $${(deltaPaidCents / 100).toFixed(2)} (${nextStatus === 'PAID' ? 'saldada' : 'parcial'})`,
          });
        }

        if (changed) {
          invoicesToUpdate.push({
            id: existing.id,
            folio: existing.folio,
            data: updateData,
          });
        } else {
          invoicesUnchanged += 1;
        }
      }
    }

    const totalPaymentAmountCents = paymentsToCreate.reduce(
      (sum, payment) => sum + payment.amountCents,
      0,
    );

    const summary: BillingImportSummary = {
      clientsToCreate: clientsToCreate.length,
      clientsToUpdate: clientsToUpdate.length,
      clientsUnchanged,
      emailsToAdd: emailsToAdd.length,
      ignoredPlaceholderEmails: parsed.ignoredPlaceholderEmails,
      invoicesToCreate: invoicesToCreate.length,
      invoicesToUpdate: invoicesToUpdate.length,
      invoicesUnchanged,
      paymentsToRecord: paymentsToCreate.length,
      totalPaymentAmountToRecord: Number((totalPaymentAmountCents / 100).toFixed(2)),
      warningsCount: warnings.length,
    };

    return {
      parsed,
      summary,
      sampleChanges,
      warnings,
      clientsToCreate,
      clientsToUpdate,
      emailsToAdd,
      invoicesToCreate,
      invoicesToUpdate,
      paymentsToCreate,
    };
  }
}

function resolveOrCreateInvoiceClientId(
  row: ParsedInvoiceImportRow,
  clientByNameKey: Map<string, ExistingClientRecord>,
  createdByNameKey: Map<string, PlannedClientCreate>,
  mergeClientRow: (clientRow: ParsedClientImportRow) => string,
): string {
  const key = normalizeClientMatchKey(row.clientLegalName);
  const existing = clientByNameKey.get(key);
  if (existing) return existing.id;
  const pending = createdByNameKey.get(key);
  if (pending) return pending.id;

  return mergeClientRow({
    rowNumber: row.rowNumber,
    erpClientId: null,
    legalName: row.clientLegalName,
    rfc: null,
    platformClient: null,
    contactName: null,
    contactPhone: null,
    accountStatus: 'ACTIVE',
    paymentPromiseDate: null,
    suspendedAt: null,
    emails: [],
  });
}

function computeTargetPaidCents(row: ParsedInvoiceImportRow): number {
  if (row.paymentStatus === 'PAID') {
    return row.totalAmountCents;
  }
  if (row.paidAmountCents !== null && row.paidAmountCents > 0) {
    return Math.min(row.paidAmountCents, row.totalAmountCents);
  }
  return 0;
}

function buildImportPaymentNotes(row: ParsedInvoiceImportRow, recordedCents: number): string {
  if (
    row.paymentStatus === 'PAID' &&
    row.paidAmountCents !== null &&
    row.paidAmountCents !== recordedCents
  ) {
    return `Importado desde Excel (Total pagado reportado en Excel: $${(row.paidAmountCents / 100).toFixed(2)})`;
  }
  return 'Pago registrado automáticamente desde importación Excel.';
}

function toCents(value: Prisma.Decimal | number | string): number {
  const numeric = typeof value === 'number' ? value : Number(value.toString());
  return Math.round(numeric * 100);
}

function formatCentsToDecimal(cents: number): string {
  return (cents / 100).toFixed(2);
}
