<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  NButton,
  NCard,
  NDatePicker,
  NDrawer,
  NDrawerContent,
  NInput,
  NInputNumber,
  NPopconfirm,
  NSelect,
  NSpin,
  NTimePicker,
} from 'naive-ui';
import type { UpdateTechnicalReportSyncSchedule } from '@puk/contracts';

type ScheduleFormState = UpdateTechnicalReportSyncSchedule & {
  adminRecipientEmail: string | null;
  consolidatedRecipientEmail: string | null;
  discrepancyRecipientEmail: string | null;
  invoiceReminderTime: string;
  nonInvoicingPayoutLimit: number | null;
  nonInvoicingPayoutEnabledFrom: string | null;
};

const props = defineProps<{
  form: ScheduleFormState;
  nextSyncLabel: string;
  cutoffLabel: string;
  weekdays: ReadonlyArray<{ label: string; value: number }>;
  timeZoneOptions: ReadonlyArray<{ label: string; value: string }>;
  isPending: boolean;
  isSaving: boolean;
  isDispatching: boolean;
  saveSchedule: (payload: ScheduleFormState) => Promise<unknown>;
}>();

const emit = defineEmits<{
  dispatch: [];
}>();

const drawerOpen = ref(false);
const draft = reactive<ScheduleFormState>({ ...props.form });

watch(
  () => props.form,
  (next) => {
    Object.assign(draft, next);
  },
  { deep: true, immediate: true },
);

const enabledFromTimestamp = computed<number | null>({
  get: () => {
    if (!draft.nonInvoicingPayoutEnabledFrom) return null;
    const ms = Date.parse(draft.nonInvoicingPayoutEnabledFrom);
    return Number.isFinite(ms) ? ms : null;
  },
  set: (value) => {
    draft.nonInvoicingPayoutEnabledFrom = value === null ? null : new Date(value).toISOString();
  },
});

const hasReportRecipients = computed(() =>
  Boolean(props.form.adminRecipientEmail?.trim() || props.form.consolidatedRecipientEmail?.trim()),
);

const activeRecipientsCount = computed(() => {
  let count = 0;
  if (props.form.adminRecipientEmail?.trim()) count += 1;
  if (props.form.consolidatedRecipientEmail?.trim()) count += 1;
  if (props.form.discrepancyRecipientEmail?.trim()) count += 1;
  return count;
});

const recipientsStatusLabel = computed(() => {
  if (activeRecipientsCount.value === 0) return 'Sin destinatarios';
  return activeRecipientsCount.value === 1
    ? '1 destinatario activo'
    : `${activeRecipientsCount.value} destinatarios activos`;
});

function openDrawer(): void {
  Object.assign(draft, props.form);
  drawerOpen.value = true;
}

async function handleSave(): Promise<void> {
  try {
    await props.saveSchedule({ ...draft });
    drawerOpen.value = false;
  } catch {
    // Error toast is handled by the parent mutation; keep the drawer open so edits are not lost.
  }
}
</script>

<template>
  <div>
    <n-card data-tour="sync-schedule" size="small">
      <div v-if="isPending" class="grid min-h-14 place-items-center">
        <n-spin size="small" />
      </div>
      <div v-else class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2.5">
            <span class="text-sm font-semibold text-slate-800">
              Próximo envío: {{ nextSyncLabel }}
            </span>
            <span
              class="inline-flex items-center gap-1.5 text-xs font-medium"
              :class="activeRecipientsCount > 0 ? 'text-emerald-700' : 'text-amber-700'"
            >
              <span
                class="h-1.5 w-1.5 rounded-full shrink-0"
                :class="activeRecipientsCount > 0 ? 'bg-emerald-500' : 'bg-amber-500'"
                aria-hidden="true"
              />
              {{ recipientsStatusLabel }}
            </span>
          </div>
          <p class="text-xs text-slate-500">
            Corte semanal: final del {{ cutoffLabel }} · {{ form.timeZone }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <n-button size="small" secondary @click="openDrawer">
            Configurar horario y correos
          </n-button>
          <n-popconfirm
            positive-text="Confirmar y enviar"
            negative-text="Cancelar"
            @positive-click="emit('dispatch')"
          >
            <template #trigger>
              <n-button
                size="small"
                :type="hasReportRecipients ? 'primary' : 'default'"
                :secondary="!hasReportRecipients"
                :disabled="!hasReportRecipients"
                :loading="isDispatching"
              >
                Enviar reportes ahora
              </n-button>
            </template>
            <span class="block max-w-xs text-xs">
              Se enviarán ahora los reportes Excel semanales de las órdenes completadas en la
              ventana de corte a los destinatarios configurados.
            </span>
          </n-popconfirm>
        </div>
      </div>
    </n-card>

    <n-drawer v-model:show="drawerOpen" :width="440" placement="right">
      <n-drawer-content title="Configuración de envíos y pagos" closable>
        <div class="space-y-5">
          <div>
            <h3 class="mb-3 text-sm font-semibold text-slate-800">Programación de corte</h3>
            <div class="grid gap-3 sm:grid-cols-2">
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">Día de corte</label>
                <n-select v-model:value="draft.cutoffWeekday" :options="[...weekdays]" />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">Día de envío</label>
                <n-select v-model:value="draft.syncWeekday" :options="[...weekdays]" />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">Hora de envío</label>
                <n-time-picker
                  class="w-full"
                  :formatted-value="draft.syncTime"
                  format="HH:mm"
                  value-format="HH:mm"
                  input-readonly
                  @update:formatted-value="(value) => value && (draft.syncTime = value)"
                />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">Zona horaria</label>
                <n-select
                  v-model:value="draft.timeZone"
                  :options="[...timeZoneOptions]"
                  filterable
                />
              </div>
            </div>
          </div>

          <div class="border-t border-slate-200 pt-5">
            <h3 class="mb-3 text-sm font-semibold text-slate-800">Correos y recordatorios</h3>
            <div class="space-y-3">
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">
                  Individual por técnico (Excel, facturas y cuenta consolidada)
                </label>
                <n-input
                  v-model:value="draft.adminRecipientEmail"
                  placeholder="admin@empresa.com"
                  clearable
                />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">
                  Consolidado semanal (Excel)
                </label>
                <n-input
                  v-model:value="draft.consolidatedRecipientEmail"
                  placeholder="reportes@empresa.com"
                  clearable
                />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">
                  Alertas de discrepancias (facturas)
                </label>
                <n-input
                  v-model:value="draft.discrepancyRecipientEmail"
                  placeholder="alertas@empresa.com"
                  clearable
                />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">
                  Hora de recordatorio diario (comprobante de pago)
                </label>
                <n-time-picker
                  class="w-full"
                  :formatted-value="draft.invoiceReminderTime"
                  format="HH:mm"
                  value-format="HH:mm"
                  input-readonly
                  @update:formatted-value="(value) => value && (draft.invoiceReminderTime = value)"
                />
              </div>
            </div>
          </div>

          <div class="border-t border-slate-200 pt-5">
            <h3 class="mb-3 text-sm font-semibold text-slate-800">
              Cuenta consolidada (técnicos sin factura)
            </h3>
            <div class="grid gap-3 sm:grid-cols-2">
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">
                  Límite automático (MXN)
                </label>
                <n-input-number
                  v-model:value="draft.nonInvoicingPayoutLimit"
                  class="w-full"
                  :show-button="false"
                  :min="1"
                  :precision="2"
                  placeholder="5000.00"
                  clearable
                >
                  <template #prefix>$</template>
                </n-input-number>
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-500">
                  Contabilizar desde
                </label>
                <n-date-picker
                  v-model:value="enabledFromTimestamp"
                  type="datetime"
                  class="w-full"
                  clearable
                  placeholder="Desde el inicio"
                />
              </div>
            </div>
          </div>
        </div>

        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <n-button @click="drawerOpen = false">Cancelar</n-button>
            <n-button type="primary" :loading="isSaving" @click="handleSave">
              Guardar cambios
            </n-button>
          </div>
        </template>
      </n-drawer-content>
    </n-drawer>
  </div>
</template>
