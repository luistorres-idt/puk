<script setup lang="ts">
import { computed, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { NButton, NCard, NEmpty, NPopconfirm, NSpin, useMessage } from 'naive-ui';
import type {
  NonInvoicingPayoutEmailStatus,
  NonInvoicingPayoutTriggerType,
} from '@puk/contracts';
import { formatDateTimeMx, formatMxn } from '@/modules/orders';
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

const pendingOrdersLabel = computed(() => {
  const count = summary.value?.pendingOrdersCount ?? 0;
  return count === 1 ? '1 orden' : `${count} órdenes`;
});

const pendingTechniciansLabel = computed(() => {
  const count = summary.value?.pendingTechniciansCount ?? 0;
  return count === 1 ? '1 técnico' : `${count} técnicos`;
});

const pendingToggleLabel = computed(() => {
  if (showPendingOrders.value) return 'Ocultar detalle';
  const count = summary.value?.pendingOrdersCount ?? 0;
  return count === 1 ? 'Ver 1 orden pendiente' : `Ver ${count} órdenes pendientes`;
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
      message.warning(
        'Envío omitido: verifica que Gmail y el correo de administración estén configurados.',
      );
    } else {
      message.error(
        'El lote se creó pero falló el envío por correo. Puedes reintentar desde el historial.',
      );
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

function formatDate(value: string | null | undefined): string {
  return formatDateTimeMx(value, props.timeZone ?? 'America/Hermosillo');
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
  dot: string | null;
  text: string;
} {
  switch (status) {
    case 'SENT':
      return { label: 'Enviada', dot: null, text: 'text-slate-500' };
    case 'FAILED':
      return { label: 'Fallida', dot: 'bg-red-500', text: 'text-red-700 font-medium' };
    case 'PENDING':
      return { label: 'Pendiente', dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
  }
}
</script>

<template>
  <n-card id="consolidated-payout" size="small">
    <n-spin :show="summaryQuery.isPending.value">
      <div class="space-y-4">
        <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 class="text-sm font-semibold text-slate-800">
              Cuenta consolidada (técnicos sin factura)
            </h2>
            <p class="mt-0.5 text-xs text-slate-500">
              Órdenes finalizadas con costo (sin IVA ni envío DHL).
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
                <strong>{{ pendingOrdersLabel }}</strong> por
                <strong>{{ formatMxn(summary?.pendingTotalAmount) }} MXN</strong> a
                <strong>{{ summary?.adminRecipientEmail }}</strong>.
              </p>
              <p class="text-slate-500">
                El saldo acumulado se reiniciará a $0.00 MXN para futuras órdenes.
              </p>
            </div>
          </n-popconfirm>
        </div>

        <p
          v-if="
            summary?.thresholdReached && (!summary.emailConfigured || !summary.adminRecipientEmail)
          "
          class="border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
        >
          El saldo alcanzó el límite configurado, pero falta configurar Gmail o el correo de
          administración para enviarlo.
        </p>

        <div
          class="grid grid-cols-1 md:grid-cols-2 border-y border-slate-200 divide-y md:divide-y-0 md:divide-x divide-slate-200"
        >
          <div class="py-3 md:pr-5">
            <p class="text-xs text-slate-500">Saldo acumulado</p>
            <p class="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
              {{ formatMxn(summary?.pendingTotalAmount) }}
              <span class="text-xs font-normal text-slate-500">MXN</span>
            </p>
            <p class="mt-1 text-xs text-slate-500">
              {{ pendingOrdersLabel }} · {{ pendingTechniciansLabel }}
            </p>
          </div>

          <div class="py-3 md:pl-5 flex flex-col justify-center gap-2">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="text-slate-500">
                Límite automático:
                <strong class="font-mono text-slate-800">
                  {{
                    thresholdLimitNumber
                      ? `${formatMxn(thresholdLimitNumber)} MXN`
                      : 'Solo en corte'
                  }}
                </strong>
              </span>
              <span v-if="summary?.enabledFrom" class="text-slate-400">
                Desde {{ formatDate(summary.enabledFrom) }}
              </span>
            </div>

            <div v-if="thresholdLimitNumber" class="flex items-center gap-2.5">
              <div
                class="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200"
                role="progressbar"
                :aria-valuenow="progressPercentage"
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <div
                  class="h-full rounded-full transition-all"
                  :class="summary?.thresholdReached ? 'bg-amber-500' : 'bg-blue-500'"
                  :style="{ width: `${progressPercentage}%` }"
                />
              </div>
              <span class="font-mono text-xs tabular-nums text-slate-600 shrink-0">
                {{ progressPercentage }}%
              </span>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>Próximo corte: {{ formatDate(summary?.nextCutoffSyncAt) }}</span>
              <button
                v-if="(summary?.pendingOrdersCount ?? 0) > 0"
                type="button"
                class="font-medium text-slate-700 hover:text-slate-900 underline-offset-2 hover:underline cursor-pointer"
                @click="showPendingOrders = !showPendingOrders"
              >
                {{ pendingToggleLabel }}
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="showPendingOrders && summary && summary.pendingOrders.length > 0"
          class="overflow-x-auto"
        >
          <table class="w-full min-w-[680px] text-left text-xs">
            <thead class="border-b border-slate-200 text-slate-500">
              <tr>
                <th class="py-2 pr-3 font-medium">Folio</th>
                <th class="py-2 px-3 font-medium">Técnico</th>
                <th class="py-2 px-3 font-medium">Cliente</th>
                <th class="py-2 px-3 font-medium">Fecha</th>
                <th class="py-2 pl-3 text-right font-medium">Monto sin IVA</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="item in summary.pendingOrders" :key="item.orderId">
                <td class="py-2 pr-3 font-mono font-semibold">
                  <router-link
                    :to="`/orders/${item.orderId}`"
                    class="text-blue-700 hover:underline"
                  >
                    {{ item.folio }}
                  </router-link>
                </td>
                <td class="py-2 px-3 text-slate-800">
                  {{ item.technicianName }}
                  <span class="text-slate-400">
                    ({{ item.technicianInvoice || 'Sin especificar' }})
                  </span>
                </td>
                <td class="py-2 px-3 text-slate-600">{{ item.clientName }}</td>
                <td class="py-2 px-3 text-slate-500">{{ formatDate(item.completedAt) }}</td>
                <td class="py-2 pl-3 text-right font-mono font-medium text-slate-800 tabular-nums">
                  {{ formatMxn(item.amount) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div>
          <h3 class="mb-2 text-xs font-semibold text-slate-700">Historial</h3>
          <n-empty
            v-if="!batchesQuery.isPending.value && batches.length === 0"
            size="small"
            description="Aún no se han generado cuentas consolidadas."
          />
          <div v-else class="overflow-x-auto">
            <table class="w-full min-w-[740px] text-left text-xs">
              <thead class="border-b border-slate-200 text-slate-500">
                <tr>
                  <th class="py-2 pr-3 font-medium">Lote</th>
                  <th class="py-2 px-3 font-medium">Tipo</th>
                  <th class="py-2 px-3 text-center font-medium">Órdenes</th>
                  <th class="py-2 px-3 text-right font-medium">Total sin IVA</th>
                  <th class="py-2 px-3 font-medium">Estado</th>
                  <th class="py-2 px-3 font-medium">Fecha</th>
                  <th class="py-2 pl-3 text-right font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr v-for="batch in batches" :key="batch.id">
                  <td class="py-2.5 pr-3 font-mono font-semibold text-slate-800">
                    {{ batch.batchCode }}
                  </td>
                  <td class="py-2.5 px-3 text-slate-700">
                    {{ triggerLabel(batch.triggerType) }}
                  </td>
                  <td class="py-2.5 px-3 text-center text-slate-600 tabular-nums">
                    {{ batch.ordersCount }}
                  </td>
                  <td class="py-2.5 px-3 text-right font-mono font-semibold text-slate-800 tabular-nums">
                    {{ formatMxn(batch.totalAmount) }}
                  </td>
                  <td class="py-2.5 px-3">
                    <span
                      class="inline-flex items-center gap-1.5"
                      :class="emailStatusStyle(batch.emailStatus).text"
                    >
                      <span
                        v-if="emailStatusStyle(batch.emailStatus).dot"
                        class="h-1.5 w-1.5 rounded-full shrink-0"
                        :class="emailStatusStyle(batch.emailStatus).dot"
                        aria-hidden="true"
                      />
                      {{ emailStatusStyle(batch.emailStatus).label }}
                    </span>
                  </td>
                  <td class="py-2.5 px-3 text-slate-500">
                    {{ formatDate(batch.sentAt ?? batch.createdAt) }}
                  </td>
                  <td class="py-2.5 pl-3 text-right">
                    <div class="inline-flex items-center gap-1">
                      <n-button
                        size="tiny"
                        quaternary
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
