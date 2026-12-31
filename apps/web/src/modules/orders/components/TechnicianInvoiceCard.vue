<script setup lang="ts">
import { computed, ref, toRef } from 'vue';
import { NButton, NCard, NInput, NPopconfirm, NSpin, useMessage } from 'naive-ui';
import { extractApiErrorMessage } from '@/shared/http/client.js';
import { formatDateMx, formatDateTimeMx, formatMxn } from '../formatters.js';
import { fetchTechnicianInvoicePaymentReceiptUrl } from '../technician-invoice.api.js';
import { useTechnicianInvoice } from '../useTechnicianInvoice.js';
import TechnicianInvoiceReviewModal from './TechnicianInvoiceReviewModal.vue';

const props = defineProps<{
  orderId: string;
}>();

const emit = defineEmits<{
  sent: [];
}>();

const message = useMessage();
const orderIdRef = toRef(props, 'orderId');
const { contextQuery, upload, validate, verifySat, send, uploadPaymentReceipt } =
  useTechnicianInvoice(orderIdRef);

const fileInputRef = ref<HTMLInputElement | null>(null);
const receiptFileInputRef = ref<HTMLInputElement | null>(null);
const receiptNotes = ref('');
const openingReceipt = ref(false);
const reviewModalOpen = ref(false);

const context = computed(() => contextQuery.data.value ?? null);
const invoice = computed(() => context.value?.invoice ?? null);
const isConsolidated = computed(() => context.value?.paymentMode === 'CONSOLIDATED');
const consolidated = computed(() => context.value?.consolidatedPayout ?? null);
const isSent = computed(() => invoice.value?.emailStatus === 'SENT');
const isPaid = computed(() => invoice.value?.paymentStatus === 'PAID');
const hasDiscrepancy = computed(() => invoice.value?.validationStatus === 'MISMATCH');

const consolidatedTriggerLabel = computed(() => {
  switch (consolidated.value?.triggerType) {
    case 'THRESHOLD_LIMIT':
      return 'Cuenta por límite';
    case 'CUTOFF_SCHEDULE':
      return 'Cuenta de corte';
    case 'MANUAL':
      return 'Cuenta manual';
    default:
      return 'Cuenta consolidada';
  }
});

const consolidatedStatusMeta = computed(() => {
  switch (consolidated.value?.status) {
    case 'SENT':
      return { dot: 'bg-emerald-500', text: 'text-emerald-700 font-medium', label: 'Enviada' };
    case 'FAILED':
      return {
        dot: 'bg-red-500',
        text: 'text-red-700 font-medium',
        label: 'Error al enviar cuenta',
      };
    case 'PENDING':
    case 'BATCH_PENDING':
      return { dot: 'bg-slate-400', text: 'text-slate-600 font-medium', label: 'Cuenta por pagar' };
    case 'EXCLUDED_BY_START_DATE':
      return { dot: 'bg-slate-300', text: 'text-slate-500', label: 'Histórica' };
    default:
      return { dot: 'bg-slate-300', text: 'text-slate-500', label: 'No aplica' };
  }
});

const primarySatWarning = computed(
  () =>
    invoice.value?.satWarnings.find((w) => w.severity === 'error') ??
    invoice.value?.satWarnings.find((w) => w.severity === 'warning') ??
    null,
);

const statusMeta = computed<{
  label: string;
  dot: string;
  text: string;
}>(() => {
  const ctx = context.value;
  if (!ctx || !ctx.eligible) {
    return { label: 'No aplica', dot: 'bg-slate-300', text: 'text-slate-500' };
  }
  const inv = ctx.invoice;
  if (!inv) {
    return { label: 'Sin subir', dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
  }
  if (inv.emailStatus === 'SENT') {
    return inv.paymentStatus === 'PAID'
      ? { label: 'Pagada', dot: 'bg-emerald-500', text: 'text-emerald-700 font-medium' }
      : {
          label: 'Esperando comprobante',
          dot: 'bg-amber-500',
          text: 'text-amber-700 font-medium',
        };
  }
  if (inv.emailStatus === 'FAILED') {
    return { label: 'Error al enviar', dot: 'bg-red-500', text: 'text-red-700 font-medium' };
  }
  if (ctx.isPricingStale) {
    return { label: 'Revalidar', dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
  }
  if (inv.validationStatus === 'VALIDATED') {
    return { label: 'Lista para enviar', dot: 'bg-blue-500', text: 'text-blue-700 font-medium' };
  }
  if (inv.validationStatus === 'MISMATCH') {
    return { label: 'Con diferencias', dot: 'bg-red-500', text: 'text-red-700 font-medium' };
  }
  return { label: 'Por validar', dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
});

const reminderCountLabel = computed(() => {
  const count = invoice.value?.reminderCount ?? 0;
  return count === 1 ? '1 enviado' : `${count} enviados`;
});

const billedTotal = computed(
  () => invoice.value?.confirmedTotal ?? invoice.value?.extractedTotal ?? null,
);

function triggerFilePicker(): void {
  fileInputRef.value?.click();
}

async function handleFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  try {
    await upload.mutateAsync(file);
    message.success('Factura PDF cargada. Revisa y valida los montos.');
    reviewModalOpen.value = true;
  } catch (err) {
    message.error(extractApiErrorMessage(err, 'No fue posible subir la factura PDF.'));
  }
}

async function handleSend(): Promise<void> {
  try {
    const result = await send.mutateAsync();
    if (result.status === 'SENT') {
      if (result.discrepancyAlertStatus === 'SENT') {
        message.warning(
          `Factura enviada a ${result.recipient} y aviso de discrepancia enviado a ${result.discrepancyAlertRecipient}.`,
        );
      } else if (result.discrepancyAlertStatus === 'SKIPPED_NO_RECIPIENT') {
        message.warning(
          `Factura enviada a ${result.recipient}. Configura el correo de discrepancias en Sincronización para recibir alertas.`,
        );
      } else if (result.discrepancyAlertStatus === 'FAILED') {
        message.warning(
          `Factura enviada a ${result.recipient}, pero no se pudo enviar el aviso de discrepancia.`,
        );
      } else {
        message.success(`Factura enviada a ${result.recipient}.`);
      }
      emit('sent');
    } else {
      message.warning(
        'Gmail no confirmó el envío. Revisa la carpeta Enviados antes de reintentar.',
      );
    }
  } catch (err) {
    message.error(extractApiErrorMessage(err, 'No fue posible enviar la factura por correo.'));
  }
}

function triggerReceiptPicker(): void {
  receiptFileInputRef.value?.click();
}

async function handleReceiptFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  try {
    await uploadPaymentReceipt.mutateAsync({ file, notes: receiptNotes.value });
    receiptNotes.value = '';
    message.success(
      'Comprobante de pago registrado. Se detuvieron los recordatorios diarios y el proceso quedó finalizado.',
    );
    emit('sent');
  } catch (err) {
    message.error(extractApiErrorMessage(err, 'No fue posible subir el comprobante de pago.'));
  }
}

async function handleOpenReceipt(): Promise<void> {
  openingReceipt.value = true;
  try {
    const file = await fetchTechnicianInvoicePaymentReceiptUrl(
      props.orderId,
      invoice.value?.paymentReceiptFileName ?? 'comprobante-pago.pdf',
    );
    window.open(file.url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(file.url), 60_000);
  } catch (err) {
    message.error(extractApiErrorMessage(err, 'No fue posible abrir el comprobante de pago.'));
  } finally {
    openingReceipt.value = false;
  }
}
</script>

<template>
  <n-card size="small">
    <n-spin :show="contextQuery.isPending.value">
      <template v-if="isConsolidated && consolidated">
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2.5">
              <h3 class="font-semibold text-slate-800 text-sm">
                Cuenta consolidada (técnico sin factura)
              </h3>
              <span
                class="inline-flex items-center gap-1.5 text-xs"
                :class="consolidatedStatusMeta.text"
              >
                <span
                  class="h-1.5 w-1.5 rounded-full shrink-0"
                  :class="consolidatedStatusMeta.dot"
                  aria-hidden="true"
                />
                {{ consolidatedStatusMeta.label }}
              </span>
            </div>

            <p class="text-xs text-slate-600">
              Clasificación:
              <strong class="text-slate-800">{{
                consolidated.technicianInvoice || 'Sin especificar'
              }}</strong>
              <template v-if="consolidated.amount">
                · Sin IVA:
                <strong class="font-mono text-slate-900"
                  >{{ formatMxn(consolidated.amount) }} MXN</strong
                >
                <span class="text-slate-400"> (no incluye envío DHL)</span>
              </template>
            </p>
          </div>

          <router-link
            to="/sync#consolidated-payout"
            class="text-xs font-medium text-blue-700 hover:underline shrink-0"
          >
            Ver cuenta consolidada →
          </router-link>
        </div>

        <p
          v-if="consolidated.status === 'SENT'"
          class="mt-2.5 text-xs text-slate-500"
        >
          {{ consolidatedTriggerLabel }}
          <template v-if="consolidated.batchCode"> · {{ consolidated.batchCode }}</template>
          <template v-if="consolidated.sentToEmail"> · {{ consolidated.sentToEmail }}</template>
          <template v-if="consolidated.sentAt">
            · {{ formatDateTimeMx(consolidated.sentAt) }}
          </template>
        </p>

        <p
          v-else-if="consolidated.status === 'FAILED'"
          class="mt-2.5 border-l-2 border-red-500 pl-2.5 text-xs text-red-700"
        >
          El lote <strong>{{ consolidated.batchCode }}</strong> no pudo enviarse por correo.
          Reinténtalo desde Sincronización.
        </p>

        <p v-else-if="consolidated.status === 'PENDING'" class="mt-2 text-xs text-slate-500">
          No requiere factura PDF. Permanece en espera del límite configurado o del día de corte.
        </p>

        <p
          v-else-if="consolidated.status === 'EXCLUDED_BY_START_DATE'"
          class="mt-2 text-xs text-slate-500"
        >
          Orden anterior a la fecha de inicio de la cuenta consolidada; no requiere factura PDF.
        </p>

        <p v-else class="mt-2 text-xs text-slate-500">No requiere factura PDF.</p>
      </template>

      <template v-else>
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2.5">
              <h3 class="font-semibold text-slate-800 text-sm">Factura de técnico (PDF)</h3>
              <span class="inline-flex items-center gap-1.5 text-xs" :class="statusMeta.text">
                <span
                  class="h-1.5 w-1.5 rounded-full shrink-0"
                  :class="statusMeta.dot"
                  aria-hidden="true"
                />
                {{ statusMeta.label }}
              </span>
            </div>

            <p v-if="context && !context.eligible" class="text-xs text-slate-500">
              {{ context.ineligibleReason }}
            </p>

            <template v-else-if="context?.expectedPricing">
              <p v-if="hasDiscrepancy && billedTotal" class="text-xs text-slate-600">
                Facturado:
                <strong class="font-mono text-red-700">{{ formatMxn(billedTotal) }} MXN</strong>
                · Esperado:
                <strong class="font-mono text-slate-800"
                  >{{ formatMxn(context.expectedPricing.totalWithIva) }} MXN</strong
                >
                <span class="text-slate-400"> (sin envío DHL)</span>
              </p>
              <p v-else class="text-xs text-slate-600">
                Esperado: Subtotal
                <strong class="font-mono">{{ formatMxn(context.expectedPricing.subtotal) }}</strong>
                + IVA 16%
                <strong class="font-mono">{{ formatMxn(context.expectedPricing.ivaAmount) }}</strong>
                =
                <strong class="font-mono text-slate-900">
                  {{ formatMxn(context.expectedPricing.totalWithIva) }} MXN
                </strong>
                <span class="text-slate-400"> (sin envío DHL)</span>
              </p>

              <p v-if="invoice" class="text-xs text-slate-500">
                {{ invoice.fileName }}
                <template v-if="invoice.invoiceFolio"> · Folio {{ invoice.invoiceFolio }}</template>
                <template v-if="isSent && invoice.sentToEmail">
                  · Enviada a {{ invoice.sentToEmail }}
                </template>
                <template v-if="isSent && invoice.sentAt">
                  · {{ formatDateTimeMx(invoice.sentAt) }}
                </template>
              </p>

              <p
                v-if="primarySatWarning"
                class="flex items-center gap-1.5 text-xs"
                :class="primarySatWarning.severity === 'error' ? 'text-red-700' : 'text-amber-700'"
              >
                <span
                  class="h-1.5 w-1.5 rounded-full shrink-0"
                  :class="primarySatWarning.severity === 'error' ? 'bg-red-500' : 'bg-amber-500'"
                  aria-hidden="true"
                />
                <span>{{ primarySatWarning.message }}</span>
              </p>
            </template>
          </div>

          <div v-if="context?.eligible" class="flex flex-wrap gap-2 shrink-0">
            <input
              ref="fileInputRef"
              type="file"
              accept="application/pdf,.pdf"
              class="hidden"
              @change="handleFileChange"
            />

            <n-button
              v-if="context.canUpload"
              size="small"
              :type="!invoice ? 'primary' : 'default'"
              :secondary="Boolean(invoice)"
              :loading="upload.isPending.value"
              @click="triggerFilePicker"
            >
              {{ invoice ? 'Reemplazar PDF' : 'Subir factura PDF' }}
            </n-button>

            <n-button
              v-if="invoice"
              size="small"
              :type="!isSent && !context.canSend ? 'primary' : 'default'"
              :secondary="isSent || context.canSend"
              @click="reviewModalOpen = true"
            >
              {{ isSent ? 'Ver factura' : 'Revisar y validar' }}
            </n-button>

            <n-popconfirm
              v-if="invoice && !isSent"
              positive-text="Confirmar y enviar"
              negative-text="Cancelar"
              @positive-click="handleSend"
            >
              <template #trigger>
                <n-button
                  size="small"
                  :type="context.canSend ? 'primary' : 'default'"
                  :secondary="!context.canSend"
                  :loading="send.isPending.value"
                  :disabled="!context.canSend"
                >
                  Enviar a Administración
                </n-button>
              </template>
              <div class="max-w-xs space-y-1 text-xs">
                <p>
                  Se enviará la factura PDF por
                  <strong>
                    {{
                      formatMxn(
                        hasDiscrepancy
                          ? (invoice.confirmedTotal ?? context.expectedPricing?.totalWithIva)
                          : context.expectedPricing?.totalWithIva,
                      )
                    }}
                    MXN
                  </strong>
                  a <strong>{{ context.adminRecipientEmail }}</strong>.
                </p>
                <p v-if="hasDiscrepancy" class="font-medium text-amber-700">
                  Esta factura difiere del esperado ({{
                    formatMxn(context.expectedPricing?.totalWithIva)
                  }}
                  MXN).
                  <template v-if="context.discrepancyRecipientEmail">
                    Se notificará a {{ context.discrepancyRecipientEmail }}.
                  </template>
                  <template v-else>
                    No hay correo de discrepancias configurado todavía.
                  </template>
                </p>
                <p class="text-slate-500">
                  Después del envío se recordará diariamente hasta subir el comprobante y no se
                  podrán editar la factura ni los precios.
                </p>
              </div>
            </n-popconfirm>
          </div>
        </div>

        <p
          v-if="contextQuery.isError.value"
          class="mt-2.5 border-l-2 border-red-500 pl-2.5 text-xs text-red-700"
        >
          No fue posible consultar el estado de la factura del técnico.
        </p>

        <p
          v-else-if="
            context?.eligible &&
            isSent &&
            invoice?.discrepancyAlertSentAt &&
            invoice.discrepancyAlertRecipient
          "
          class="mt-2.5 border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
        >
          Aviso de discrepancia enviado a {{ invoice.discrepancyAlertRecipient }} ·
          {{ formatDateTimeMx(invoice.discrepancyAlertSentAt) }}
        </p>

        <p
          v-else-if="context?.eligible && context.isPricingStale"
          class="mt-2.5 border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
        >
          El precio de la orden cambió después de validar. Vuelve a validar o reemplaza el PDF antes
          de enviar.
        </p>

        <p
          v-else-if="context?.eligible && invoice?.emailStatus === 'FAILED'"
          class="mt-2.5 border-l-2 border-red-500 pl-2.5 text-xs text-red-700"
        >
          El intento de envío anterior no fue confirmado por Gmail. Revisa la carpeta Enviados antes
          de reintentar.
        </p>

        <p
          v-else-if="context?.eligible && !context.emailConfigured"
          class="mt-2.5 border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
        >
          El envío por Gmail no está configurado en el servidor.
        </p>

        <p
          v-else-if="context?.eligible && !context.adminRecipientEmail"
          class="mt-2.5 border-l-2 border-amber-500 pl-2.5 text-xs text-amber-700"
        >
          Configura el correo de administración en Sincronización antes de enviar.
        </p>

        <div
          v-if="context?.eligible && isSent && invoice"
          class="mt-3 border-t border-slate-200 pt-3 space-y-2"
        >
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2.5">
              <h4 class="text-xs font-semibold text-slate-800">Comprobante de pago</h4>
              <span
                v-if="!isPaid"
                class="inline-flex items-center gap-1.5 text-xs text-amber-700"
              >
                <span class="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
                Recordatorio diario ({{ context.invoiceReminderTime ?? '09:00' }})
                <template v-if="invoice.reminderCount > 0"> · {{ reminderCountLabel }}</template>
                <template v-if="invoice.lastReminderSentAt">
                  · último {{ formatDateMx(invoice.lastReminderSentAt) }}
                </template>
              </span>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <input
                ref="receiptFileInputRef"
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                class="hidden"
                @change="handleReceiptFileChange"
              />
              <n-button
                v-if="isPaid && invoice.paymentReceiptFileName"
                size="small"
                secondary
                :loading="openingReceipt"
                @click="handleOpenReceipt"
              >
                Ver comprobante
              </n-button>
            </div>
          </div>

          <template v-if="context.canUploadPaymentReceipt && !isPaid">
            <div class="flex flex-col sm:flex-row sm:items-center gap-2">
              <n-input
                v-model:value="receiptNotes"
                size="small"
                class="flex-1"
                placeholder="Referencia o nota SPEI (opcional)"
                clearable
              />
              <n-button
                size="small"
                type="primary"
                class="shrink-0"
                :loading="uploadPaymentReceipt.isPending.value"
                @click="triggerReceiptPicker"
              >
                Subir comprobante
              </n-button>
            </div>
            <p class="text-[11px] text-slate-400">
              PDF, JPG, PNG o WebP (máx. 15 MiB). Al subirlo se detienen los recordatorios diarios.
            </p>
          </template>

          <p v-else-if="isPaid" class="text-xs text-slate-500">
            <template v-if="invoice.paymentReceiptFileName">
              {{ invoice.paymentReceiptFileName }}
            </template>
            <template v-if="invoice.paymentReceiptUploadedByName">
              · Subido por {{ invoice.paymentReceiptUploadedByName }}
            </template>
            <template v-if="invoice.paymentReceiptUploadedAt">
              · {{ formatDateTimeMx(invoice.paymentReceiptUploadedAt) }}
            </template>
            <template v-if="invoice.paymentReceiptNotes">
              · {{ invoice.paymentReceiptNotes }}
            </template>
          </p>
        </div>
      </template>
    </n-spin>

    <technician-invoice-review-modal
      v-if="context && invoice"
      v-model:show="reviewModalOpen"
      :order-id="orderId"
      :context="context"
      :validating="validate.isPending.value"
      :validate-invoice="validate.mutateAsync"
      :verifying-sat="verifySat.isPending.value"
      :verify-sat="verifySat.mutateAsync"
    />
  </n-card>
</template>
