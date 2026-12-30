<script setup lang="ts">
import { computed, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { NAlert, NButton, NCard, NEmpty, NPopconfirm, NProgress, NSpin, useMessage } from 'naive-ui';
import type {
  NonInvoicingPayoutEmailStatus,
  NonInvoicingPayoutTriggerType,
} from '@puk/contracts';
import { extractApiErrorMessage } from '@/shared/http/client.js';
import {
  dispatchNonInvoicingPayout,
  downloadNonInvoicingPayoutExcel,
  fetchNonInvoicingPayoutBatches,
  fetchNonInvoicingPayoutSummary,
  retryNonInvoicingPayoutBatch,
} from '../api.js';

const props = defineProps<{
  timeZone?: string | undefined;
}>();

const message = useMessage();
const queryClient = useQueryClient();
const showPendingOrders = ref(false);
const downloadingBatchId = ref<string | null>(null);

const summaryQuery = useQuery({
  queryKey: ['non-invoicing-payout-summary'],
  queryFn: fetchNonInvoicingPayoutSummary,
  refetchInterval: 30_000,
});

const batchesQuery = useQuery({
  queryKey: ['non-invoicing-payout-batches'],
  queryFn: fetchNonInvoicingPayoutBatches,
  refetchInterval: 30_000,
});

const summary = computed(() => summaryQuery.data.value ?? null);
const batches = computed(() => batchesQuery.data.value ?? []);

const pendingAmountNumber = computed(() => Number(summary.value?.pendingTotalAmount ?? 0));
const thresholdLimitNumber = computed(() =>
  summary.value?.thresholdLimit ? Number(summary.value.thresholdLimit) : null,
);
const progressPercentage = computed(() => {
  if (!thresholdLimitNumber.value || thresholdLimitNumber.value <= 0) return 0;
  return Math.min(100, Math.round((pendingAmountNumber.value / thresholdLimitNumber.value) * 100));
});

const canManualDispatch = computed(
  () =>
    Boolean(summary.value) &&
    summary.value!.pendingOrdersCount > 0 &&
    summary.value!.emailConfigured &&
    Boolean(summary.value!.adminRecipientEmail),
);

const dispatchMutation = useMutation({
  mutationFn: dispatchNonInvoicingPayout,
  onSuccess: async (result) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['non-invoicing-payout-summary'] }),
      queryClient.invalidateQueries({ queryKey: ['non-invoicing-payout-batches'] }),
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
    ]);
    if (result.status === 'SENT') {
      message.success(
        `Cuenta consolidada ${result.batch?.batchCode ?? ''} enviada a ${result.batch?.recipientEmail ?? 'administración'}.`,
      );
    } else if (result.status === 'NO_ORDERS') {
      message.info('No hay órdenes pendientes de técnicos sin factura.');
    } else if (result.status === 'SKIPPED') {
      message.warning('Envío omitido: verifica que Gmail y el correo de administración estén configurados.');
    } else {
      message.error('El lote se creó pero falló el envío por correo. Puedes reintentar desde el historial.');
    }
  },
  onError: (err) =>
    message.error(extractApiErrorMessage(err, 'No se pudo enviar la cuenta consolidada.')),
});

const retryMutation = useMutation({
  mutationFn: retryNonInvoicingPayoutBatch,
  onSuccess: async (result) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['non-invoicing-payout-batches'] }),
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
    ]);
    if (result.status === 'SENT') {
      message.success(`Cuenta ${result.batch?.batchCode ?? ''} reenviada correctamente.`);
    } else {
      message.error('El reintento volvió a fallar. Verifica la configuración de correo.');
    }
  },
  onError: (err) =>
    message.error(extractApiErrorMessage(err, 'No se pudo reintentar el envío de la cuenta.')),
});

async function handleDownloadExcel(batchId: string): Promise<void> {
  downloadingBatchId.value = batchId;
  try {
    const file = await downloadNonInvoicingPayoutExcel(batchId);
    const url = URL.createObjectURL(file.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    message.error(extractApiErrorMessage(err, 'No se pudo descargar el archivo Excel.'));
  } finally {
    downloadingBatchId.value = null;
  }
}

function formatMoney(value: string | number | null | undefined): string {
  const num = Number(value ?? 0);
  return `$${num.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('es-MX', {
    timeZone: props.timeZone ?? 'America/Hermosillo',
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function triggerLabel(triggerType: NonInvoicingPayoutTriggerType): string {
  switch (triggerType) {
    case 'THRESHOLD_LIMIT':
      return 'Cuenta por límite';
    case 'CUTOFF_SCHEDULE':
      return 'Cuenta de corte';
    case 'MANUAL':
      return 'Cuenta manual';
  }
}

function emailStatusStyle(status: NonInvoicingPayoutEmailStatus): {
  label: string;
  dot: string;
  text: string;
} {
  switch (status) {
    case 'SENT':
      return { label: 'Enviada', dot: 'bg-emerald-500', text: 'text-emerald-700' };
    case 'FAILED':
      return { label: 'Fallida', dot: 'bg-red-500', text: 'text-red-700 font-medium' };
    case 'PENDING':
      return { label: 'Pendiente', dot: 'bg-amber-500', text: 'text-amber-700' };
  }
}
</script>

<template>
  <n-card size="small" class="shadow-sm">
    <n-spin :show="summaryQuery.isPending.value">
      <div class="space-y-4">
        <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div class="space-y-1">
            <h2 class="text-sm font-semibold text-slate-800">
              Cuenta consolidada (técnicos sin factura)
            </h2>
            <p class="text-xs text-slate-500">
              Acumula órdenes finalizadas con costo (sin IVA ni envío DHL) de técnicos marcados como
              No, Esquema o sin valor.
            </p>
          </div>

          <n-popconfirm
            positive-text="Confirmar y enviar"
            negative-text="Cancelar"
            @positive-click="dispatchMutation.mutate()"
          >
            <template #trigger>
              <n-button
                size="small"
                type="primary"
                secondary
                :disabled="!canManualDispatch"
                :loading="dispatchMutation.isPending.value"
              >
                Enviar cuenta ahora
              </n-button>
            </template>
            <div class="max-w-xs space-y-1 text-xs">
              <p>
                Se enviará la cuenta manual con
                <strong>{{ summary?.pendingOrdersCount ?? 0 }} orden(es)</strong> por
                <strong>{{ formatMoney(summary?.pendingTotalAmount) }} MXN</strong> a
                <strong>{{ summary?.adminRecipientEmail }}</strong>.
              </p>
              <p class="text-slate-500">
                El saldo acumulado se reiniciará a $0.00 MXN para futuras órdenes.
              </p>
            </div>
          </n-popconfirm>
        </div>

        <n-alert
          v-if="summary?.thresholdReached && (!summary.emailConfigured || !summary.adminRecipientEmail)"
          type="warning"
          size="small"
        >
          El saldo ya alcanzó el límite configurado, pero no es posible enviarlo automáticamente
          hasta configurar Gmail y el correo de administración.
        </n-alert>

        <div class="grid gap-4 md:grid-cols-3">
          <div class="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <p class="text-xs text-slate-500">Saldo acumulado pendiente</p>
            <p class="mt-1 font-mono text-xl font-bold text-slate-900">
              {{ formatMoney(summary?.pendingTotalAmount) }}
              <span class="text-xs font-normal text-slate-500">MXN</span>
            </p>
            <p class="mt-1 text-xs text-slate-500">
              {{ summary?.pendingOrdersCount ?? 0 }} orden(es) ·
              {{ summary?.pendingTechniciansCount ?? 0 }} técnico(s)
            </p>
          </div>

          <div class="rounded-lg border border-slate-200 bg-slate-50/60 p-3 md:col-span-2">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="text-slate-500">
                Límite automático:
                <strong class="font-mono text-slate-800">
                  {{
                    thresholdLimitNumber
                      ? `${formatMoney(thresholdLimitNumber)} MXN`
                      : 'Desactivado (solo día de corte)'
                  }}
                </strong>
              </span>
              <span v-if="summary?.enabledFrom" class="text-slate-400">
                Desde {{ formatDate(summary.enabledFrom) }}
              </span>
            </div>
            <n-progress
              v-if="thresholdLimitNumber"
              class="mt-2"
              type="line"
              :percentage="progressPercentage"
              :status="summary?.thresholdReached ? 'warning' : 'default'"
              :show-indicator="true"
            >
              <span class="font-mono text-xs text-slate-600">{{ progressPercentage }}%</span>
            </n-progress>
            <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>Próximo corte programado: {{ formatDate(summary?.nextCutoffSyncAt) }}</span>
              <button
                v-if="(summary?.pendingOrdersCount ?? 0) > 0"
                type="button"
                class="font-medium text-indigo-700 hover:underline"
                @click="showPendingOrders = !showPendingOrders"
              >
                {{
                  showPendingOrders
                    ? 'Ocultar detalle pendiente'
                    : `Ver ${summary?.pendingOrdersCount} orden(es) pendiente(s)`
                }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="showPendingOrders && summary && summary.pendingOrders.length > 0" class="overflow-x-auto rounded-lg border border-slate-200">
          <table class="w-full min-w-[700px] text-left text-xs">
            <thead class="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th class="p-2.5">Folio</th>
                <th class="p-2.5">Técnico</th>
                <th class="p-2.5">Cliente</th>
                <th class="p-2.5">Fecha</th>
                <th class="p-2.5 text-right">Monto sin IVA</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in summary.pendingOrders"
                :key="item.orderId"
                class="border-b border-slate-100 last:border-b-0"
              >
                <td class="p-2.5 font-mono font-semibold">
                  <router-link :to="`/orders/${item.orderId}`" class="text-indigo-700 hover:underline">
                    {{ item.folio }}
                  </router-link>
                </td>
                <td class="p-2.5">
                  {{ item.technicianName }}
                  <span class="text-slate-400">({{ item.technicianInvoice || 'Sin especificar' }})</span>
                </td>
                <td class="p-2.5 text-slate-600">{{ item.clientName }}</td>
                <td class="p-2.5 text-slate-500">{{ formatDate(item.completedAt) }}</td>
                <td class="p-2.5 text-right font-mono font-medium text-slate-800">
                  {{ formatMoney(item.amount) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="pt-1">
          <h3 class="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Historial de cuentas enviadas
          </h3>
          <n-empty
            v-if="!batchesQuery.isPending.value && batches.length === 0"
            size="small"
            description="Aún no se han generado cuentas consolidadas."
          />
          <div v-else class="overflow-x-auto rounded-lg border border-slate-200">
            <table class="w-full min-w-[780px] text-left text-xs">
              <thead class="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th class="p-2.5">Lote</th>
                  <th class="p-2.5">Tipo</th>
                  <th class="p-2.5 text-center">Órdenes</th>
                  <th class="p-2.5 text-right">Total sin IVA</th>
                  <th class="p-2.5">Estado</th>
                  <th class="p-2.5">Fecha</th>
                  <th class="p-2.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="batch in batches"
                  :key="batch.id"
                  class="border-b border-slate-100 last:border-b-0"
                >
                  <td class="p-2.5 font-mono font-semibold text-slate-800">
                    {{ batch.batchCode }}
                  </td>
                  <td class="p-2.5 text-slate-700">
                    {{ triggerLabel(batch.triggerType) }}
                  </td>
                  <td class="p-2.5 text-center text-slate-600">{{ batch.ordersCount }}</td>
                  <td class="p-2.5 text-right font-mono font-semibold text-slate-800">
                    {{ formatMoney(batch.totalAmount) }}
                  </td>
                  <td class="p-2.5">
                    <span
                      class="inline-flex items-center gap-1.5"
                      :class="emailStatusStyle(batch.emailStatus).text"
                    >
                      <span
                        class="h-1.5 w-1.5 rounded-full"
                        :class="emailStatusStyle(batch.emailStatus).dot"
                        aria-hidden="true"
                      />
                      {{ emailStatusStyle(batch.emailStatus).label }}
                    </span>
                  </td>
                  <td class="p-2.5 text-slate-500">
                    {{ formatDate(batch.sentAt ?? batch.createdAt) }}
                  </td>
                  <td class="p-2.5 text-right">
                    <div class="inline-flex items-center gap-2">
                      <n-button
                        size="tiny"
                        secondary
                        :loading="downloadingBatchId === batch.id"
                        @click="handleDownloadExcel(batch.id)"
                      >
                        Excel
                      </n-button>
                      <n-popconfirm
                        v-if="batch.emailStatus === 'FAILED'"
                        positive-text="Reintentar"
                        negative-text="Cancelar"
                        @positive-click="retryMutation.mutate(batch.id)"
                      >
                        <template #trigger>
                          <n-button
                            size="tiny"
                            type="warning"
                            secondary
                            :loading="retryMutation.isPending.value"
                          >
                            Reintentar
                          </n-button>
                        </template>
                        <span class="text-xs">
                          Se reenviará el correo del lote {{ batch.batchCode }}.
                        </span>
                      </n-popconfirm>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </n-spin>
  </n-card>
</template>
