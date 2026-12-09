<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  CLIENT_ACCOUNT_STATUS_LABELS,
  DEFAULT_INVOICE_DUE_DAYS,
  INVOICE_PAYMENT_STATUS_LABELS,
  INVOICE_TYPE_LABELS,
  type BillingClientAccount,
  type ClientAccountStatus,
  type Invoice,
  type InvoicePaymentStatus,
  type InvoiceType,
} from '@puk/contracts';
import {
  NAlert,
  NButton,
  NCard,
  NCheckbox,
  NDatePicker,
  NDrawer,
  NDrawerContent,
  NEmpty,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NModal,
  NPagination,
  NPopconfirm,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NSpin,
  NTabPane,
  NTable,
  NTabs,
  NTag,
  useMessage,
} from 'naive-ui';
import AppLayout from '@/shared/layouts/AppLayout.vue';
import BillingImportModal from '../components/BillingImportModal.vue';
import { useBilling } from '../useBilling.js';
import * as billingApi from '../api.js';
import type { InvoiceFilterParams } from '../api.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const message = useMessage();
const {
  invoices,
  invoicesPagination,
  clients,
  summary,
  selectedMonth,
  selectedInvoice,
  loadingInvoices,
  loadingClients,
  loadingSummary,
  loadingDetail,
  saving,
  importing,
  importPreview,
  importError,
  error,
  formError,
  loadAll,
  loadInvoices,
  openInvoiceDetail,
  createInvoice,
  updateInvoice,
  deleteInvoice,
  recordPayment,
  deletePayment,
  updateClientAccount,
  addClientEmail,
  removeClientEmail,
  clearImportPreview,
  previewExcelImport,
  applyExcelImport,
} = useBilling();

type CollectionFocus = 'with_debt' | 'overdue' | 'suspended' | 'promise' | 'all';
type CollectionSort = 'debt_desc' | 'overdue_desc' | 'promise_asc' | 'name_asc';

const activeTab = ref<'collections' | 'invoices'>('collections');
const collectionFocus = ref<CollectionFocus>('with_debt');
const collectionSort = ref<CollectionSort>('debt_desc');
const expandedClientIds = ref<Set<string>>(new Set());
const clientUnpaidInvoices = ref<Record<string, Invoice[]>>({});
const loadingExpandedClientId = ref<string | null>(null);
const showImportModal = ref(false);

const invoiceFilters = reactive<{
  search: string;
  clientId: string | null;
  paymentStatus: InvoicePaymentStatus | null;
  invoiceType: InvoiceType | null;
  overdueOnly: boolean;
}>({
  search: '',
  clientId: null,
  paymentStatus: null,
  invoiceType: null,
  overdueOnly: false,
});

const clientSearch = ref('');
const clientStatusFilter = ref<ClientAccountStatus | null>(null);
const clientPage = ref(1);
const clientPageSize = 25;
const invoicePage = ref(1);
const invoicePageSize = ref(25);
const filterListsByMonth = ref(true);

const showInvoiceModal = ref(false);
const editingInvoiceId = ref<string | null>(null);
const dueDateTouched = ref(false);
const invoiceForm = reactive<{
  folio: string;
  clientId: string | null;
  invoiceType: InvoiceType | null;
  totalAmount: number | null;
  issuedAt: number | null;
  dueAt: number | null;
  notes: string;
}>({
  folio: '',
  clientId: null,
  invoiceType: null,
  totalAmount: null,
  issuedAt: null,
  dueAt: null,
  notes: '',
});

const showPaymentsDrawer = ref(false);
const paymentForm = reactive<{
  amount: number | null;
  paidAt: number | null;
  reference: string;
  notes: string;
}>({
  amount: null,
  paidAt: null,
  reference: '',
  notes: '',
});

const showClientModal = ref(false);
const editingClientId = ref<string | null>(null);
const newContactEmail = ref('');
const clientForm = reactive<{
  accountStatus: ClientAccountStatus;
  legalName: string;
  rfc: string;
  platformClient: string;
  contactName: string;
  contactPhone: string;
  paymentPromiseDate: number | null;
}>({
  accountStatus: 'ACTIVE',
  legalName: '',
  rfc: '',
  platformClient: '',
  contactName: '',
  contactPhone: '',
  paymentPromiseDate: null,
});

const editingClient = computed(
  () => clients.value.find((item) => item.id === editingClientId.value) ?? null,
);

const clientSelectOptions = computed(() =>
  clients.value.map((client) => ({
    label: client.legalName ? `${client.name} · ${client.legalName}` : client.name,
    value: client.id,
  })),
);

const invoiceTypeOptions = (Object.keys(INVOICE_TYPE_LABELS) as InvoiceType[]).map((key) => ({
  label: INVOICE_TYPE_LABELS[key],
  value: key,
}));

const paymentStatusOptions = (
  Object.keys(INVOICE_PAYMENT_STATUS_LABELS) as InvoicePaymentStatus[]
).map((key) => ({
  label: INVOICE_PAYMENT_STATUS_LABELS[key],
  value: key,
}));

const accountStatusOptions = (
  Object.keys(CLIENT_ACCOUNT_STATUS_LABELS) as ClientAccountStatus[]
).map((key) => ({
  label: CLIENT_ACCOUNT_STATUS_LABELS[key],
  value: key,
}));

const collectionSortOptions: Array<{ label: string; value: CollectionSort }> = [
  { label: 'Ordenar: Mayor deuda', value: 'debt_desc' },
  { label: 'Ordenar: Mayor atraso', value: 'overdue_desc' },
  { label: 'Ordenar: Promesa más próxima', value: 'promise_asc' },
  { label: 'Ordenar: Nombre (A–Z)', value: 'name_asc' },
];

const listScope = computed<'month' | 'all'>({
  get: () => (filterListsByMonth.value ? 'month' : 'all'),
  set: (value) => {
    const next = value === 'month';
    if (filterListsByMonth.value !== next) {
      void setFilterListsByMonth(next);
    }
  },
});

const monthlySummary = computed(
  () =>
    summary.value?.monthly ?? {
      debt: 0,
      activeInvoicesCount: 0,
      overdueInvoicesCount: 0,
      collected: 0,
    },
);

const accumulatedSummary = computed(
  () =>
    summary.value?.accumulated ?? {
      debt: clients.value.reduce((sum, item) => sum + item.totalDebt, 0),
      activeInvoicesCount: clients.value.reduce((sum, item) => sum + item.activeInvoicesCount, 0),
      overdueInvoicesCount: clients.value.reduce((sum, item) => sum + item.overdueInvoicesCount, 0),
      collected: clients.value.reduce((sum, item) => sum + item.totalPaid, 0),
    },
);

const currentCalendarMonth = computed(() => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
});

const selectedMonthLabel = computed(() => {
  const [yearStr, monthStr] = selectedMonth.value.split('-');
  const year = Number.parseInt(yearStr ?? '2026', 10);
  const monthIndex = Number.parseInt(monthStr ?? '1', 10) - 1;
  const label = new Intl.DateTimeFormat('es-MX', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, monthIndex, 1)));
  return label.charAt(0).toUpperCase() + label.slice(1);
});

async function shiftSummaryMonth(delta: number): Promise<void> {
  const [yearStr, monthStr] = selectedMonth.value.split('-');
  const year = Number.parseInt(yearStr ?? '2026', 10);
  const monthIndex = Number.parseInt(monthStr ?? '1', 10) - 1;
  const target = new Date(Date.UTC(year, monthIndex + delta, 1));
  const nextMonth = `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}`;
  selectedMonth.value = nextMonth;
  invoicePage.value = 1;
  clientPage.value = 1;
  await loadAll(currentFilterParams());
  await refreshExpandedClients();
}

async function resetSummaryToCurrentMonth(): Promise<void> {
  selectedMonth.value = currentCalendarMonth.value;
  invoicePage.value = 1;
  clientPage.value = 1;
  await loadAll(currentFilterParams());
  await refreshExpandedClients();
}

async function setFilterListsByMonth(enabled: boolean): Promise<void> {
  filterListsByMonth.value = enabled;
  invoicePage.value = 1;
  clientPage.value = 1;
  await loadAll(currentFilterParams());
  await refreshExpandedClients();
}

const collectionFocusCounts = computed(() => ({
  with_debt: clients.value.filter((c) => c.totalDebt > 0).length,
  overdue: clients.value.filter((c) => c.overdueInvoicesCount > 0).length,
  suspended: clients.value.filter((c) => c.accountStatus === 'SUSPENDED').length,
  promise: clients.value.filter((c) => c.accountStatus === 'PAYMENT_PROMISE').length,
  all: clients.value.length,
}));

const filteredClients = computed(() => {
  const query = clientSearch.value.trim().toLowerCase();
  return clients.value
    .filter((client) => {
      if (collectionFocus.value === 'with_debt' && client.totalDebt <= 0) return false;
      if (collectionFocus.value === 'overdue' && client.overdueInvoicesCount <= 0) return false;
      if (collectionFocus.value === 'suspended' && client.accountStatus !== 'SUSPENDED') {
        return false;
      }
      if (collectionFocus.value === 'promise' && client.accountStatus !== 'PAYMENT_PROMISE') {
        return false;
      }
      if (clientStatusFilter.value && client.accountStatus !== clientStatusFilter.value) {
        return false;
      }
      if (!query) return true;
      return (
        client.name.toLowerCase().includes(query) ||
        (client.legalName?.toLowerCase().includes(query) ?? false) ||
        (client.rfc?.toLowerCase().includes(query) ?? false) ||
        (client.platformClient?.toLowerCase().includes(query) ?? false) ||
        (client.contactName?.toLowerCase().includes(query) ?? false) ||
        (client.contactPhone?.toLowerCase().includes(query) ?? false) ||
        client.emails.some((item) => item.email.toLowerCase().includes(query))
      );
    })
    .sort((a, b) => {
      if (collectionSort.value === 'overdue_desc') {
        return (
          (b.oldestOverdueDays ?? -1) - (a.oldestOverdueDays ?? -1) ||
          b.totalDebt - a.totalDebt ||
          a.name.localeCompare(b.name)
        );
      }
      if (collectionSort.value === 'promise_asc') {
        const aTime = a.paymentPromiseDate ? Date.parse(a.paymentPromiseDate) : Number.MAX_SAFE_INTEGER;
        const bTime = b.paymentPromiseDate ? Date.parse(b.paymentPromiseDate) : Number.MAX_SAFE_INTEGER;
        return aTime - bTime || b.totalDebt - a.totalDebt || a.name.localeCompare(b.name);
      }
      if (collectionSort.value === 'name_asc') {
        return a.name.localeCompare(b.name);
      }
      return b.totalDebt - a.totalDebt || a.name.localeCompare(b.name);
    });
});

const paginatedClients = computed(() => {
  const start = (clientPage.value - 1) * clientPageSize;
  return filteredClients.value.slice(start, start + clientPageSize);
});

watch([collectionFocus, collectionSort, clientSearch, clientStatusFilter], () => {
  clientPage.value = 1;
});

watch(
  () => invoicesPagination.value.page,
  (nextPage) => {
    if (invoicePage.value !== nextPage) invoicePage.value = nextPage;
  },
);

watch(
  () => filteredClients.value.length,
  (total) => {
    const maxPage = Math.max(1, Math.ceil(total / clientPageSize));
    if (clientPage.value > maxPage) clientPage.value = maxPage;
  },
);

async function toggleClientExpanded(clientId: string): Promise<void> {
  const next = new Set(expandedClientIds.value);
  if (next.has(clientId)) {
    next.delete(clientId);
    expandedClientIds.value = next;
    return;
  }
  next.add(clientId);
  expandedClientIds.value = next;
  await refreshClientUnpaidInvoices(clientId);
}

async function refreshClientUnpaidInvoices(clientId: string): Promise<void> {
  loadingExpandedClientId.value = clientId;
  try {
    const result = await billingApi.listInvoices({
      clientId,
      paymentStatus: 'UNPAID',
      ...(filterListsByMonth.value ? { month: selectedMonth.value } : {}),
      page: 1,
      pageSize: 100,
    });
    clientUnpaidInvoices.value = {
      ...clientUnpaidInvoices.value,
      [clientId]: result.items,
    };
  } finally {
    if (loadingExpandedClientId.value === clientId) {
      loadingExpandedClientId.value = null;
    }
  }
}

async function refreshExpandedClients(): Promise<void> {
  const ids = Array.from(expandedClientIds.value);
  await Promise.all(ids.map((id) => refreshClientUnpaidInvoices(id)));
}

async function handleImportPreview(file: File): Promise<void> {
  await previewExcelImport(file);
}

async function handleImportApply(file: File): Promise<void> {
  const result = await applyExcelImport(file, currentFilterParams());
  if (result) {
    showImportModal.value = false;
    await refreshExpandedClients();
    message.success(
      `Importación completada: ${result.summary.clientsToCreate} clientes nuevos, ${result.summary.invoicesToCreate} facturas nuevas y ${result.summary.paymentsToRecord} pagos registrados.`,
    );
  }
}

watch(
  () => invoiceForm.issuedAt,
  (nextIssuedAt) => {
    if (!showInvoiceModal.value || editingInvoiceId.value !== null || dueDateTouched.value) return;
    if (nextIssuedAt !== null) {
      invoiceForm.dueAt = nextIssuedAt + DEFAULT_INVOICE_DUE_DAYS * MS_PER_DAY;
    }
  },
);

function currentFilterParams(): InvoiceFilterParams {
  return {
    ...(invoiceFilters.search.trim() ? { search: invoiceFilters.search.trim() } : {}),
    ...(invoiceFilters.clientId ? { clientId: invoiceFilters.clientId } : {}),
    ...(invoiceFilters.paymentStatus ? { paymentStatus: invoiceFilters.paymentStatus } : {}),
    ...(invoiceFilters.invoiceType ? { invoiceType: invoiceFilters.invoiceType } : {}),
    ...(invoiceFilters.overdueOnly ? { overdueOnly: true } : {}),
    ...(filterListsByMonth.value ? { month: selectedMonth.value } : {}),
    page: invoicePage.value,
    pageSize: invoicePageSize.value,
  };
}

async function applyInvoiceFilters(): Promise<void> {
  invoicePage.value = 1;
  await loadInvoices(currentFilterParams());
}

async function clearInvoiceFilters(): Promise<void> {
  invoiceFilters.search = '';
  invoiceFilters.clientId = null;
  invoiceFilters.paymentStatus = null;
  invoiceFilters.invoiceType = null;
  invoiceFilters.overdueOnly = false;
  invoicePage.value = 1;
  await loadInvoices(currentFilterParams());
}

async function handleInvoicePageChange(page: number): Promise<void> {
  invoicePage.value = page;
  await loadInvoices(currentFilterParams());
}

async function handleInvoicePageSizeChange(pageSize: number): Promise<void> {
  invoicePageSize.value = pageSize;
  invoicePage.value = 1;
  await loadInvoices(currentFilterParams());
}

function openCreateInvoice(preselectedClientId: string | null = null): void {
  const today = startOfTodayTimestamp();
  editingInvoiceId.value = null;
  dueDateTouched.value = false;
  invoiceForm.folio = '';
  invoiceForm.clientId = preselectedClientId;
  invoiceForm.invoiceType = null;
  invoiceForm.totalAmount = null;
  invoiceForm.issuedAt = today;
  invoiceForm.dueAt = today + DEFAULT_INVOICE_DUE_DAYS * MS_PER_DAY;
  invoiceForm.notes = '';
  formError.value = null;
  showInvoiceModal.value = true;
}

function openEditInvoice(invoice: Invoice): void {
  editingInvoiceId.value = invoice.id;
  dueDateTouched.value = true;
  invoiceForm.folio = invoice.folio;
  invoiceForm.clientId = invoice.clientId;
  invoiceForm.invoiceType = invoice.invoiceType;
  invoiceForm.totalAmount = invoice.totalAmount;
  invoiceForm.issuedAt = Date.parse(invoice.issuedAt);
  invoiceForm.dueAt = Date.parse(invoice.dueAt);
  invoiceForm.notes = invoice.notes ?? '';
  formError.value = null;
  showInvoiceModal.value = true;
}

function handleDueDateManualChange(value: number | null): void {
  dueDateTouched.value = true;
  invoiceForm.dueAt = value;
}

async function submitInvoice(): Promise<void> {
  if (!invoiceForm.folio.trim() || !invoiceForm.clientId || !invoiceForm.totalAmount) {
    formError.value = 'Completa folio, cliente y total de factura.';
    return;
  }
  if (invoiceForm.issuedAt === null || invoiceForm.dueAt === null) {
    formError.value = 'Selecciona las fechas de facturación y vencimiento.';
    return;
  }
  if (invoiceForm.dueAt < invoiceForm.issuedAt) {
    formError.value = 'La fecha de vencimiento no puede ser anterior a la fecha de facturación.';
    return;
  }

  const payload = {
    folio: invoiceForm.folio.trim(),
    clientId: invoiceForm.clientId,
    invoiceType: invoiceForm.invoiceType,
    totalAmount: Number(invoiceForm.totalAmount.toFixed(2)),
    issuedAt: new Date(invoiceForm.issuedAt).toISOString(),
    dueAt: new Date(invoiceForm.dueAt).toISOString(),
    notes: invoiceForm.notes.trim() || null,
  };

  const result = editingInvoiceId.value
    ? await updateInvoice(editingInvoiceId.value, payload, currentFilterParams())
    : await createInvoice(payload, currentFilterParams());

  if (result) {
    showInvoiceModal.value = false;
    await refreshExpandedClients();
    message.success(editingInvoiceId.value ? 'Factura actualizada.' : 'Factura registrada.');
  }
}

async function handleDeleteInvoice(id: string): Promise<void> {
  if (await deleteInvoice(id, currentFilterParams())) {
    await refreshExpandedClients();
    message.success('Factura eliminada.');
  }
}

async function openPayments(invoice: Invoice): Promise<void> {
  showPaymentsDrawer.value = true;
  const loaded = await openInvoiceDetail(invoice.id);
  if (loaded && selectedInvoice.value) {
    resetPaymentForm(selectedInvoice.value.balanceDue);
  }
}

function resetPaymentForm(suggestedAmount: number): void {
  paymentForm.amount = suggestedAmount > 0 ? suggestedAmount : null;
  paymentForm.paidAt = startOfTodayTimestamp();
  paymentForm.reference = '';
  paymentForm.notes = '';
}

async function submitPayment(): Promise<void> {
  if (!selectedInvoice.value) return;
  if (!paymentForm.amount || paymentForm.amount <= 0 || paymentForm.paidAt === null) {
    formError.value = 'Ingresa un monto válido y la fecha de pago.';
    return;
  }

  const updated = await recordPayment(
    selectedInvoice.value.id,
    {
      amount: Number(paymentForm.amount.toFixed(2)),
      paidAt: new Date(paymentForm.paidAt).toISOString(),
      reference: paymentForm.reference.trim() || null,
      notes: paymentForm.notes.trim() || null,
    },
    currentFilterParams(),
  );

  if (updated) {
    resetPaymentForm(updated.balanceDue);
    await refreshExpandedClients();
    message.success(
      updated.paymentStatus === 'PAID'
        ? 'Pago registrado. La factura pasó automáticamente a Pagada.'
        : 'Abono registrado correctamente.',
    );
  }
}

async function handleSettleInvoice(invoice: Invoice): Promise<void> {
  if (invoice.balanceDue <= 0) return;
  const updated = await recordPayment(
    invoice.id,
    {
      amount: Number(invoice.balanceDue.toFixed(2)),
      paidAt: new Date(startOfTodayTimestamp()).toISOString(),
      reference: null,
      notes: 'Liquidación rápida',
    },
    currentFilterParams(),
  );
  if (updated) {
    await refreshExpandedClients();
    message.success(`Factura ${invoice.folio} saldada.`);
  }
}

async function handleDeletePayment(paymentId: string): Promise<void> {
  if (!selectedInvoice.value) return;
  const updated = await deletePayment(selectedInvoice.value.id, paymentId, currentFilterParams());
  if (updated) {
    resetPaymentForm(updated.balanceDue);
    await refreshExpandedClients();
    message.success('Pago eliminado y saldo recalculado.');
  }
}

function openEditClient(client: BillingClientAccount): void {
  editingClientId.value = client.id;
  clientForm.accountStatus = client.accountStatus;
  clientForm.legalName = client.legalName ?? '';
  clientForm.rfc = client.rfc ?? '';
  clientForm.platformClient = client.platformClient ?? '';
  clientForm.contactName = client.contactName ?? '';
  clientForm.contactPhone = client.contactPhone ?? '';
  clientForm.paymentPromiseDate = client.paymentPromiseDate
    ? Date.parse(client.paymentPromiseDate)
    : null;
  newContactEmail.value = '';
  formError.value = null;
  showClientModal.value = true;
}

async function submitClientAccount(): Promise<void> {
  if (!editingClientId.value) return;
  if (clientForm.accountStatus === 'PAYMENT_PROMISE' && clientForm.paymentPromiseDate === null) {
    formError.value =
      'La fecha de promesa de pago es obligatoria cuando el estatus es Promesa de pago.';
    return;
  }

  const updated = await updateClientAccount(editingClientId.value, {
    accountStatus: clientForm.accountStatus,
    legalName: clientForm.legalName.trim() || null,
    rfc: clientForm.rfc.trim() || null,
    platformClient: clientForm.platformClient.trim() || null,
    contactName: clientForm.contactName.trim() || null,
    contactPhone: clientForm.contactPhone.trim() || null,
    paymentPromiseDate:
      clientForm.paymentPromiseDate !== null
        ? new Date(clientForm.paymentPromiseDate).toISOString()
        : null,
  });

  if (updated) {
    showClientModal.value = false;
    message.success('Cuenta del cliente actualizada.');
  }
}

async function handleAddClientEmail(): Promise<void> {
  if (!editingClientId.value || !newContactEmail.value.trim()) return;
  if (await addClientEmail(editingClientId.value, newContactEmail.value.trim())) {
    newContactEmail.value = '';
    message.success('Correo agregado.');
  }
}

async function handleRemoveClientEmail(emailId: string): Promise<void> {
  if (!editingClientId.value) return;
  if (await removeClientEmail(editingClientId.value, emailId)) {
    message.success('Correo eliminado.');
  }
}

function formatMoney(amount: number): string {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
  }).format(amount);
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function accountStatusTagType(
  status: ClientAccountStatus,
): 'success' | 'error' | 'warning' | 'info' {
  switch (status) {
    case 'ACTIVE':
      return 'success';
    case 'SUSPENDED':
      return 'error';
    case 'PAYMENT_PROMISE':
      return 'warning';
    case 'PAYMENT_IN_PROGRESS':
      return 'info';
  }
}

function startOfTodayTimestamp(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

onMounted(() => {
  void loadAll(currentFilterParams());
});
</script>

<template>
  <app-layout wide>
    <section data-tour-page="billing" class="space-y-5">
      <header class="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 class="text-2xl font-bold text-slate-900">Facturación y Cobranza</h1>
          <p class="mt-1 text-sm text-slate-600">
            Administra facturas, abonos y estatus de cuenta de los clientes registrados.
          </p>
        </div>
        <div data-tour="billing-actions" class="flex flex-wrap gap-2">
          <n-button
            secondary
            size="small"
            :loading="loadingInvoices || loadingClients"
            @click="loadAll(currentFilterParams())"
          >
            Actualizar
          </n-button>
          <n-button secondary type="info" size="small" @click="showImportModal = true">
            Importar Excel
          </n-button>
          <n-button type="primary" size="small" @click="openCreateInvoice()">
            Nueva factura
          </n-button>
        </div>
      </header>

      <n-alert v-if="error" type="error" role="alert">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>{{ error }}</span>
          <n-button size="small" @click="loadAll(currentFilterParams())">Reintentar</n-button>
        </div>
      </n-alert>

      <div data-tour="billing-summary" class="space-y-3">
        <div class="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 class="text-sm font-semibold text-slate-900">
              Resumen de {{ selectedMonthLabel }}
            </h2>
            <p class="text-xs text-slate-500">
              Facturas con vencimiento en el mes y cobros registrados durante el mes.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2.5">
            <n-radio-group
              v-model:value="listScope"
              size="small"
              :disabled="loadingSummary || loadingInvoices || loadingClients"
            >
              <n-radio-button value="month">Este mes</n-radio-button>
              <n-radio-button value="all">Histórico</n-radio-button>
            </n-radio-group>

            <div
              class="inline-flex items-center rounded-lg border border-slate-200 bg-white px-1 py-0.5 shadow-xs"
            >
              <n-button
                size="tiny"
                quaternary
                :disabled="loadingSummary || loadingInvoices || loadingClients"
                aria-label="Mes anterior"
                @click="shiftSummaryMonth(-1)"
              >
                ‹
              </n-button>
              <span class="min-w-[126px] px-2 text-center text-xs font-medium text-slate-700">
                {{ selectedMonthLabel }}
              </span>
              <n-button
                size="tiny"
                quaternary
                :disabled="loadingSummary || loadingInvoices || loadingClients"
                aria-label="Mes siguiente"
                @click="shiftSummaryMonth(1)"
              >
                ›
              </n-button>
            </div>

            <n-button
              v-if="selectedMonth !== currentCalendarMonth"
              size="tiny"
              quaternary
              type="primary"
              :disabled="loadingSummary || loadingInvoices || loadingClients"
              @click="resetSummaryToCurrentMonth"
            >
              Hoy
            </n-button>
          </div>
        </div>

        <n-spin :show="loadingSummary">
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <n-card size="small" class="shadow-sm">
              <p class="text-xs font-medium text-slate-500">Por cobrar del mes</p>
              <p class="mt-1 text-xl font-bold text-rose-700">
                {{ formatMoney(monthlySummary.debt) }}
              </p>
            </n-card>
            <n-card size="small" class="shadow-sm">
              <p class="text-xs font-medium text-slate-500">Facturas activas del mes</p>
              <p class="mt-1 text-xl font-bold text-slate-900">
                {{ monthlySummary.activeInvoicesCount }}
              </p>
            </n-card>
            <n-card size="small" class="shadow-sm">
              <p class="text-xs font-medium text-slate-500">Vencidas del mes</p>
              <p class="mt-1 text-xl font-bold text-amber-700">
                {{ monthlySummary.overdueInvoicesCount }}
              </p>
            </n-card>
            <n-card size="small" class="shadow-sm">
              <p class="text-xs font-medium text-slate-500">Cobrado en el mes</p>
              <p class="mt-1 text-xl font-bold text-emerald-700">
                {{ formatMoney(monthlySummary.collected) }}
              </p>
            </n-card>
          </div>
        </n-spin>
      </div>

      <n-card data-tour="billing-tabs" class="shadow-sm">
        <n-tabs v-model:value="activeTab" type="line" animated>
          <n-tab-pane
            name="collections"
            :tab="`Bandeja de cobranza (${collectionFocusCounts.with_debt})`"
          >
            <div class="mb-4 space-y-3">
              <div class="flex flex-wrap items-center gap-1.5">
                <n-button
                  v-for="item in [
                    { key: 'with_debt', label: 'Con adeudo', count: collectionFocusCounts.with_debt },
                    { key: 'overdue', label: 'Vencidas', count: collectionFocusCounts.overdue },
                    { key: 'suspended', label: 'Suspendidos', count: collectionFocusCounts.suspended },
                    { key: 'promise', label: 'Promesa', count: collectionFocusCounts.promise },
                    { key: 'all', label: 'Todos', count: collectionFocusCounts.all },
                  ]"
                  :key="item.key"
                  size="small"
                  round
                  :type="collectionFocus === item.key ? 'primary' : 'default'"
                  :secondary="collectionFocus === item.key"
                  :quaternary="collectionFocus !== item.key"
                  @click="collectionFocus = item.key as CollectionFocus"
                >
                  {{ item.label }}
                  <span class="ml-1 text-xs opacity-75">({{ item.count }})</span>
                </n-button>
              </div>

              <div class="grid gap-2.5 sm:grid-cols-12">
                <n-input
                  v-model:value="clientSearch"
                  clearable
                  size="small"
                  class="sm:col-span-6"
                  placeholder="Buscar razón social, RFC, plataforma, contacto o correo"
                />
                <n-select
                  v-model:value="clientStatusFilter"
                  clearable
                  size="small"
                  class="sm:col-span-3"
                  :options="accountStatusOptions"
                  placeholder="Estatus de cuenta"
                />
                <n-select
                  v-model:value="collectionSort"
                  size="small"
                  class="sm:col-span-3"
                  :options="collectionSortOptions"
                />
              </div>
            </div>

            <n-spin :show="loadingClients">
              <n-empty
                v-if="!filteredClients.length && !loadingClients"
                description="No hay clientes que coincidan con el filtro seleccionado."
              />
              <div v-else class="divide-y divide-slate-100 rounded-lg border border-slate-200">
                <div v-for="client in paginatedClients" :key="client.id" class="bg-white">
                  <div
                    class="flex flex-col gap-3 p-4 transition-colors hover:bg-slate-50 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div class="flex min-w-0 flex-1 items-start gap-3">
                      <n-button
                        size="tiny"
                        quaternary
                        :disabled="client.activeInvoicesCount === 0"
                        :aria-label="`Ver facturas pendientes de ${client.name}`"
                        @click="toggleClientExpanded(client.id)"
                      >
                        {{ expandedClientIds.has(client.id) ? '▾' : '▸' }}
                      </n-button>
                      <div class="min-w-0 flex-1 space-y-1">
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="font-semibold text-slate-900">{{ client.name }}</span>
                          <n-tag
                            v-if="client.platformClient"
                            size="tiny"
                            :bordered="false"
                            type="info"
                          >
                            {{ client.platformClient }}
                          </n-tag>
                          <n-tag
                            size="small"
                            round
                            :type="accountStatusTagType(client.accountStatus)"
                          >
                            {{ CLIENT_ACCOUNT_STATUS_LABELS[client.accountStatus] }}
                          </n-tag>
                          <n-tag
                            v-if="client.oldestOverdueDays"
                            size="small"
                            round
                            type="error"
                          >
                            {{ client.oldestOverdueDays }} d vencida
                          </n-tag>
                        </div>

                        <div class="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-600">
                          <span v-if="client.rfc">
                            <span class="text-slate-400">RFC:</span> {{ client.rfc }}
                          </span>
                          <span v-if="client.contactName">
                            <span class="text-slate-400">Contacto:</span> {{ client.contactName }}
                          </span>
                          <span v-if="client.contactPhone">
                            <span class="text-slate-400">Tel:</span> {{ client.contactPhone }}
                          </span>
                          <span v-if="client.emails.length">
                            <span class="text-slate-400">Correo:</span>
                            {{ client.emails.map((m) => m.email).join(', ') }}
                          </span>
                        </div>

                        <div class="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
                          <span v-if="client.activeInvoicesCount > 0">
                            {{ client.activeInvoicesCount }} pendiente(s)
                            <template
                              v-if="
                                client.monthlyUnpaidCount > 0 ||
                                client.technicalServiceUnpaidCount > 0
                              "
                            >
                              · {{ client.monthlyUnpaidCount }} Mensualidad /
                              {{ client.technicalServiceUnpaidCount }} Serv. Técnico
                            </template>
                          </span>
                          <span v-else>Sin facturas pendientes ({{ client.totalInvoicesCount }} totales)</span>
                          <span v-if="client.paymentPromiseDate" class="font-medium text-amber-700">
                            Promesa: {{ formatDate(client.paymentPromiseDate) }}
                          </span>
                          <span v-if="client.suspendedAt" class="font-medium text-rose-700">
                            Suspendido: {{ formatDate(client.suspendedAt) }}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-3 lg:justify-end">
                      <div class="text-right">
                        <div
                          class="text-base font-bold"
                          :class="client.totalDebt > 0 ? 'text-rose-700' : 'text-emerald-700'"
                        >
                          {{ formatMoney(client.totalDebt) }}
                        </div>
                        <div v-if="client.overdueDebt > 0" class="text-[11px] text-amber-700">
                          Vencido: {{ formatMoney(client.overdueDebt) }}
                        </div>
                      </div>

                      <div class="flex flex-wrap gap-1.5">
                        <n-button
                          v-if="client.activeInvoicesCount > 0"
                          size="small"
                          type="primary"
                          secondary
                          @click="toggleClientExpanded(client.id)"
                        >
                          {{ expandedClientIds.has(client.id) ? 'Ocultar' : 'Ver facturas' }}
                        </n-button>
                        <n-button size="small" secondary @click="openEditClient(client)">
                          Editar cuenta
                        </n-button>
                        <n-button size="small" quaternary @click="openCreateInvoice(client.id)">
                          + Factura
                        </n-button>
                      </div>
                    </div>
                  </div>

                  <div
                    v-if="expandedClientIds.has(client.id)"
                    class="border-t border-slate-200 bg-slate-50/70 px-4 py-3"
                  >
                    <n-spin :show="loadingExpandedClientId === client.id">
                      <div
                        v-if="(clientUnpaidInvoices[client.id] ?? []).length === 0"
                        class="text-xs text-slate-500"
                      >
                        No hay facturas pendientes para este cliente.
                      </div>
                      <div v-else class="overflow-x-auto">
                        <n-table :bordered="false" size="small" class="min-w-[760px]">
                          <thead>
                            <tr>
                              <th>Folio</th>
                              <th>Tipo</th>
                              <th>Facturación</th>
                              <th>Vencimiento</th>
                              <th class="text-right">Total</th>
                              <th class="text-right">Pagado</th>
                              <th class="text-right">Saldo</th>
                              <th class="text-right">Acciones</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr
                              v-for="inv in clientUnpaidInvoices[client.id]"
                              :key="inv.id"
                            >
                              <td class="font-semibold">{{ inv.folio }}</td>
                              <td>
                                {{
                                  inv.invoiceType
                                    ? INVOICE_TYPE_LABELS[inv.invoiceType]
                                    : inv.notes || 'Sin especificar'
                                }}
                              </td>
                              <td>{{ formatDate(inv.issuedAt) }}</td>
                              <td>
                                <span :class="inv.isOverdue ? 'font-medium text-rose-700' : ''">
                                  {{ formatDate(inv.dueAt) }}
                                </span>
                                <n-tag
                                  v-if="inv.isOverdue"
                                  size="tiny"
                                  round
                                  type="error"
                                  class="ml-1"
                                >
                                  Vencida
                                </n-tag>
                              </td>
                              <td class="text-right">{{ formatMoney(inv.totalAmount) }}</td>
                              <td class="text-right text-emerald-700">
                                {{ formatMoney(inv.paidAmount) }}
                              </td>
                              <td class="text-right font-semibold text-rose-700">
                                {{ formatMoney(inv.balanceDue) }}
                              </td>
                              <td class="whitespace-nowrap text-right">
                                <div class="flex justify-end gap-1.5">
                                  <n-popconfirm
                                    v-if="inv.balanceDue > 0"
                                    positive-text="Sí, saldar"
                                    negative-text="Cancelar"
                                    @positive-click="handleSettleInvoice(inv)"
                                  >
                                    <template #trigger>
                                      <n-button
                                        size="tiny"
                                        type="success"
                                        secondary
                                        :disabled="saving"
                                      >
                                        Saldar
                                      </n-button>
                                    </template>
                                    ¿Liquidar {{ formatMoney(inv.balanceDue) }} de la factura
                                    {{ inv.folio }} con fecha de hoy?
                                  </n-popconfirm>
                                  <n-button
                                    size="tiny"
                                    type="primary"
                                    secondary
                                    @click="openPayments(inv)"
                                  >
                                    Abonos
                                  </n-button>
                                </div>
                              </td>
                            </tr>
                          </tbody>
                        </n-table>
                      </div>
                    </n-spin>
                  </div>
                </div>
              </div>
              <div
                v-if="filteredClients.length > clientPageSize"
                class="mt-4 flex flex-wrap items-center justify-between gap-2"
              >
                <span class="text-xs text-slate-500">
                  Mostrando {{ (clientPage - 1) * clientPageSize + 1 }}–{{
                    Math.min(clientPage * clientPageSize, filteredClients.length)
                  }}
                  de {{ filteredClients.length }} clientes
                </span>
                <n-pagination
                  v-model:page="clientPage"
                  :item-count="filteredClients.length"
                  :page-size="clientPageSize"
                  size="small"
                />
              </div>
            </n-spin>
          </n-tab-pane>

          <n-tab-pane
            name="invoices"
            :tab="`Todas las facturas (${invoicesPagination.total})`"
          >
            <div class="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <n-input
                v-model:value="invoiceFilters.search"
                clearable
                size="small"
                placeholder="Buscar folio o cliente"
                @keyup.enter="applyInvoiceFilters"
              />
              <n-select
                v-model:value="invoiceFilters.clientId"
                clearable
                filterable
                size="small"
                :options="clientSelectOptions"
                placeholder="Filtrar por cliente"
              />
              <n-select
                v-model:value="invoiceFilters.paymentStatus"
                clearable
                size="small"
                :options="paymentStatusOptions"
                placeholder="Estatus de pago"
              />
              <n-select
                v-model:value="invoiceFilters.invoiceType"
                clearable
                size="small"
                :options="invoiceTypeOptions"
                placeholder="Tipo de factura"
              />
              <div class="flex items-center">
                <n-checkbox v-model:checked="invoiceFilters.overdueOnly">Solo vencidas</n-checkbox>
              </div>
              <div class="flex justify-end gap-2">
                <n-button size="small" secondary @click="clearInvoiceFilters">Limpiar</n-button>
                <n-button size="small" type="primary" @click="applyInvoiceFilters">
                  Filtrar
                </n-button>
              </div>
            </div>

            <n-spin :show="loadingInvoices">
              <n-empty
                v-if="!invoices.length && !loadingInvoices"
                description="No hay facturas registradas con los filtros seleccionados."
              />
              <div v-else class="overflow-x-auto">
                <n-table :bordered="false" :single-line="false" class="min-w-[1040px]">
                  <thead>
                    <tr>
                      <th class="whitespace-nowrap">Folio</th>
                      <th class="min-w-[180px]">Cliente</th>
                      <th class="whitespace-nowrap">Tipo</th>
                      <th class="whitespace-nowrap">Estatus pago</th>
                      <th class="whitespace-nowrap text-right">Total factura</th>
                      <th class="whitespace-nowrap text-right">Total pagado</th>
                      <th class="whitespace-nowrap text-right">Deuda total</th>
                      <th class="whitespace-nowrap">Facturación</th>
                      <th class="whitespace-nowrap">Vencimiento</th>
                      <th class="whitespace-nowrap">Fecha pago</th>
                      <th class="whitespace-nowrap text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="invoice in invoices" :key="invoice.id">
                      <td class="whitespace-nowrap font-semibold">{{ invoice.folio }}</td>
                      <td>
                        <div class="font-medium text-slate-900">{{ invoice.client.name }}</div>
                        <div v-if="invoice.client.legalName" class="text-xs text-slate-500">
                          {{ invoice.client.legalName }}
                        </div>
                      </td>
                      <td class="whitespace-nowrap">
                        {{
                          invoice.invoiceType
                            ? INVOICE_TYPE_LABELS[invoice.invoiceType]
                            : 'Sin especificar'
                        }}
                      </td>
                      <td class="whitespace-nowrap">
                        <div class="flex flex-wrap items-center gap-1">
                          <n-tag
                            size="small"
                            round
                            :type="invoice.paymentStatus === 'PAID' ? 'success' : 'warning'"
                          >
                            {{ INVOICE_PAYMENT_STATUS_LABELS[invoice.paymentStatus] }}
                          </n-tag>
                          <n-tag v-if="invoice.isOverdue" size="small" round type="error">
                            Vencida
                          </n-tag>
                        </div>
                      </td>
                      <td class="whitespace-nowrap text-right">
                        {{ formatMoney(invoice.totalAmount) }}
                      </td>
                      <td class="whitespace-nowrap text-right text-emerald-700">
                        {{ formatMoney(invoice.paidAmount) }}
                      </td>
                      <td class="whitespace-nowrap text-right font-semibold text-rose-700">
                        {{ formatMoney(invoice.balanceDue) }}
                      </td>
                      <td class="whitespace-nowrap">{{ formatDate(invoice.issuedAt) }}</td>
                      <td class="whitespace-nowrap">{{ formatDate(invoice.dueAt) }}</td>
                      <td class="whitespace-nowrap">{{ formatDate(invoice.paidAt) }}</td>
                      <td class="whitespace-nowrap">
                        <div class="flex justify-end gap-1.5">
                          <n-popconfirm
                            v-if="invoice.balanceDue > 0"
                            positive-text="Sí, saldar"
                            negative-text="Cancelar"
                            @positive-click="handleSettleInvoice(invoice)"
                          >
                            <template #trigger>
                              <n-button size="small" type="success" secondary :disabled="saving">
                                Saldar
                              </n-button>
                            </template>
                            ¿Liquidar {{ formatMoney(invoice.balanceDue) }} de la factura
                            {{ invoice.folio }} con fecha de hoy?
                          </n-popconfirm>
                          <n-button size="small" type="primary" secondary @click="openPayments(invoice)">
                            Pagos ({{ invoice.paymentsCount }})
                          </n-button>
                          <n-button size="small" secondary @click="openEditInvoice(invoice)">
                            Editar
                          </n-button>
                          <n-popconfirm
                            positive-text="Eliminar"
                            negative-text="Cancelar"
                            @positive-click="handleDeleteInvoice(invoice.id)"
                          >
                            <template #trigger>
                              <n-button size="small" type="error" secondary>Eliminar</n-button>
                            </template>
                            ¿Eliminar la factura {{ invoice.folio }}?
                          </n-popconfirm>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </n-table>
              </div>
              <div
                v-if="invoicesPagination.total > 0"
                class="mt-4 flex flex-wrap items-center justify-between gap-2"
              >
                <span class="text-xs text-slate-500">
                  Mostrando
                  {{ (invoicesPagination.page - 1) * invoicesPagination.pageSize + 1 }}–{{
                    Math.min(
                      invoicesPagination.page * invoicesPagination.pageSize,
                      invoicesPagination.total,
                    )
                  }}
                  de {{ invoicesPagination.total }} facturas
                </span>
                <n-pagination
                  :page="invoicesPagination.page"
                  :page-size="invoicesPagination.pageSize"
                  :item-count="invoicesPagination.total"
                  :page-sizes="[25, 50, 100]"
                  show-size-picker
                  size="small"
                  @update:page="handleInvoicePageChange"
                  @update:page-size="handleInvoicePageSizeChange"
                />
              </div>
            </n-spin>
          </n-tab-pane>
        </n-tabs>
      </n-card>

      <n-card size="small" class="shadow-sm">
        <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-slate-900">Acumulado histórico</h2>
            <p class="text-xs text-slate-500">
              Totales globales de toda la cartera registrada (incluye adeudos y pagos de meses
              anteriores).
            </p>
          </div>
        </div>
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p class="text-xs font-medium text-slate-500">Deuda total acumulada</p>
            <p class="mt-1 text-lg font-bold text-rose-700">
              {{ formatMoney(accumulatedSummary.debt) }}
            </p>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p class="text-xs font-medium text-slate-500">Facturas activas totales</p>
            <p class="mt-1 text-lg font-bold text-slate-900">
              {{ accumulatedSummary.activeInvoicesCount }}
            </p>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p class="text-xs font-medium text-slate-500">Facturas vencidas totales</p>
            <p class="mt-1 text-lg font-bold text-amber-700">
              {{ accumulatedSummary.overdueInvoicesCount }}
            </p>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p class="text-xs font-medium text-slate-500">Total histórico cobrado</p>
            <p class="mt-1 text-lg font-bold text-emerald-700">
              {{ formatMoney(accumulatedSummary.collected) }}
            </p>
          </div>
        </div>
      </n-card>

      <!-- Modal Crear / Editar Factura -->
      <n-modal
        v-model:show="showInvoiceModal"
        preset="card"
        :title="editingInvoiceId ? 'Editar factura' : 'Nueva factura'"
        class="w-[94vw] max-w-xl"
      >
        <n-alert v-if="formError" type="error" class="mb-4">{{ formError }}</n-alert>
        <n-form @submit.prevent="submitInvoice">
          <div class="grid gap-3 sm:grid-cols-2">
            <n-form-item label="Folio" required>
              <n-input
                v-model:value="invoiceForm.folio"
                :maxlength="100"
                placeholder="Ej. FAC-2026-001"
              />
            </n-form-item>
            <n-form-item label="Cliente" required>
              <n-select
                v-model:value="invoiceForm.clientId"
                filterable
                :options="clientSelectOptions"
                placeholder="Selecciona un cliente"
              />
            </n-form-item>
            <n-form-item label="Tipo de factura (opcional)">
              <n-select
                v-model:value="invoiceForm.invoiceType"
                clearable
                :options="invoiceTypeOptions"
                placeholder="Sin especificar"
              />
            </n-form-item>
            <n-form-item label="Total factura (MXN)" required>
              <n-input-number
                v-model:value="invoiceForm.totalAmount"
                :min="0.01"
                :precision="2"
                :show-button="false"
                class="w-full"
                placeholder="0.00"
              />
            </n-form-item>
            <n-form-item label="Fecha facturación" required>
              <n-date-picker
                v-model:value="invoiceForm.issuedAt"
                type="date"
                class="w-full"
              />
            </n-form-item>
            <n-form-item label="Fecha vencimiento (+25 días editable)" required>
              <n-date-picker
                :value="invoiceForm.dueAt"
                type="date"
                class="w-full"
                @update:value="handleDueDateManualChange"
              />
            </n-form-item>
          </div>
          <n-form-item label="Notas (opcional)">
            <n-input
              v-model:value="invoiceForm.notes"
              type="textarea"
              :rows="2"
              :maxlength="2000"
              placeholder="Observaciones adicionales"
            />
          </n-form-item>
          <div class="flex justify-end gap-2">
            <n-button :disabled="saving" @click="showInvoiceModal = false">Cancelar</n-button>
            <n-button attr-type="submit" type="primary" :loading="saving">
              {{ editingInvoiceId ? 'Guardar cambios' : 'Registrar factura' }}
            </n-button>
          </div>
        </n-form>
      </n-modal>

      <!-- Drawer Historial de Pagos -->
      <n-drawer v-model:show="showPaymentsDrawer" :width="520" placement="right">
        <n-drawer-content
          :title="selectedInvoice ? `Pagos · ${selectedInvoice.folio}` : 'Historial de pagos'"
          closable
        >
          <n-spin :show="loadingDetail">
            <n-alert v-if="formError" type="error" class="mb-4">{{ formError }}</n-alert>

            <template v-if="selectedInvoice">
              <div
                class="mb-4 grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-center"
              >
                <div>
                  <p class="text-[11px] text-slate-500">Total factura</p>
                  <p class="font-semibold">{{ formatMoney(selectedInvoice.totalAmount) }}</p>
                </div>
                <div>
                  <p class="text-[11px] text-slate-500">Total pagado</p>
                  <p class="font-semibold text-emerald-700">
                    {{ formatMoney(selectedInvoice.paidAmount) }}
                  </p>
                </div>
                <div>
                  <p class="text-[11px] text-slate-500">Deuda total</p>
                  <p class="font-semibold text-rose-700">
                    {{ formatMoney(selectedInvoice.balanceDue) }}
                  </p>
                </div>
              </div>

              <div class="mb-4 flex items-center justify-between text-xs text-slate-600">
                <span>Cliente: <strong>{{ selectedInvoice.client.name }}</strong></span>
                <n-tag
                  size="small"
                  round
                  :type="selectedInvoice.paymentStatus === 'PAID' ? 'success' : 'warning'"
                >
                  {{ INVOICE_PAYMENT_STATUS_LABELS[selectedInvoice.paymentStatus] }}
                </n-tag>
              </div>

              <n-card
                v-if="selectedInvoice.balanceDue > 0"
                size="small"
                title="Registrar abono / pago"
                class="mb-4"
              >
                <n-form @submit.prevent="submitPayment">
                  <div class="grid gap-3 sm:grid-cols-2">
                    <n-form-item label="Monto (MXN)" required>
                      <n-input-number
                        v-model:value="paymentForm.amount"
                        :min="0.01"
                        :max="selectedInvoice.balanceDue"
                        :precision="2"
                        :show-button="false"
                        class="w-full"
                      />
                    </n-form-item>
                    <n-form-item label="Fecha de pago" required>
                      <n-date-picker
                        v-model:value="paymentForm.paidAt"
                        type="date"
                        class="w-full"
                      />
                    </n-form-item>
                  </div>
                  <n-form-item label="Referencia (opcional)">
                    <n-input
                      v-model:value="paymentForm.reference"
                      :maxlength="200"
                      placeholder="Transferencia, SPEI, cheque..."
                    />
                  </n-form-item>
                  <n-form-item label="Notas (opcional)">
                    <n-input
                      v-model:value="paymentForm.notes"
                      :maxlength="1000"
                      placeholder="Comentario del abono"
                    />
                  </n-form-item>
                  <n-button attr-type="submit" type="primary" block :loading="saving">
                    Registrar pago
                  </n-button>
                </n-form>
              </n-card>

              <h3 class="mb-2 text-sm font-semibold text-slate-800">
                Historial de pagos ({{ selectedInvoice.payments.length }})
              </h3>
              <n-empty
                v-if="!selectedInvoice.payments.length"
                description="Todavía no hay pagos registrados para esta factura."
              />
              <div v-else class="space-y-2">
                <div
                  v-for="payment in selectedInvoice.payments"
                  :key="payment.id"
                  class="flex items-start justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm"
                >
                  <div class="space-y-0.5">
                    <div class="font-semibold text-emerald-700">
                      {{ formatMoney(payment.amount) }}
                      <span class="ml-2 text-xs font-normal text-slate-500">
                        {{ formatDate(payment.paidAt) }}
                      </span>
                    </div>
                    <div v-if="payment.reference" class="text-xs text-slate-700">
                      Ref: {{ payment.reference }}
                    </div>
                    <div v-if="payment.notes" class="text-xs text-slate-500">
                      {{ payment.notes }}
                    </div>
                    <div class="text-[11px] text-slate-400">
                      Registrado por {{ payment.recordedByName }}
                    </div>
                  </div>
                  <n-popconfirm
                    positive-text="Eliminar"
                    negative-text="Cancelar"
                    @positive-click="handleDeletePayment(payment.id)"
                  >
                    <template #trigger>
                      <n-button size="tiny" type="error" secondary :disabled="saving">
                        Eliminar
                      </n-button>
                    </template>
                    ¿Eliminar este pago y recalcular el saldo de la factura?
                  </n-popconfirm>
                </div>
              </div>
            </template>
          </n-spin>
        </n-drawer-content>
      </n-drawer>

      <!-- Modal Editar Cuenta Cliente -->
      <n-modal
        v-model:show="showClientModal"
        preset="card"
        :title="editingClient ? `Cuenta · ${editingClient.name}` : 'Editar cuenta de cliente'"
        class="w-[94vw] max-w-xl"
      >
        <n-alert v-if="formError" type="error" class="mb-4">{{ formError }}</n-alert>

        <n-form v-if="editingClient" @submit.prevent="submitClientAccount">
          <div class="grid gap-3 sm:grid-cols-2">
            <n-form-item label="Estatus de cuenta" required>
              <n-select
                v-model:value="clientForm.accountStatus"
                :options="accountStatusOptions"
              />
            </n-form-item>
            <n-form-item
              label="Fecha promesa de pago"
              :required="clientForm.accountStatus === 'PAYMENT_PROMISE'"
            >
              <n-date-picker
                v-model:value="clientForm.paymentPromiseDate"
                type="date"
                clearable
                class="w-full"
              />
            </n-form-item>
            <n-form-item label="Razón social">
              <n-input v-model:value="clientForm.legalName" :maxlength="250" />
            </n-form-item>
            <n-form-item label="RFC">
              <n-input v-model:value="clientForm.rfc" :maxlength="20" placeholder="Ej. CMA920907GJ0" />
            </n-form-item>
            <n-form-item label="Cliente plataforma">
              <n-input v-model:value="clientForm.platformClient" :maxlength="200" />
            </n-form-item>
            <n-form-item label="Persona de contacto">
              <n-input
                v-model:value="clientForm.contactName"
                :maxlength="200"
                placeholder="Ej. Susana Martinez"
              />
            </n-form-item>
            <n-form-item label="Celular">
              <n-input v-model:value="clientForm.contactPhone" :maxlength="50" />
            </n-form-item>
            <n-form-item label="Fecha de suspensión (automática)">
              <n-input
                :value="
                  clientForm.accountStatus === 'SUSPENDED'
                    ? editingClient.suspendedAt
                      ? formatDate(editingClient.suspendedAt)
                      : 'Se asignará automáticamente al guardar'
                    : 'Se limpiará al guardar'
                "
                disabled
              />
            </n-form-item>
          </div>

          <div class="mb-4 rounded-lg border border-slate-200 p-3">
            <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Correos de contacto
            </p>
            <div v-if="editingClient.emails.length" class="mb-3 flex flex-wrap gap-2">
              <n-tag
                v-for="mail in editingClient.emails"
                :key="mail.id"
                closable
                size="small"
                @close="handleRemoveClientEmail(mail.id)"
              >
                {{ mail.email }}
              </n-tag>
            </div>
            <p v-else class="mb-2 text-xs text-slate-400">Sin correos registrados.</p>
            <div class="flex gap-2">
              <n-input
                v-model:value="newContactEmail"
                size="small"
                placeholder="nuevo@correo.com"
                @keyup.enter.prevent="handleAddClientEmail"
              />
              <n-button
                size="small"
                secondary
                :loading="saving"
                :disabled="!newContactEmail.trim()"
                @click="handleAddClientEmail"
              >
                Agregar correo
              </n-button>
            </div>
          </div>

          <div class="flex justify-end gap-2">
            <n-button :disabled="saving" @click="showClientModal = false">Cancelar</n-button>
            <n-button attr-type="submit" type="primary" :loading="saving">Guardar cambios</n-button>
          </div>
        </n-form>
      </n-modal>

      <BillingImportModal
        v-model:show="showImportModal"
        :importing="importing"
        :preview="importPreview"
        :error="importError"
        @preview="handleImportPreview"
        @apply="handleImportApply"
        @clear="clearImportPreview"
      />
    </section>
  </app-layout>
</template>
