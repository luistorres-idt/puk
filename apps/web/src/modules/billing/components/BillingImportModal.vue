<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  BILLING_IMPORT_KIND_LABELS,
  type BillingImportPreview,
} from '@puk/contracts';
import { NAlert, NButton, NModal, NSpin, NTag } from 'naive-ui';

const props = defineProps<{
  show: boolean;
  importing: boolean;
  preview: BillingImportPreview | null;
  error: string | null;
}>();

const emit = defineEmits<{
  'update:show': [value: boolean];
  preview: [file: File];
  apply: [file: File];
  clear: [];
}>();

const selectedFile = ref<File | null>(null);
const dragOver = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

watch(
  () => props.show,
  (visible) => {
    if (!visible) {
      selectedFile.value = null;
      dragOver.value = false;
      emit('clear');
    }
  },
);

const hasChangesToApply = computed(() => {
  const s = props.preview?.summary;
  if (!s) return false;
  return (
    s.clientsToCreate > 0 ||
    s.clientsToUpdate > 0 ||
    s.emailsToAdd > 0 ||
    s.invoicesToCreate > 0 ||
    s.invoicesToUpdate > 0 ||
    s.paymentsToRecord > 0
  );
});

function handleFileSelection(file: File | null | undefined) {
  if (!file) return;
  selectedFile.value = file;
  emit('preview', file);
}

function onInputChange(event: Event) {
  const input = event.target as HTMLInputElement;
  handleFileSelection(input.files?.[0]);
  input.value = '';
}

function onDrop(event: DragEvent) {
  dragOver.value = false;
  handleFileSelection(event.dataTransfer?.files?.[0]);
}

function triggerFilePicker() {
  fileInputRef.value?.click();
}

function confirmImport() {
  if (!selectedFile.value) return;
  emit('apply', selectedFile.value);
}

function formatMoney(amount: number): string {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
  }).format(amount);
}

function actionLabel(action: 'CREATE' | 'UPDATE' | 'PAYMENT'): string {
  if (action === 'CREATE') return 'Nuevo';
  if (action === 'PAYMENT') return 'Pago';
  return 'Completa';
}

function actionTagType(action: 'CREATE' | 'UPDATE' | 'PAYMENT'): 'success' | 'info' | 'warning' {
  if (action === 'CREATE') return 'success';
  if (action === 'PAYMENT') return 'info';
  return 'warning';
}
</script>

<template>
  <NModal
    :show="show"
    preset="card"
    title="Importar desde Excel"
    class="max-w-2xl"
    :mask-closable="!importing"
    @update:show="(val) => emit('update:show', val)"
  >
    <div class="space-y-4">
      <p class="text-sm text-slate-600">
        Sube el catálogo de clientes del ERP o el archivo de cobranza (hojas
        <span class="font-medium text-slate-900">CONTACTO</span> /
        <span class="font-medium text-slate-900">ADEUDO</span>). Primero verás un resumen de
        cambios antes de modificar la base de datos.
      </p>

      <input
        ref="fileInputRef"
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        class="hidden"
        @change="onInputChange"
      />

      <div
        class="cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors"
        :class="
          dragOver
            ? 'border-blue-500 bg-blue-50'
            : 'border-slate-300 bg-slate-50/70 hover:bg-slate-50'
        "
        @click="triggerFilePicker"
        @dragover.prevent="dragOver = true"
        @dragleave.prevent="dragOver = false"
        @drop.prevent="onDrop"
      >
        <p class="text-sm font-medium text-slate-900">
          {{ selectedFile ? selectedFile.name : 'Haz clic o arrastra un archivo .xlsx aquí' }}
        </p>
        <p class="mt-1 text-xs text-slate-500">
          Clientes existentes: solo se completan campos vacíos. Facturas: se registran nuevos pagos
          por folio automáticamente.
        </p>
      </div>

      <NAlert v-if="error" type="error" :show-icon="false">
        {{ error }}
      </NAlert>

      <div v-if="importing && !preview" class="flex items-center justify-center gap-3 py-6">
        <NSpin size="small" />
        <span class="text-sm text-slate-600">Analizando archivo Excel...</span>
      </div>

      <div v-else-if="preview" class="space-y-4">
        <div
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2"
        >
          <div class="flex flex-wrap items-center gap-2">
            <NTag type="info" size="small" :bordered="false">
              {{ BILLING_IMPORT_KIND_LABELS[preview.kind] }}
            </NTag>
            <span class="text-xs text-slate-500">
              Hojas detectadas: {{ preview.sheetsDetected.join(', ') }}
            </span>
          </div>
          <span
            v-if="preview.summary.ignoredPlaceholderEmails > 0"
            class="text-xs text-slate-500"
          >
            {{ preview.summary.ignoredPlaceholderEmails }} correo(s) interno(s) omitido(s)
          </span>
        </div>

        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div class="rounded-lg border border-slate-200 bg-white p-3">
            <p class="text-xs text-slate-500">Clientes nuevos</p>
            <p class="mt-1 text-lg font-semibold text-slate-900">
              {{ preview.summary.clientsToCreate }}
            </p>
          </div>
          <div class="rounded-lg border border-slate-200 bg-white p-3">
            <p class="text-xs text-slate-500">Clientes a completar</p>
            <p class="mt-1 text-lg font-semibold text-slate-900">
              {{ preview.summary.clientsToUpdate }}
            </p>
          </div>
          <div class="rounded-lg border border-slate-200 bg-white p-3">
            <p class="text-xs text-slate-500">Correos nuevos</p>
            <p class="mt-1 text-lg font-semibold text-slate-900">
              {{ preview.summary.emailsToAdd }}
            </p>
          </div>
          <template v-if="preview.kind === 'COLLECTIONS_WORKBOOK'">
            <div class="rounded-lg border border-slate-200 bg-white p-3">
              <p class="text-xs text-slate-500">Facturas nuevas</p>
              <p class="mt-1 text-lg font-semibold text-slate-900">
                {{ preview.summary.invoicesToCreate }}
              </p>
            </div>
            <div class="rounded-lg border border-slate-200 bg-white p-3">
              <p class="text-xs text-slate-500">Facturas actualizadas</p>
              <p class="mt-1 text-lg font-semibold text-slate-900">
                {{ preview.summary.invoicesToUpdate }}
              </p>
            </div>
            <div class="rounded-lg border border-slate-200 bg-white p-3">
              <p class="text-xs text-slate-500">Pagos a registrar</p>
              <p class="mt-1 text-lg font-semibold text-emerald-700">
                {{ preview.summary.paymentsToRecord }}
              </p>
              <p class="text-xs text-slate-500">
                {{ formatMoney(preview.summary.totalPaymentAmountToRecord) }}
              </p>
            </div>
          </template>
        </div>

        <div v-if="preview.sampleChanges.length > 0" class="space-y-2">
          <p class="text-xs font-medium uppercase tracking-wide text-slate-500">
            Muestra de cambios ({{ preview.sampleChanges.length }})
          </p>
          <div
            class="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white"
          >
            <div
              v-for="(item, index) in preview.sampleChanges"
              :key="index"
              class="flex items-center justify-between gap-3 px-3 py-2 text-xs"
            >
              <div class="min-w-0">
                <p class="truncate font-medium text-slate-900">{{ item.label }}</p>
                <p class="truncate text-slate-500">{{ item.detail }}</p>
              </div>
              <NTag :type="actionTagType(item.action)" size="small" :bordered="false">
                {{ actionLabel(item.action) }}
              </NTag>
            </div>
          </div>
        </div>

        <NAlert v-if="preview.warnings.length > 0" type="warning" :show-icon="false">
          <p class="text-xs font-medium">
            Advertencias detectadas ({{ preview.summary.warningsCount }})
          </p>
          <ul class="mt-1 max-h-28 list-disc space-y-0.5 overflow-y-auto pl-4 text-xs">
            <li v-for="(warning, idx) in preview.warnings" :key="idx">{{ warning }}</li>
          </ul>
        </NAlert>

        <NAlert v-if="!hasChangesToApply" type="info" :show-icon="false">
          No hay cambios nuevos por aplicar: todos los registros de este archivo ya están al día.
        </NAlert>
      </div>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <NButton :disabled="importing" @click="emit('update:show', false)">Cancelar</NButton>
        <NButton
          type="primary"
          :loading="importing"
          :disabled="!preview || !selectedFile || !hasChangesToApply"
          @click="confirmImport"
        >
          Confirmar importación
        </NButton>
      </div>
    </template>
  </NModal>
</template>
