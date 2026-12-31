<script setup lang="ts">
import { computed, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { NButton, NCard, NEmpty, NInput, NSpin, useMessage } from 'naive-ui';
import type {
  TechnicianPortalInvoiceOrder,
  TechnicianPortalInvoiceStatus,
} from '@puk/contracts';
import AppLayout from '@/shared/layouts/AppLayout.vue';
import { extractApiErrorMessage } from '@/shared/http/client.js';
import { useSessionStore } from '@/stores/session';
import { formatDateTimeMx, formatMxn, formatServiceType } from '../formatters.js';
import {
  fetchMyTechnicianInvoiceFileUrl,
  fetchMyTechnicianInvoiceOrders,
  uploadMyTechnicianInvoicePdf,
} from '../technician-invoice.api.js';

type FilterTab = 'PENDING' | 'IN_PROGRESS' | 'PAID' | 'ALL';

const session = useSessionStore();
const message = useMessage();
const queryClient = useQueryClient();

const activeTab = ref<FilterTab>('PENDING');
const search = ref('');
const uploadingOrderId = ref<string | null>(null);
const openingOrderId = ref<string | null>(null);
const pendingOrderId = ref<string | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);

const hasLinkedTechnician = computed(() => Boolean(session.user?.technicianId));

const portalQuery = useQuery({
  queryKey: ['my-technician-invoices'],
  queryFn: fetchMyTechnicianInvoiceOrders,
  enabled: hasLinkedTechnician,
});

const uploadMutation = useMutation({
  mutationFn: ({ orderId, file }: { orderId: string; file: File }) =>
    uploadMyTechnicianInvoicePdf(orderId, file),
  onSuccess: async (updatedOrder) => {
    await queryClient.invalidateQueries({ queryKey: ['my-technician-invoices'] });
    if (updatedOrder.status === 'AWAITING_PAYMENT') {
      message.success('Factura validada y enviada a Administración. Quedó en espera de pago.');
    } else {
      message.success('Factura PDF subida. Requiere revisión de Administración antes de enviarse.');
    }
  },
  onError: (err) => {
    message.error(extractApiErrorMessage(err, 'No fue posible subir la factura PDF.'));
  },
  onSettled: () => {
    uploadingOrderId.value = null;
  },
});

const technician = computed(() => portalQuery.data.value?.technician ?? null);
const allOrders = computed(() => portalQuery.data.value?.orders ?? []);

const pendingCount = computed(
  () =>
    allOrders.value.filter(
      (order) =>
        order.status === 'MISSING' || order.status === 'MISMATCH' || order.status === 'STALE',
    ).length,
);

const inProgressCount = computed(
  () =>
    allOrders.value.filter(
      (order) =>
        order.status === 'PENDING_REVIEW' ||
        order.status === 'VALIDATED' ||
        order.status === 'AWAITING_PAYMENT',
    ).length,
);

const paidCount = computed(
  () => allOrders.value.filter((order) => order.status === 'PAID').length,
);

const tabs = computed<Array<{ key: FilterTab; label: string; count: number }>>(() => [
  { key: 'PENDING', label: 'Pendientes', count: pendingCount.value },
  { key: 'IN_PROGRESS', label: 'En proceso', count: inProgressCount.value },
  { key: 'PAID', label: 'Pagadas', count: paidCount.value },
  { key: 'ALL', label: 'Todas', count: allOrders.value.length },
]);

const filteredOrders = computed(() => {
  const term = search.value.trim().toLowerCase();
  return allOrders.value.filter((order) => {
    if (activeTab.value === 'PENDING') {
      if (order.status !== 'MISSING' && order.status !== 'MISMATCH' && order.status !== 'STALE') {
        return false;
      }
    } else if (activeTab.value === 'IN_PROGRESS') {
      if (
        order.status !== 'PENDING_REVIEW' &&
        order.status !== 'VALIDATED' &&
        order.status !== 'AWAITING_PAYMENT'
      ) {
        return false;
      }
    } else if (activeTab.value === 'PAID') {
      if (order.status !== 'PAID') return false;
    }

    if (!term) return true;
    return (
      order.folio.toLowerCase().includes(term) ||
      order.clientName.toLowerCase().includes(term) ||
      (order.invoice?.invoiceFolio?.toLowerCase().includes(term) ?? false)
    );
  });
});

function statusMeta(status: TechnicianPortalInvoiceStatus): {
  label: string;
  dot: string;
  text: string;
} {
  switch (status) {
    case 'MISSING':
      return { label: 'Sin subir', dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
    case 'PENDING_REVIEW':
      return { label: 'En revisión', dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
    case 'MISMATCH':
      return { label: 'Con diferencias', dot: 'bg-red-500', text: 'text-red-700 font-medium' };
    case 'STALE':
      return { label: 'Precio actualizado', dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
    case 'VALIDATED':
      return { label: 'Validada', dot: 'bg-blue-500', text: 'text-blue-700 font-medium' };
    case 'AWAITING_PAYMENT':
      return {
        label: 'Esperando pago',
        dot: 'bg-blue-500',
        text: 'text-blue-700 font-medium',
      };
    case 'PAID':
      return { label: 'Pagada', dot: 'bg-emerald-500', text: 'text-emerald-700 font-medium' };
  }
}

function isPrimaryUpload(order: TechnicianPortalInvoiceOrder): boolean {
  return (
    !order.invoice ||
    order.status === 'MISMATCH' ||
    order.status === 'STALE'
  );
}

function uploadButtonLabel(order: TechnicianPortalInvoiceOrder): string {
  if (!order.invoice) return 'Subir factura PDF';
  if (order.status === 'MISMATCH' || order.status === 'STALE') return 'Subir PDF corregido';
  return 'Reemplazar PDF';
}

function triggerUpload(orderId: string): void {
  pendingOrderId.value = orderId;
  fileInputRef.value?.click();
}

function handleFileSelected(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const orderId = pendingOrderId.value;
  pendingOrderId.value = null;
  if (!file || !orderId) return;

  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    message.error('Selecciona un archivo en formato PDF.');
    return;
  }

  uploadingOrderId.value = orderId;
  uploadMutation.mutate({ orderId, file });
}

async function handleOpenPdf(order: TechnicianPortalInvoiceOrder): Promise<void> {
  if (!order.invoice) return;
  openingOrderId.value = order.orderId;
  try {
    const file = await fetchMyTechnicianInvoiceFileUrl(order.orderId, order.invoice.fileName);
    window.open(file.url, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => URL.revokeObjectURL(file.url), 60_000);
  } catch (err) {
    message.error(extractApiErrorMessage(err, 'No fue posible abrir el PDF.'));
  } finally {
    openingOrderId.value = null;
  }
}
</script>

<template>
  <app-layout>
    <div class="mx-auto w-full max-w-4xl space-y-5">
      <input
        ref="fileInputRef"
        type="file"
        accept="application/pdf,.pdf"
        class="hidden"
        @change="handleFileSelected"
      />

      <header class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-2xl font-bold text-slate-900">Mis Facturas</h1>
          <p v-if="technician" class="mt-0.5 text-sm text-slate-500 truncate">
            {{ technician.name }}
            <template v-if="technician.externalKey"> · {{ technician.externalKey }}</template>
          </p>
        </div>
        <n-button
          v-if="hasLinkedTechnician"
          size="small"
          secondary
          class="shrink-0"
          :loading="portalQuery.isFetching.value"
          @click="portalQuery.refetch()"
        >
          Actualizar
        </n-button>
      </header>

      <!-- Account without linked technician -->
      <n-card v-if="!hasLinkedTechnician" size="small">
        <n-empty
          description="Tu cuenta aún no está vinculada a un técnico. Solicita apoyo a Administración."
        />
      </n-card>

      <n-spin v-else :show="portalQuery.isPending.value">
        <p
          v-if="portalQuery.isError.value"
          class="border-l-2 border-red-500 pl-3 text-sm text-red-700"
          role="alert"
        >
          No fue posible cargar tus órdenes. Intenta actualizar en unos momentos.
        </p>

        <!-- Non-invoicing technician -->
        <n-card v-else-if="technician && !technician.issuesInvoice" size="small">
          <div class="space-y-1 text-sm">
            <p class="font-semibold text-slate-800">No requieres subir facturas PDF</p>
            <p class="text-slate-500">
              Tus órdenes finalizadas se integran automáticamente en la cuenta consolidada de
              Administración.
            </p>
          </div>
        </n-card>

        <template v-else-if="technician">
          <!-- Responsive filter tabs + search -->
          <div class="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div
              class="flex flex-wrap items-center gap-1"
              role="tablist"
              aria-label="Filtrar facturas"
            >
              <button
                v-for="tab in tabs"
                :key="tab.key"
                type="button"
                role="tab"
                :aria-selected="activeTab === tab.key"
                class="shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer"
                :class="
                  activeTab === tab.key
                    ? 'bg-blue-50 text-blue-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                "
                @click="activeTab = tab.key"
              >
                {{ tab.label }}
                <span
                  class="ml-1 font-mono tabular-nums"
                  :class="activeTab === tab.key ? 'text-blue-700' : 'text-slate-500'"
                >
                  {{ tab.count }}
                </span>
              </button>
            </div>

            <div class="w-full md:w-64 md:shrink-0">
              <n-input
                v-model:value="search"
                placeholder="Buscar folio o cliente..."
                clearable
                size="small"
              />
            </div>
          </div>

          <n-card v-if="!portalQuery.isPending.value && filteredOrders.length === 0" size="small">
            <n-empty description="No hay órdenes en esta sección." />
          </n-card>

          <!-- Mobile-first order cards -->
          <div v-else class="space-y-3">
            <n-card v-for="order in filteredOrders" :key="order.orderId" size="small">
              <div class="space-y-3">
                <!-- Header row -->
                <div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-mono text-sm font-bold text-indigo-700">
                        {{ order.folio }}
                      </span>
                      <span
                        class="inline-flex items-center gap-1.5 text-xs"
                        :class="statusMeta(order.status).text"
                      >
                        <span
                          class="h-1.5 w-1.5 rounded-full shrink-0"
                          :class="statusMeta(order.status).dot"
                          aria-hidden="true"
                        />
                        {{ statusMeta(order.status).label }}
                      </span>
                    </div>
                    <p class="mt-0.5 text-sm font-semibold text-slate-800 break-words">
                      {{ order.clientName }}
                    </p>
                    <p class="text-xs text-slate-500">
                      {{ formatServiceType(order.serviceType) }}
                      <template v-if="order.orderStatus === 'FAILED_APPOINTMENT'">
                        · Cita fallida con costo
                      </template>
                      · {{ formatDateTimeMx(order.completedAt ?? order.scheduledAt) }}
                    </p>
                  </div>
                </div>

                <!-- Expected pricing strip -->
                <div
                  class="grid grid-cols-1 gap-1.5 border-y border-slate-200 py-2.5 text-xs sm:grid-cols-3 sm:gap-4"
                >
                  <div class="flex items-center justify-between sm:block">
                    <span class="text-slate-500">Subtotal</span>
                    <span class="font-mono font-medium text-slate-800 sm:block">
                      {{ formatMxn(order.expectedPricing.subtotal) }}
                    </span>
                  </div>
                  <div class="flex items-center justify-between sm:block">
                    <span class="text-slate-500">IVA (16%)</span>
                    <span class="font-mono font-medium text-slate-800 sm:block">
                      {{ formatMxn(order.expectedPricing.ivaAmount) }}
                    </span>
                  </div>
                  <div class="flex items-center justify-between sm:block sm:text-right">
                    <span class="font-medium text-slate-700">Total a facturar</span>
                    <span class="font-mono text-sm font-bold text-slate-900 sm:block">
                      {{ formatMxn(order.expectedPricing.totalWithIva) }} MXN
                    </span>
                  </div>
                </div>

                <!-- Discrepancy / stale notices -->
                <p
                  v-if="order.invoice?.hasDiscrepancy"
                  class="border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
                >
                  {{ order.invoice.discrepancySummary || 'Se detectaron diferencias en los montos.' }}
                  Puedes subir un PDF corregido mientras Administración no lo haya enviado.
                </p>

                <p
                  v-else-if="order.isPricingStale"
                  class="border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
                >
                  El importe autorizado de esta orden se actualizó. Revisa el nuevo total a facturar
                  y sube un PDF actualizado si es necesario.
                </p>

                <!-- Uploaded file metadata + Actions -->
                <div
                  class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p v-if="order.invoice" class="min-w-0 break-words text-xs text-slate-500">
                    <strong class="text-slate-700">{{ order.invoice.fileName }}</strong>
                    <template v-if="order.invoice.invoiceFolio">
                      · Folio {{ order.invoice.invoiceFolio }}
                    </template>
                    · {{ formatDateTimeMx(order.invoice.uploadedAt) }}
                    <template v-if="order.invoice.paymentReceiptUploadedAt">
                      · Pagada {{ formatDateTimeMx(order.invoice.paymentReceiptUploadedAt) }}
                    </template>
                  </p>
                  <p v-else class="text-xs text-slate-500">
                    Solo PDF (máx. 15 MiB). No incluye envío DHL.
                  </p>

                  <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:shrink-0">
                    <n-button
                      v-if="order.invoice"
                      size="medium"
                      secondary
                      class="w-full sm:w-auto"
                      :loading="openingOrderId === order.orderId"
                      @click="handleOpenPdf(order)"
                    >
                      Ver PDF
                    </n-button>
                    <n-button
                      v-if="order.canUpload"
                      size="medium"
                      :type="isPrimaryUpload(order) ? 'primary' : 'default'"
                      :secondary="!isPrimaryUpload(order)"
                      class="w-full sm:w-auto"
                      :loading="uploadingOrderId === order.orderId"
                      @click="triggerUpload(order.orderId)"
                    >
                      {{ uploadButtonLabel(order) }}
                    </n-button>
                  </div>
                </div>
              </div>
            </n-card>
          </div>
        </template>
      </n-spin>
    </div>
  </app-layout>
</template>
