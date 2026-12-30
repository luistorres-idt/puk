<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import {
  NAlert,
  NButton,
  NFormItem,
  NInput,
  NInputNumber,
  NModal,
  NSpin,
  NTag,
  useMessage,
} from 'naive-ui';
import type { TechnicianInvoiceContext, ValidateTechnicianInvoice } from '@puk/contracts';
import { releasePrivateFileUrl } from '@/modules/service-execution';
import { extractApiErrorMessage } from '@/shared/http/client.js';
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
      return { dot: 'bg-slate-400', text: 'text-slate-600', label: 'Sin QR del SAT' };
  }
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

function downloadPdf(): void {
  if (!pdfUrl.value) return;
  const anchor = document.createElement('a');
  anchor.href = pdfUrl.value;
  anchor.download = pdfFileName.value;
  anchor.click();
}

function fieldDiff(confirmed: number | null, expectedRaw: string | undefined): string | null {
  if (confirmed === null || !expectedRaw) return null;
  const diff = Math.round((confirmed - Number(expectedRaw)) * 100) / 100;
  return diff.toFixed(2);
}

const subtotalDiff = computed(() => fieldDiff(form.subtotal, expected.value?.subtotal));
const ivaDiff = computed(() => fieldDiff(form.iva, expected.value?.ivaAmount));
const totalDiff = computed(() => fieldDiff(form.total, expected.value?.totalWithIva));
const allMatchPreview = computed(
  () =>
    subtotalDiff.value === '0.00' &&
    ivaDiff.value === '0.00' &&
    totalDiff.value === '0.00' &&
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
    :title="`Revisión de factura de técnico · Orden ${context.orderFolio}`"
    class="max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-6xl overflow-y-auto"
    @update:show="(val) => emit('update:show', val)"
  >
    <div v-if="invoice" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <!-- Left: PDF preview -->
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-slate-600 truncate">{{ invoice.fileName }}</span>
          <n-button size="tiny" secondary :disabled="!pdfUrl" @click="downloadPdf">
            Descargar PDF
          </n-button>
        </div>
        <n-spin :show="loadingPdf">
          <n-alert v-if="pdfError" type="error" class="mb-2">{{ pdfError }}</n-alert>
          <iframe
            v-if="pdfUrl"
            :src="pdfUrl"
            title="Vista previa de factura PDF"
            class="h-[62vh] w-full rounded border border-slate-200 bg-slate-50"
          />
          <div
            v-else-if="!loadingPdf && !pdfError"
            class="grid h-[62vh] place-items-center rounded border border-dashed border-slate-300 text-xs text-slate-500"
          >
            Sin vista previa disponible.
          </div>
        </n-spin>
      </div>

      <!-- Right: Extracted data + strict comparison -->
      <div class="space-y-3">
        <n-alert v-if="invoice.emailStatus === 'SENT'" type="success" title="Factura enviada">
          Enviada a {{ invoice.sentToEmail }}
          <span v-if="invoice.sentAt">
            el {{ new Date(invoice.sentAt).toLocaleString() }}
          </span>
          . El registro y los precios de la orden están bloqueados en solo lectura.
        </n-alert>

        <n-alert
          v-else-if="context.isPricingStale"
          type="warning"
          title="Precio de la orden modificado"
        >
          El importe de la orden cambió después de la última validación. Verifica y valida
          nuevamente antes de enviar.
        </n-alert>

        <n-alert
          v-if="invoice.extractionStatus === 'EXTRACTED'"
          type="info"
          title="Lectura automática completada"
        >
          Los importes se pre-llenaron desde el texto del PDF. Verifícalos visualmente contra el
          documento antes de validar.
        </n-alert>
        <n-alert
          v-else-if="invoice.extractionStatus === 'PARTIAL'"
          type="warning"
          title="Lectura automática parcial"
        >
          Solo se detectaron algunos datos en el PDF. Completa y verifica los campos faltantes.
        </n-alert>
        <n-alert v-else type="warning" title="PDF sin texto seleccionable">
          El documento parece escaneado o no contiene texto legible. Captura los importes
          manualmente viendo el PDF al lado.
        </n-alert>

        <div
          v-if="expected"
          class="rounded border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5"
        >
          <div class="flex items-center justify-between">
            <strong class="text-slate-700">Comparativo exacto contra la orden (MXN)</strong>
            <n-tag size="tiny" :type="allMatchPreview ? 'success' : 'warning'">
              {{ allMatchPreview ? 'Coincide exacto' : 'Pendiente / Con diferencia' }}
            </n-tag>
          </div>
          <div class="grid grid-cols-3 gap-2 pt-1 text-[11px] font-medium text-slate-500">
            <span>Concepto</span>
            <span class="text-right">Esperado</span>
            <span class="text-right">Diferencia</span>
          </div>
          <div class="grid grid-cols-3 gap-2 text-slate-700">
            <span>Subtotal orden</span>
            <span class="text-right font-mono">${{ expected.subtotal }}</span>
            <span
              class="text-right font-mono"
              :class="subtotalDiff === '0.00' ? 'text-green-700' : 'text-amber-700'"
            >
              {{ subtotalDiff !== null ? `$${subtotalDiff}` : '—' }}
            </span>
          </div>
          <div class="grid grid-cols-3 gap-2 text-slate-700">
            <span>IVA (16%)</span>
            <span class="text-right font-mono">${{ expected.ivaAmount }}</span>
            <span
              class="text-right font-mono"
              :class="ivaDiff === '0.00' ? 'text-green-700' : 'text-amber-700'"
            >
              {{ ivaDiff !== null ? `$${ivaDiff}` : '—' }}
            </span>
          </div>
          <div class="grid grid-cols-3 gap-2 font-semibold text-slate-800 border-t border-slate-200 pt-1">
            <span>Total con IVA</span>
            <span class="text-right font-mono">${{ expected.totalWithIva }}</span>
            <span
              class="text-right font-mono"
              :class="totalDiff === '0.00' ? 'text-green-700' : 'text-amber-700'"
            >
              {{ totalDiff !== null ? `$${totalDiff}` : '—' }}
            </span>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <n-form-item label="Folio de factura (opcional)" class="sm:col-span-2" :show-feedback="false">
            <n-input
              v-model:value="form.invoiceFolio"
              :disabled="isReadOnly"
              placeholder="Ej. FAC-1001"
              maxlength="100"
            />
          </n-form-item>

          <n-form-item label="Subtotal en factura (MXN)" :show-feedback="false">
            <n-input-number
              v-model:value="form.subtotal"
              class="w-full"
              :disabled="isReadOnly"
              :min="0"
              :precision="2"
              placeholder="0.00"
            >
              <template #prefix>$</template>
            </n-input-number>
          </n-form-item>

          <n-form-item label="IVA 16% en factura (MXN)" :show-feedback="false">
            <n-input-number
              v-model:value="form.iva"
              class="w-full"
              :disabled="isReadOnly"
              :min="0"
              :precision="2"
              placeholder="0.00"
            >
              <template #prefix>$</template>
            </n-input-number>
          </n-form-item>

          <n-form-item label="Total en factura (MXN)" class="sm:col-span-2" :show-feedback="false">
            <n-input-number
              v-model:value="form.total"
              class="w-full"
              :disabled="isReadOnly"
              :min="0"
              :precision="2"
              placeholder="0.00"
            >
              <template #prefix>$</template>
            </n-input-number>
          </n-form-item>

          <n-form-item label="Notas (opcional)" class="sm:col-span-2" :show-feedback="false">
            <n-input
              v-model:value="form.notes"
              type="textarea"
              :rows="2"
              :disabled="isReadOnly"
              maxlength="1000"
              placeholder="Observaciones de la revisión"
            />
          </n-form-item>
        </div>

        <div
          v-if="invoice"
          class="rounded border border-slate-200 bg-white p-3 text-xs space-y-2"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <strong class="text-slate-700">Verificación SAT (informativa)</strong>
              <span class="inline-flex items-center gap-1.5 font-medium" :class="satStatusMeta.text">
                <span class="h-1.5 w-1.5 rounded-full shrink-0" :class="satStatusMeta.dot" />
                {{ satStatusMeta.label }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <n-button
                v-if="hasSatQrData"
                size="tiny"
                secondary
                :loading="verifyingSat"
                @click="handleVerifySat"
              >
                Reverificar en SAT
              </n-button>
              <a
                href="https://verificacfdi.facturaelectronica.sat.gob.mx"
                target="_blank"
                rel="noopener noreferrer"
                class="text-[11px] text-slate-500 hover:text-indigo-700 underline underline-offset-2"
              >
                Portal SAT ↗
              </a>
            </div>
          </div>

          <div
            v-if="invoice.satUuid || invoice.satIssuerRfc || invoice.satRecipientRfc || invoice.satTotal"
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
              <span class="ml-1 font-mono text-slate-700">${{ invoice.satTotal }} MXN</span>
            </div>
            <div v-if="invoice.satCheckedAt">
              <span class="text-slate-400">Consulta:</span>
              <span class="ml-1 text-slate-600">
                {{ new Date(invoice.satCheckedAt).toLocaleString() }}
              </span>
            </div>
          </div>

          <ul v-if="invoice.satWarnings.length > 0" class="space-y-1 border-t border-slate-100 pt-2">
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
              />
              <span>{{ warning.message }}</span>
            </li>
          </ul>
          <p class="text-[11px] text-slate-400">
            Solo informativo: estas alertas no bloquean validar ni enviar la factura.
          </p>
        </div>

        <n-alert
          v-if="invoice.validationStatus === 'MISMATCH' && invoice.validationNotes"
          type="warning"
          title="Última validación con diferencias"
        >
          <p>{{ invoice.validationNotes }}</p>
          <p class="mt-1 text-xs">
            Puedes enviar esta factura aun con diferencias; al enviarla se notificará al correo de
            discrepancias configurado.
          </p>
        </n-alert>

        <n-alert
          v-else-if="invoice.validationStatus === 'VALIDATED' && !context.isPricingStale"
          type="success"
          title="Montos validados"
        >
          La factura coincide exactamente a 2 decimales con el importe de la orden más 16% de IVA.
        </n-alert>

        <div class="flex justify-end gap-2 pt-2">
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
      </div>
    </div>
  </n-modal>
</template>
