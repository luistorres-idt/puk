<script setup lang="ts">
import { NButton, NCard } from 'naive-ui';
import ReportEmailPanel from './ReportEmailPanel.vue';
import type { ServiceOrderReport } from '../api.js';
import { formatDateTimeMx } from '../formatters.js';

defineProps<{
  orderId: string;
  report: ServiceOrderReport | null | undefined;
  reportVersions: ServiceOrderReport[];
  isAdmin: boolean;
  requestPending: boolean;
}>();

const emit = defineEmits<{
  (event: 'generate'): void;
  (event: 'download', version?: number): void;
  (event: 'refresh'): void;
}>();

function reportStatusLabel(status?: string): string {
  return (
    {
      PENDING: 'Pendiente',
      PROCESSING: 'Generando',
      READY: 'Disponible',
      FAILED: 'Falló',
    }[status ?? ''] ?? 'No generado'
  );
}

function reportStatusStyle(status?: string): { dot: string; text: string } {
  switch (status) {
    case 'READY':
      return { dot: 'bg-emerald-500', text: 'text-emerald-700 font-medium' };
    case 'FAILED':
      return { dot: 'bg-red-500', text: 'text-red-700 font-medium' };
    case 'PENDING':
    case 'PROCESSING':
      return { dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
    default:
      return { dot: 'bg-slate-400', text: 'text-slate-600 font-medium' };
  }
}
</script>

<template>
  <!-- Service order PDF report -->
  <n-card size="small">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-2.5">
          <h3 class="font-semibold text-slate-800 text-sm">Reporte de orden de servicio</h3>
          <span
            class="inline-flex items-center gap-1.5 text-xs"
            :class="reportStatusStyle(report?.status).text"
          >
            <span
              class="h-1.5 w-1.5 rounded-full shrink-0"
              :class="reportStatusStyle(report?.status).dot"
              aria-hidden="true"
            />
            {{ reportStatusLabel(report?.status) }}
          </span>
        </div>
        <p v-if="report?.status === 'READY'" class="text-xs text-slate-500 mt-1">
          Versión {{ report.version }}
          <template v-if="report.generatedAt">
            · Generado {{ formatDateTimeMx(report.generatedAt) }}
          </template>
        </p>
        <p v-else-if="report?.status === 'FAILED'" class="text-xs text-red-700 mt-1">
          {{ report.failureReason || 'La generación no pudo completarse.' }}
        </p>
        <p v-else class="text-xs text-slate-500 mt-1">
          El PDF incluye portada, unidades, equipos, checklist, firma y fotografías.
        </p>
      </div>

      <div class="flex flex-wrap gap-2">
        <report-email-panel
          v-if="isAdmin && report?.status === 'READY'"
          :order-id="orderId"
          :report-id="report.id"
          :version="report.version"
        />
        <n-button
          v-if="report?.status === 'READY'"
          type="primary"
          size="small"
          @click="emit('download')"
        >
          Descargar PDF
        </n-button>
        <n-button
          v-if="(!report || report.status === 'FAILED') && isAdmin"
          secondary
          size="small"
          :loading="requestPending"
          @click="emit('generate')"
        >
          {{ report?.status === 'FAILED' ? 'Reintentar' : 'Generar reporte' }}
        </n-button>
        <n-button
          v-if="report?.status === 'PENDING' || report?.status === 'PROCESSING'"
          size="small"
          secondary
          @click="emit('refresh')"
        >
          Actualizar
        </n-button>
      </div>
    </div>
    <div v-if="reportVersions.length > 1" class="mt-3 border-t border-slate-100 pt-3">
      <p class="text-xs font-semibold text-slate-600 mb-2">Versiones anteriores</p>
      <div class="flex flex-wrap gap-2">
        <n-button
          v-for="previous in reportVersions.filter(
            (item) => item.status === 'READY' && item.version !== report?.version,
          )"
          :key="previous.id"
          size="tiny"
          quaternary
          @click="emit('download', previous.version)"
        >
          Descargar versión {{ previous.version }}
        </n-button>
      </div>
    </div>
  </n-card>
</template>
