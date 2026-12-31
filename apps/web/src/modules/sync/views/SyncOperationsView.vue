<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { refDebounced } from '@vueuse/core';
import { NAlert, NButton, NCard, NEmpty, NInput, NSelect, NSpin, useMessage } from 'naive-ui';
import type { SyncStatus, UpdateTechnicalReportSyncSchedule } from '@puk/contracts';

import AppLayout from '@/shared/layouts/AppLayout.vue';
import { extractApiErrorMessage } from '@/shared/http/client.js';
import SyncScheduleDrawerLayout from '../components/SyncScheduleDrawerLayout.vue';
import NonInvoicingPayoutPanel from '../components/NonInvoicingPayoutPanel.vue';
import {
  dispatchTechnicianReports,
  fetchSyncOperations,
  fetchSyncSchedule,
  retrySyncOperation,
  updateSyncSchedule,
} from '../api.js';

const message = useMessage();
const queryClient = useQueryClient();
const searchInput = ref('');
const debouncedSearch = refDebounced(searchInput, 250);
const filters = reactive({
  operationType: 'SHEET_TECHNICAL_REPORT' as string | null,
  page: 1,
  search: '',
  status: null as string | null,
});
watch(debouncedSearch, (val) => {
  filters.search = val;
});
const scheduleForm = reactive<
  UpdateTechnicalReportSyncSchedule & {
    adminRecipientEmail: string | null;
    consolidatedRecipientEmail: string | null;
    discrepancyRecipientEmail: string | null;
    invoiceReminderTime: string;
    nonInvoicingPayoutLimit: number | null;
    nonInvoicingPayoutEnabledFrom: string | null;
  }
>({
  adminRecipientEmail: null,
  consolidatedRecipientEmail: null,
  cutoffWeekday: 2,
  discrepancyRecipientEmail: null,
  invoiceReminderTime: '09:00',
  nonInvoicingPayoutEnabledFrom: null,
  nonInvoicingPayoutLimit: 5000,
  syncTime: '17:00',
  syncWeekday: 3,
  timeZone: 'America/Hermosillo',
});
const weekdays = [
  { label: 'Domingo', value: 0 },
  { label: 'Lunes', value: 1 },
  { label: 'Martes', value: 2 },
  { label: 'Miércoles', value: 3 },
  { label: 'Jueves', value: 4 },
  { label: 'Viernes', value: 5 },
  { label: 'Sábado', value: 6 },
];
const supportedTimeZones =
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
const timeZoneOptions = computed(() =>
  Array.from(
    new Set(['UTC', 'America/Hermosillo', scheduleForm.timeZone, ...supportedTimeZones]),
  ).map((value) => ({ label: value.replaceAll('_', ' '), value })),
);
const statusOptions = [
  { label: 'Todos', value: '' },
  { label: 'Programadas / pendientes', value: 'PENDING' },
  { label: 'Procesando', value: 'PROCESSING' },
  { label: 'Sincronizadas', value: 'SYNCED' },
  { label: 'Fallidas', value: 'FAILED' },
  { label: 'Sustituidas', value: 'SUPERSEDED' },
];
const typeOptions = [
  { label: 'Todos los tipos', value: '' },
  { label: 'Reporte técnico', value: 'SHEET_TECHNICAL_REPORT' },
  { label: 'Equipos', value: 'SHEET_EQUIPMENT_ASSIGNMENT' },
];

const operationsQuery = useQuery({
  queryKey: ['sync-operations', filters],
  queryFn: () =>
    fetchSyncOperations({
      ...(filters.operationType ? { operationType: filters.operationType } : {}),
      page: filters.page,
      pageSize: 25,
      ...(filters.search.trim() ? { search: filters.search.trim() } : {}),
      ...(filters.status ? { status: filters.status } : {}),
    }),
  refetchInterval: 10_000,
});
const scheduleQuery = useQuery({ queryKey: ['sync-schedule'], queryFn: fetchSyncSchedule });

watch(
  () => scheduleQuery.data.value,
  (schedule) => {
    if (!schedule) return;
    Object.assign(scheduleForm, {
      adminRecipientEmail: schedule.adminRecipientEmail ?? null,
      consolidatedRecipientEmail: schedule.consolidatedRecipientEmail ?? null,
      cutoffWeekday: schedule.cutoffWeekday,
      discrepancyRecipientEmail: schedule.discrepancyRecipientEmail ?? null,
      invoiceReminderTime: schedule.invoiceReminderTime ?? '09:00',
      nonInvoicingPayoutEnabledFrom: schedule.nonInvoicingPayoutEnabledFrom ?? null,
      nonInvoicingPayoutLimit:
        schedule.nonInvoicingPayoutLimit === undefined ? 5000 : schedule.nonInvoicingPayoutLimit,
      syncTime: schedule.syncTime,
      syncWeekday: schedule.syncWeekday,
      timeZone: schedule.timeZone,
    });
  },
  { immediate: true },
);
watch(
  () => [filters.search, filters.status, filters.operationType],
  () => {
    filters.page = 1;
  },
);

const saveSchedule = useMutation({
  mutationFn: (payload: typeof scheduleForm) => {
    Object.assign(scheduleForm, payload);
    return updateSyncSchedule({ ...payload });
  },
  onSuccess: async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['sync-schedule'] }),
      queryClient.invalidateQueries({ queryKey: ['sync-operations'] }),
      queryClient.invalidateQueries({ queryKey: ['non-invoicing-payout-summary'] }),
      queryClient.invalidateQueries({ queryKey: ['non-invoicing-payout-batches'] }),
    ]);
    message.success('Horario de sincronización actualizado.');
  },
  onError: (error) => message.error(extractApiErrorMessage(error, 'No se pudo guardar el horario')),
});
const retryOperation = useMutation({
  mutationFn: retrySyncOperation,
  onSuccess: async () => {
    await queryClient.invalidateQueries({ queryKey: ['sync-operations'] });
    message.success('La operación se envió a sincronización inmediata.');
  },
  onError: (error) => message.error(extractApiErrorMessage(error, 'No se pudo reintentar')),
});
const dispatchReports = useMutation({
  mutationFn: dispatchTechnicianReports,
  onSuccess: (data) => {
    if (data.status === 'NO_ORDERS') {
      message.info('No hay órdenes completadas en la ventana de corte para enviar.');
    } else if (data.status === 'SKIPPED') {
      if (data.reason === 'EMAIL_SENDER_NOT_CONFIGURED') {
        message.warning(
          'Envío omitido: el servicio emisor de correos (Gmail) no está configurado en el servidor.',
        );
      } else {
        message.warning(
          'Envío omitido: verifica que el correo de administración o consolidado esté configurado.',
        );
      }
    } else if (data.status === 'SUCCESS') {
      const recipients = [data.recipient, data.consolidatedRecipient].filter(Boolean).join(', ');
      const countLabel = data.sentCount === 1 ? '1 reporte' : `${data.sentCount} reportes`;
      message.success(
        recipients
          ? `Se enviaron ${countLabel} por correo a ${recipients}.`
          : `Se enviaron ${countLabel} por correo.`,
      );
    } else {
      message.warning(`Enviados: ${data.sentCount}, fallidos: ${data.failedCount}.`);
    }
  },
  onError: (error) =>
    message.error(extractApiErrorMessage(error, 'Ocurrió un error al despachar los reportes')),
});

const result = computed(() => operationsQuery.data.value);
const schedule = computed(() => scheduleQuery.data.value);
const cutoffLabel = computed(
  () =>
    weekdays
      .find((day) => day.value === schedule.value?.cutoffWeekday)
      ?.label.toLocaleLowerCase('es-MX') ?? '',
);
const summaryCards = computed(() => [
  {
    label:
      filters.operationType === 'SHEET_TECHNICAL_REPORT' ? 'Reportes programados' : 'Programadas',
    value: result.value?.summary.PENDING ?? 0,
    color: 'text-amber-700',
  },
  {
    label:
      filters.operationType === 'SHEET_TECHNICAL_REPORT' ? 'Reportes procesando' : 'Procesando',
    value: result.value?.summary.PROCESSING ?? 0,
    color: 'text-blue-700',
  },
  {
    label:
      filters.operationType === 'SHEET_TECHNICAL_REPORT'
        ? 'Reportes sincronizados'
        : 'Sincronizadas',
    value: result.value?.summary.SYNCED ?? 0,
    color: 'text-emerald-700',
  },
  {
    label: filters.operationType === 'SHEET_TECHNICAL_REPORT' ? 'Reportes fallidos' : 'Fallidas',
    value: result.value?.summary.FAILED ?? 0,
    color: 'text-red-700',
  },
]);

function statusLabel(status: SyncStatus, nextAttemptAt: string | null): string {
  if (status === 'PENDING')
    return nextAttemptAt && new Date(nextAttemptAt) > new Date() ? 'Programada' : 'Pendiente';
  if (status === 'SUPERSEDED') return 'Sustituida';
  if (status === 'SYNCED') return 'Sincronizada';
  if (status === 'FAILED') return 'Fallida';
  return 'Procesando';
}
function statusIndicatorStyle(status: SyncStatus): { dot: string | null; text: string } {
  if (status === 'SYNCED') return { dot: null, text: 'text-emerald-700' };
  if (status === 'FAILED') return { dot: 'bg-red-500', text: 'text-red-700 font-medium' };
  if (status === 'PROCESSING') return { dot: 'bg-blue-500', text: 'text-blue-700 font-medium' };
  if (status === 'SUPERSEDED') return { dot: null, text: 'text-slate-400' };
  return { dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
}
function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('es-MX', {
    timeZone: schedule.value?.timeZone ?? 'America/Hermosillo',
  });
}
</script>

<template>
  <app-layout>
    <div data-tour-page="sync" class="space-y-6">
      <div>
        <h1 class="text-2xl font-bold text-slate-900">Sincronización</h1>
        <p class="mt-1 text-sm text-slate-600">
          Programación y seguimiento del reporte técnico. Las operaciones de equipos están
          disponibles desde el filtro de tipo.
        </p>
      </div>

      <sync-schedule-drawer-layout
        :form="scheduleForm"
        :next-sync-label="formatDate(schedule?.nextSyncAt)"
        :cutoff-label="cutoffLabel"
        :weekdays="weekdays"
        :time-zone-options="timeZoneOptions"
        :is-pending="scheduleQuery.isPending.value"
        :is-saving="saveSchedule.isPending.value"
        :is-dispatching="dispatchReports.isPending.value"
        :save-schedule="(payload) => saveSchedule.mutateAsync(payload)"
        @dispatch="dispatchReports.mutate()"
      />

      <non-invoicing-payout-panel :time-zone="schedule?.timeZone" />

      <div data-tour="sync-summary" class="grid grid-cols-2 gap-3 md:grid-cols-4">
        <n-card v-for="card in summaryCards" :key="card.label" size="small"
          ><p class="text-xs text-slate-500">{{ card.label }}</p>
          <p class="text-2xl font-bold" :class="card.color">{{ card.value }}</p></n-card
        >
      </div>

      <n-card>
        <div data-tour="sync-filters" class="mb-4 grid gap-3 md:grid-cols-3">
          <n-input
            v-model:value="searchInput"
            clearable
            placeholder="Buscar folio, cliente o técnico"
          />
          <n-select
            v-model:value="filters.status"
            :options="statusOptions"
            clearable
            placeholder="Estado"
          />
          <n-select
            v-model:value="filters.operationType"
            :options="typeOptions"
            clearable
            placeholder="Tipo"
          />
        </div>
        <div v-if="operationsQuery.isPending.value" class="grid min-h-48 place-items-center">
          <n-spin />
        </div>
        <n-alert v-else-if="operationsQuery.isError.value" type="error"
          >No fue posible cargar las operaciones.</n-alert
        >
        <n-empty
          v-else-if="!result?.operations.length"
          description="No hay operaciones con estos filtros"
        />
        <div v-else class="overflow-x-auto">
          <table class="w-full min-w-[900px] text-left text-sm">
            <thead class="border-b text-xs text-slate-500">
              <tr>
                <th class="p-3">Orden</th>
                <th class="p-3">Tipo</th>
                <th class="p-3">Estado</th>
                <th class="p-3">Programada</th>
                <th class="p-3">Sincronizada</th>
                <th class="p-3">Intentos / error</th>
                <th class="p-3"></th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="operation in result.operations"
                :key="operation.id"
                class="border-b border-slate-100 align-top"
              >
                <td class="p-3">
                  <router-link
                    v-if="operation.orderId"
                    class="font-semibold text-blue-700"
                    :to="`/orders/${operation.orderId}`"
                    >{{ operation.order?.folio ?? 'Orden' }}</router-link
                  >
                  <p class="text-xs text-slate-500">{{ operation.order?.clientNameSnapshot }}</p>
                  <p class="text-xs text-slate-400">
                    {{ operation.order?.technicianNameSnapshot }}
                  </p>
                </td>
                <td class="p-3">
                  {{
                    operation.operationType === 'SHEET_TECHNICAL_REPORT'
                      ? 'Reporte técnico'
                      : 'Equipo'
                  }}
                </td>
                <td class="p-3">
                  <span
                    class="inline-flex items-center gap-1.5 text-xs"
                    :class="statusIndicatorStyle(operation.status).text"
                  >
                    <span
                      v-if="statusIndicatorStyle(operation.status).dot"
                      class="h-1.5 w-1.5 rounded-full shrink-0"
                      :class="statusIndicatorStyle(operation.status).dot"
                      aria-hidden="true"
                    />
                    {{ statusLabel(operation.status, operation.nextAttemptAt) }}
                  </span>
                </td>
                <td class="p-3 text-xs">
                  {{ formatDate(operation.scheduledFor ?? operation.nextAttemptAt) }}
                </td>
                <td class="p-3 text-xs">{{ formatDate(operation.syncedAt) }}</td>
                <td class="max-w-xs p-3 text-xs">
                  <span>{{ operation.attempts }}</span>
                  <p v-if="operation.lastErrorMessage" class="mt-1 text-red-600">
                    {{ operation.lastErrorMessage }}
                  </p>
                </td>
                <td class="p-3">
                  <n-button
                    v-if="operation.status === 'FAILED' || operation.status === 'PENDING'"
                    size="tiny"
                    secondary
                    :loading="retryOperation.isPending.value"
                    @click="retryOperation.mutate(operation.id)"
                    >Sincronizar ahora</n-button
                  >
                </td>
              </tr>
            </tbody>
          </table>
          <div class="mt-4 flex items-center justify-between text-sm text-slate-500">
            <span>{{ result.pagination.total }} operaciones</span>
            <div class="flex gap-2">
              <n-button size="small" :disabled="filters.page <= 1" @click="filters.page--"
                >Anterior</n-button
              ><span class="px-2 py-1"
                >{{ filters.page }} / {{ Math.max(1, result.pagination.totalPages) }}</span
              ><n-button
                size="small"
                :disabled="filters.page >= result.pagination.totalPages"
                @click="filters.page++"
                >Siguiente</n-button
              >
            </div>
          </div>
        </div>
      </n-card>
    </div>
  </app-layout>
</template>
