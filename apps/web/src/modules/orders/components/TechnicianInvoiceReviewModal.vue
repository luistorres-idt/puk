<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import {
  NButton,
  NFormItem,
  NInput,
  NInputNumber,
  NModal,
  NSpin,
  useMessage,
} from 'naive-ui';
import type { TechnicianInvoiceContext, ValidateTechnicianInvoice } from '@puk/contracts';
import { releasePrivateFileUrl } from '@/modules/service-execution';
import { extractApiErrorMessage } from '@/shared/http/client.js';
import { formatDateTimeMx, formatMxn } from '../formatters.js';
import { fetchTechnicianInvoiceFileUrl } from '../technician-invoice.api.js';

const props = defineProps<{
  show: boolean;
  orderId: string;
  context: TechnicianInvoiceContext;
  validating: boolean;
  validateInvoice: (input: ValidateTechnicianInvoice) => Promise<TechnicianInvoiceContext>;
  verifyingSat: boolean;
  verifySat: () => Promise<TechnicianInvoiceContext>;
}>();

const emit = defineEmits<{
  'update:show': [value: boolean];
}>();

const message = useMessage();
const loadingPdf = ref(false);
const pdfError = ref<string | null>(null);
const pdfUrl = ref<string | null>(null);
const pdfFileName = ref('factura-tecnico.pdf');

const form = reactive<{
  invoiceFolio: string;
  subtotal: number | null;
  iva: number | null;
  total: number | null;
  notes: string;
}>({
  invoiceFolio: '',
  subtotal: null,
  iva: null,
  total: null,
  notes: '',
});

const invoice = computed(() => props.context.invoice);
const expected = computed(() => props.context.expectedPricing);
const isReadOnly = computed(() => !props.context.canValidate);
const hasSatQrData = computed(
  () =>
    Boolean(invoice.value?.satUuid) &&
    Boolean(invoice.value?.satIssuerRfc) &&
    Boolean(invoice.value?.satRecipientRfc) &&
    invoice.value?.satTotal !== null,
);
const isSatCollapsed = computed(
  () =>
    invoice.value?.satVerificationStatus === 'NO_QR_DATA' &&
    (invoice.value?.satWarnings.length ?? 0) === 0,
);

const satStatusMeta = computed(() => {
  switch (invoice.value?.satVerificationStatus) {
    case 'VERIFIED_ACTIVE':
      return { dot: 'bg-emerald-500', text: 'text-emerald-700', label: 'Vigente en el SAT' };
    case 'CANCELLED':
      return { dot: 'bg-red-500', text: 'text-red-700', label: 'Cancelada en el SAT' };
    case 'NOT_FOUND':
      return { dot: 'bg-amber-500', text: 'text-amber-700', label: 'No encontrada en el SAT' };
    case 'UNAVAILABLE':
      return { dot: 'bg-slate-400', text: 'text-slate-600', label: 'SAT no disponible' };
    case 'NO_QR_DATA':
    default:
      return { dot: 'bg-slate-400', text: 'text-slate-500', label: 'Sin QR del SAT' };
  }
});

const extractionNote = computed<{ text: string; tone: 'muted' | 'warning' } | null>(() => {
  if (isReadOnly.value || !invoice.value) return null;
  if (invoice.value.extractionStatus === 'EXTRACTED') {
    return {
      text: 'Montos pre-llenados desde el PDF. Verifícalos contra el documento antes de validar.',
      tone: 'muted',
    };
  }
  if (invoice.value.extractionStatus === 'PARTIAL') {
    return {
      text: 'Lectura parcial del PDF: completa y verifica los importes faltantes.',
      tone: 'warning',
    };
  }
  return {
    text: 'PDF sin texto seleccionable. Captura los importes manualmente viendo el documento.',
    tone: 'warning',
  };
});

async function handleVerifySat(): Promise<void> {
  try {
    const updated = await props.verifySat();
    const status = updated.invoice?.satVerificationStatus;
    if (status === 'VERIFIED_ACTIVE') {
      message.success('SAT reporta la factura como Vigente.');
    } else if (status === 'CANCELLED') {
      message.warning('Advertencia: el SAT reporta la factura como Cancelada.');
    } else if (status === 'NOT_FOUND') {
      message.warning('El SAT no encontró este comprobante todavía.');
    } else {
      message.info('No fue posible confirmar el estatus con el SAT.');
    }
  } catch (err) {
    message.error(extractApiErrorMessage(err, 'No fue posible consultar el SAT.'));
  }
}

function parseNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function hydrateForm(): void {
  const current = invoice.value;
  if (!current) return;
  const hasConfirmed =
    current.confirmedSubtotal !== null &&
    current.confirmedIva !== null &&
    current.confirmedTotal !== null;

  form.invoiceFolio = current.invoiceFolio ?? current.extractedFolio ?? '';
  form.subtotal = parseNumber(hasConfirmed ? current.confirmedSubtotal : current.extractedSubtotal);
  form.iva = parseNumber(hasConfirmed ? current.confirmedIva : current.extractedIva);
  form.total = parseNumber(hasConfirmed ? current.confirmedTotal : current.extractedTotal);
  form.notes = '';
}

function revokePdf(): void {
  if (pdfUrl.value) {
    releasePrivateFileUrl(pdfUrl.value);
    pdfUrl.value = null;
  }
}

async function loadPdf(): Promise<void> {
  if (!invoice.value) return;
  revokePdf();
  loadingPdf.value = true;
  pdfError.value = null;
  try {
    const file = await fetchTechnicianInvoiceFileUrl(props.orderId, invoice.value.fileName);
    pdfUrl.value = file.url;
    pdfFileName.value = file.fileName;
  } catch (err) {
    pdfError.value = extractApiErrorMessage(err, 'No fue posible cargar la vista previa del PDF.');
  } finally {
    loadingPdf.value = false;
  }
}

function openPdfInTab(): void {
  if (!pdfUrl.value) return;
  window.open(pdfUrl.value, '_blank', 'noopener,noreferrer');
}

function downloadPdf(): void {
  if (!pdfUrl.value) return;
  const anchor = document.createElement('a');
  anchor.href = pdfUrl.value;
  anchor.download = pdfFileName.value;
  anchor.click();
}

function fieldDiff(confirmed: number | null, expectedRaw: string | undefined): number | null {
  if (confirmed === null || !expectedRaw) return null;
  return Math.round((confirmed - Number(expectedRaw)) * 100) / 100;
}

function formatDiff(diff: number | null): string {
  if (diff === null) return '—';
  if (diff === 0) return formatMxn(0);
  return `${diff > 0 ? '+' : '-'}${formatMxn(Math.abs(diff))}`;
}

const subtotalDiff = computed(() => fieldDiff(form.subtotal, expected.value?.subtotal));
const ivaDiff = computed(() => fieldDiff(form.iva, expected.value?.ivaAmount));
const totalDiff = computed(() => fieldDiff(form.total, expected.value?.totalWithIva));
const allMatchPreview = computed(
  () =>
    subtotalDiff.value === 0 &&
    ivaDiff.value === 0 &&
    totalDiff.value === 0 &&
    form.subtotal !== null &&
    form.iva !== null &&
    form.total !== null &&
    Math.round((form.subtotal + form.iva - form.total) * 100) === 0,
);

const canSubmitValidation = computed(
  () =>
    !isReadOnly.value &&
    form.subtotal !== null &&
    form.iva !== null &&
    form.total !== null,
);

const ledgerRows = computed(() => [
  {
    key: 'subtotal' as const,
    label: 'Subtotal',
    expected: expected.value?.subtotal,
    diff: subtotalDiff.value,
    bold: false,
  },
  {
    key: 'iva' as const,
    label: 'IVA (16%)',
    expected: expected.value?.ivaAmount,
    diff: ivaDiff.value,
    bold: false,
  },
  {
    key: 'total' as const,
    label: 'Total con IVA',
    expected: expected.value?.totalWithIva,
    diff: totalDiff.value,
    bold: true,
  },
]);

async function handleValidate(): Promise<void> {
  if (form.subtotal === null || form.iva === null || form.total === null) return;
  try {
    const updated = await props.validateInvoice({
      subtotal: form.subtotal,
      iva: form.iva,
      total: form.total,
      invoiceFolio: form.invoiceFolio.trim() || null,
      notes: form.notes.trim() || null,
    });
    if (updated.invoice?.validationStatus === 'VALIDATED') {
      message.success('Factura validada con coincidencia exacta.');
    } else {
      message.warning('Se detectaron diferencias respecto al importe de la orden.');
    }
  } catch (err) {
    message.error(extractApiErrorMessage(err, 'No fue posible validar la factura.'));
  }
}

watch(
  () => [props.show, invoice.value?.checksum] as const,
  ([visible]) => {
    if (visible) {
      hydrateForm();
      void loadPdf();
    } else {
      revokePdf();
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  revokePdf();
});
</script>

<template>
  <n-modal
    :show="show"
    preset="card"
    :title="`Factura de técnico · Orden ${context.orderFolio}`"
    class="w-[calc(100vw-2rem)] max-w-6xl"
    :segmented="{ content: true, footer: true }"
    :content-style="{ maxHeight: 'calc(100vh - 11rem)', overflowY: 'auto' }"
    @update:show="(val) => emit('update:show', val)"
  >
    <div v-if="invoice" class="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <!-- Left: PDF preview -->
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-slate-600 truncate">{{ invoice.fileName }}</span>
          <div class="flex items-center gap-1 shrink-0">
            <n-button size="tiny" quaternary :disabled="!pdfUrl" @click="openPdfInTab">
              Abrir en pestaña
            </n-button>
            <n-button size="tiny" quaternary :disabled="!pdfUrl" @click="downloadPdf">
              Descargar PDF
            </n-button>
          </div>
        </div>
        <n-spin :show="loadingPdf">
          <p v-if="pdfError" class="mb-2 border-l-2 border-red-500 pl-2.5 text-xs text-red-700">
            {{ pdfError }}
          </p>
          <iframe
            v-if="pdfUrl"
            :src="pdfUrl"
            title="Vista previa de factura PDF"
            class="h-[60vh] w-full rounded border border-slate-200 bg-slate-50"
          />
          <div
            v-else-if="!loadingPdf && !pdfError"
            class="grid h-[60vh] place-items-center rounded border border-dashed border-slate-300 text-xs text-slate-500"
          >
            Sin vista previa disponible.
          </div>
        </n-spin>
      </div>

      <!-- Right: Unified ledger + metadata -->
      <div class="space-y-4">
        <p v-if="invoice.emailStatus === 'SENT'" class="text-xs text-slate-500">
          Enviada a <strong class="text-slate-700">{{ invoice.sentToEmail }}</strong>
          <template v-if="invoice.sentAt"> · {{ formatDateTimeMx(invoice.sentAt) }}</template>
          · Solo lectura
        </p>

        <p
          v-else-if="context.isPricingStale"
          class="border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
        >
          El importe de la orden cambió después de la última validación. Verifica y valida
          nuevamente antes de enviar.
        </p>

        <p
          v-if="extractionNote"
          class="text-xs"
          :class="
            extractionNote.tone === 'warning'
              ? 'border-l-2 border-amber-500 pl-2.5 text-amber-700'
              : 'text-slate-500'
          "
        >
          {{ extractionNote.text }}
        </p>

        <!-- Unified 4-column comparison ledger -->
        <div v-if="expected" class="space-y-2">
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="font-semibold text-slate-800">Comparativo contra la orden (MXN)</span>
            <span
              class="inline-flex items-center gap-1.5 font-medium"
              :class="allMatchPreview ? 'text-emerald-700' : 'text-amber-700'"
            >
              <span
                class="h-1.5 w-1.5 rounded-full shrink-0"
                :class="allMatchPreview ? 'bg-emerald-500' : 'bg-amber-500'"
                aria-hidden="true"
              />
              {{ allMatchPreview ? 'Coincide exacto' : 'Con diferencia' }}
            </span>
          </div>

          <div class="border-y border-slate-200 divide-y divide-slate-100 text-xs">
            <div
              class="grid grid-cols-[1fr_5.5rem_7.5rem_5.5rem] items-center gap-2 py-2 text-[11px] font-medium text-slate-500"
            >
              <span>Concepto</span>
              <span class="text-right">Esperado</span>
              <span class="text-right">En factura</span>
              <span class="text-right">Dif.</span>
            </div>

            <div
              v-for="row in ledgerRows"
              :key="row.key"
              class="grid grid-cols-[1fr_5.5rem_7.5rem_5.5rem] items-center gap-2 py-2"
              :class="row.bold ? 'font-semibold text-slate-900' : 'text-slate-700'"
            >
              <span>{{ row.label }}</span>
              <span class="text-right font-mono tabular-nums">{{ formatMxn(row.expected) }}</span>
              <n-input-number
                v-model:value="form[row.key]"
                size="small"
                class="w-full font-mono"
                :show-button="false"
                :disabled="isReadOnly"
                :min="0"
                :precision="2"
                placeholder="0.00"
              >
                <template #prefix>$</template>
              </n-input-number>
              <span
                class="text-right font-mono tabular-nums"
                :class="
                  row.diff === null
                    ? 'text-slate-400'
                    : row.diff === 0
                      ? 'text-emerald-700'
                      : 'text-red-700'
                "
              >
                {{ formatDiff(row.diff) }}
              </span>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <n-form-item label="Folio (opcional)" :show-feedback="false">
            <n-input
              v-model:value="form.invoiceFolio"
              :disabled="isReadOnly"
              placeholder="Ej. FAC-1001"
              maxlength="100"
            />
          </n-form-item>

          <n-form-item label="Notas (opcional)" :show-feedback="false">
            <n-input
              v-model:value="form.notes"
              type="textarea"
              :autosize="{ minRows: 1, maxRows: 3 }"
              :disabled="isReadOnly"
              maxlength="1000"
              placeholder="Observaciones de revisión"
            />
          </n-form-item>
        </div>

        <p
          v-if="invoice.validationStatus === 'MISMATCH' && invoice.validationNotes"
          class="border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
        >
          {{ invoice.validationNotes }} — Puedes enviarla; se notificará al correo de discrepancias
          configurado.
        </p>

        <!-- SAT Verification (collapsed to 1 line when NO_QR_DATA without warnings) -->
        <div class="border-t border-slate-200 pt-3 text-xs space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="font-semibold text-slate-700">Verificación SAT</span>
              <span class="inline-flex items-center gap-1.5" :class="satStatusMeta.text">
                <span
                  v-if="!isSatCollapsed"
                  class="h-1.5 w-1.5 rounded-full shrink-0"
                  :class="satStatusMeta.dot"
                  aria-hidden="true"
                />
                {{ isSatCollapsed ? 'Sin QR' : satStatusMeta.label }}
              </span>
            </div>
            <div class="flex items-center gap-2">
              <n-button
                v-if="hasSatQrData"
                size="tiny"
                quaternary
                :loading="verifyingSat"
                @click="handleVerifySat"
              >
                Reverificar
              </n-button>
              <a
                href="https://verificacfdi.facturaelectronica.sat.gob.mx"
                target="_blank"
                rel="noopener noreferrer"
                class="text-[11px] text-slate-500 hover:text-blue-700 underline underline-offset-2"
              >
                Portal SAT ↗
              </a>
            </div>
          </div>

          <template v-if="!isSatCollapsed">
            <div
              v-if="
                invoice.satUuid ||
                invoice.satIssuerRfc ||
                invoice.satRecipientRfc ||
                invoice.satTotal
              "
              class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600"
            >
              <div v-if="invoice.satUuid" class="sm:col-span-2 truncate">
                <span class="text-slate-400">UUID:</span>
                <span class="ml-1 font-mono text-slate-700">{{ invoice.satUuid }}</span>
              </div>
              <div v-if="invoice.satIssuerRfc">
                <span class="text-slate-400">RFC emisor:</span>
                <span class="ml-1 font-mono text-slate-700">{{ invoice.satIssuerRfc }}</span>
              </div>
              <div v-if="invoice.satRecipientRfc">
                <span class="text-slate-400">RFC receptor:</span>
                <span class="ml-1 font-mono text-slate-700">{{ invoice.satRecipientRfc }}</span>
              </div>
              <div v-if="invoice.satTotal">
                <span class="text-slate-400">Total QR:</span>
                <span class="ml-1 font-mono text-slate-700"
                  >{{ formatMxn(invoice.satTotal) }} MXN</span
                >
              </div>
              <div v-if="invoice.satCheckedAt">
                <span class="text-slate-400">Consulta:</span>
                <span class="ml-1 text-slate-600">
                  {{ formatDateTimeMx(invoice.satCheckedAt) }}
                </span>
              </div>
            </div>

            <ul v-if="invoice.satWarnings.length > 0" class="space-y-1 pt-1">
              <li
                v-for="warning in invoice.satWarnings"
                :key="warning.code"
                class="flex items-start gap-2 text-[11px]"
                :class="
                  warning.severity === 'error'
                    ? 'text-red-700'
                    : warning.severity === 'warning'
                      ? 'text-amber-700'
                      : 'text-slate-500'
                "
              >
                <span
                  class="mt-1.5 h-1.5 w-1.5 rounded-full shrink-0"
                  :class="
                    warning.severity === 'error'
                      ? 'bg-red-500'
                      : warning.severity === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-slate-400'
                  "
                  aria-hidden="true"
                />
                <span>{{ warning.message }}</span>
              </li>
            </ul>
            <p class="text-[11px] text-slate-400">
              Solo informativo: no bloquea validar ni enviar la factura.
            </p>
          </template>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <n-button @click="emit('update:show', false)">Cerrar</n-button>
        <n-button
          v-if="!isReadOnly"
          type="primary"
          :loading="validating"
          :disabled="!canSubmitValidation"
          @click="handleValidate"
        >
          Validar montos
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
