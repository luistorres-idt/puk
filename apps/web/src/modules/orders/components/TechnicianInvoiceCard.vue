<script setup lang="ts">
import { computed, ref, toRef } from 'vue';
import { NAlert, NButton, NCard, NInput, NPopconfirm, NSpin, NTag, useMessage } from 'naive-ui';
import { extractApiErrorMessage } from '@/shared/http/client.js';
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
const primarySatWarning = computed(
  () =>
    invoice.value?.satWarnings.find((w) => w.severity === 'error') ??
    invoice.value?.satWarnings.find((w) => w.severity === 'warning') ??
    null,
);

const statusBadge = computed<{
  label: string;
  type: 'default' | 'info' | 'success' | 'warning' | 'error';
}>(() => {
  const ctx = context.value;
  if (!ctx || !ctx.eligible) return { label: 'No aplica', type: 'default' };
  const inv = ctx.invoice;
  if (!inv) return { label: 'Sin subir', type: 'default' };
  if (inv.emailStatus === 'SENT') {
    return inv.paymentStatus === 'PAID'
      ? { label: 'Pagada y finalizada', type: 'success' }
      : { label: 'Esperando comprobante', type: 'warning' };
  }
  if (inv.emailStatus === 'FAILED') return { label: 'Falló envío', type: 'error' };
  if (ctx.isPricingStale) return { label: 'Precio actualizado', type: 'warning' };
  if (inv.validationStatus === 'VALIDATED') return { label: 'Validada', type: 'success' };
  if (inv.validationStatus === 'MISMATCH') {
    return { label: 'Con diferencias (enviable)', type: 'warning' };
  }
  return { label: 'Pendiente de revisión', type: 'info' };
});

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
  <n-card
    class="border-l-4 shadow-sm"
    :class="
      isConsolidated && consolidated?.status !== 'SENT'
        ? 'border-l-slate-400'
        : 'border-l-emerald-600'
    "
    size="small"
  >
    <n-spin :show="contextQuery.isPending.value">
      <template v-if="isConsolidated && consolidated">
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="font-semibold text-slate-800 text-sm">
                Cuenta consolidada (técnico sin factura)
              </h3>
              <span
                class="inline-flex items-center gap-1.5 text-xs"
                :class="
                  consolidated.status === 'SENT'
                    ? 'text-emerald-700 font-medium'
                    : consolidated.status === 'FAILED'
                      ? 'text-red-700 font-medium'
                      : 'text-slate-600'
                "
              >
                <span
                  class="h-1.5 w-1.5 rounded-full"
                  :class="
                    consolidated.status === 'SENT'
                      ? 'bg-emerald-500'
                      : consolidated.status === 'FAILED'
                        ? 'bg-red-500'
                        : consolidated.status === 'PENDING' ||
                            consolidated.status === 'BATCH_PENDING'
                          ? 'bg-slate-400'
                          : 'bg-slate-300'
                  "
                  aria-hidden="true"
                />
                {{
                  consolidated.status === 'SENT'
                    ? 'Enviada y bloqueada'
                    : consolidated.status === 'FAILED'
                      ? 'Error al enviar cuenta'
                      : consolidated.status === 'PENDING' || consolidated.status === 'BATCH_PENDING'
                        ? 'En cuenta por pagar'
                        : consolidated.status === 'EXCLUDED_BY_START_DATE'
                          ? 'Histórica (no requiere factura)'
                          : 'No aplica'
                }}
              </span>
            </div>

            <p class="text-xs text-slate-600">
              Clasificación del técnico:
              <strong>{{ consolidated.technicianInvoice || 'Sin especificar' }}</strong>
              <template v-if="consolidated.amount">
                &bull; Monto sin IVA:
                <strong class="font-mono text-slate-900">${{ consolidated.amount }} MXN</strong>
                <span class="text-slate-400"> (no incluye envío DHL)</span>
              </template>
            </p>
          </div>

          <router-link
            to="/sync"
            class="text-xs font-medium text-indigo-700 hover:underline shrink-0"
          >
            Ver cuenta consolidada
          </router-link>
        </div>

        <n-alert v-if="consolidated.status === 'SENT'" type="success" class="mt-3">
          Enviada en <strong>{{ consolidatedTriggerLabel }}</strong>
          <span v-if="consolidated.batchCode"> ({{ consolidated.batchCode }})</span>
          <span v-if="consolidated.sentToEmail"> a <strong>{{ consolidated.sentToEmail }}</strong></span>
          <span v-if="consolidated.sentAt">
            el {{ new Date(consolidated.sentAt).toLocaleString() }}
          </span>
          . Precios de la orden bloqueados.
        </n-alert>

        <n-alert v-else-if="consolidated.status === 'FAILED'" type="error" class="mt-3">
          El lote <strong>{{ consolidated.batchCode }}</strong> no pudo enviarse por correo.
          Reinténtalo desde Sincronización.
        </n-alert>

        <n-alert v-else-if="consolidated.status === 'PENDING'" type="info" class="mt-3">
          Esta orden no requiere factura PDF. Permanece en espera del límite configurado o del día
          de corte en la cuenta consolidada.
        </n-alert>

        <n-alert v-else-if="consolidated.status === 'EXCLUDED_BY_START_DATE'" type="default" class="mt-3">
          Esta orden es anterior a la fecha de inicio de la cuenta consolidada y no requiere factura
          PDF.
        </n-alert>

        <p v-else class="mt-2 text-xs text-slate-500">No requiere factura PDF.</p>
      </template>

      <template v-else>
      <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="font-semibold text-slate-800 text-sm">Factura de técnico (PDF)</h3>
            <n-tag size="small" :type="statusBadge.type">{{ statusBadge.label }}</n-tag>
          </div>

          <p v-if="context && !context.eligible" class="text-xs text-slate-500">
            {{ context.ineligibleReason }}
          </p>

          <template v-else-if="context?.expectedPricing">
            <p class="text-xs text-slate-600">
              Esperado: Subtotal
              <strong class="font-mono">${{ context.expectedPricing.subtotal }}</strong>
              + IVA 16%
              <strong class="font-mono">${{ context.expectedPricing.ivaAmount }}</strong>
              = Total
              <strong class="font-mono text-slate-900">
                ${{ context.expectedPricing.totalWithIva }} MXN
              </strong>
              <span class="text-slate-400"> (no incluye envío DHL)</span>
            </p>
            <p v-if="invoice" class="text-xs text-slate-500">
              Archivo: <strong>{{ invoice.fileName }}</strong>
              <span v-if="invoice.invoiceFolio"> &bull; Folio: {{ invoice.invoiceFolio }}</span>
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

        <div v-if="context?.eligible" class="flex flex-wrap gap-2">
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
            secondary
            :loading="upload.isPending.value"
            @click="triggerFilePicker"
          >
            {{ invoice ? 'Reemplazar PDF' : 'Subir factura PDF' }}
          </n-button>

          <n-button
            v-if="invoice"
            size="small"
            type="primary"
            secondary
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
                type="primary"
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
                  ${{
                    hasDiscrepancy
                      ? (invoice.confirmedTotal ?? context.expectedPricing?.totalWithIva)
                      : context.expectedPricing?.totalWithIva
                  }}
                  MXN
                </strong>
                a <strong>{{ context.adminRecipientEmail }}</strong>.
              </p>
              <p v-if="hasDiscrepancy" class="font-semibold text-amber-700">
                Esta factura tiene diferencias respecto al esperado
                (${{ context.expectedPricing?.totalWithIva }} MXN).
                <template v-if="context.discrepancyRecipientEmail">
                  Se enviará advertencia a {{ context.discrepancyRecipientEmail }}.
                </template>
                <template v-else>
                  No hay correo de discrepancias configurado todavía.
                </template>
              </p>
              <p class="font-semibold text-amber-700">
                Después del envío se recordará diariamente hasta subir el comprobante de pago, y
                no se podrán modificar la factura ni los precios de la orden.
              </p>
            </div>
          </n-popconfirm>
        </div>
      </div>

      <n-alert v-if="contextQuery.isError.value" type="error" class="mt-3">
        No fue posible consultar el estado de la factura del técnico.
      </n-alert>

      <n-alert
        v-else-if="context?.eligible && isSent && invoice"
        :type="isPaid ? 'success' : 'warning'"
        class="mt-3"
      >
        <p>
          Enviada a <strong>{{ invoice.sentToEmail }}</strong>
          <span v-if="invoice.sentAt">
            el {{ new Date(invoice.sentAt).toLocaleString() }}
          </span>
          . Factura y precios de la orden bloqueados.
        </p>
        <p v-if="invoice.discrepancyAlertSentAt && invoice.discrepancyAlertRecipient" class="mt-1 text-xs">
          Advertencia de discrepancia enviada a
          <strong>{{ invoice.discrepancyAlertRecipient }}</strong>
          el {{ new Date(invoice.discrepancyAlertSentAt).toLocaleString() }}.
        </p>
      </n-alert>

      <div
        v-if="context?.eligible && isSent && invoice"
        class="mt-3 border-t border-slate-200 pt-3 space-y-2"
      >
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div class="space-y-0.5">
            <h4 class="text-xs font-semibold text-slate-800">Comprobante de pago</h4>
            <p v-if="isPaid" class="flex items-center gap-1.5 text-xs text-emerald-700">
              <span class="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
              <span>Pago confirmado y proceso finalizado.</span>
            </p>
            <p v-else class="flex items-center gap-1.5 text-xs text-amber-700">
              <span class="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
              <span>
                Recordatorio diario activo ({{ context.invoiceReminderTime ?? '09:00' }})
                <template v-if="invoice.reminderCount > 0">
                  · {{ invoice.reminderCount }} enviado(s)
                </template>
                <template v-if="invoice.lastReminderSentAt">
                  · último {{ new Date(invoice.lastReminderSentAt).toLocaleDateString() }}
                </template>
              </span>
            </p>
          </div>

          <div class="flex items-center gap-2">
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
            <n-button
              v-else-if="context.canUploadPaymentReceipt"
              size="small"
              type="primary"
              :loading="uploadPaymentReceipt.isPending.value"
              @click="triggerReceiptPicker"
            >
              Subir comprobante de pago
            </n-button>
          </div>
        </div>

        <div v-if="context.canUploadPaymentReceipt && !isPaid" class="space-y-1">
          <n-input
            v-model:value="receiptNotes"
            size="small"
            placeholder="Nota o referencia de pago opcional (ej. clave de rastreo SPEI)"
            clearable
          />
          <p class="text-[11px] text-slate-400">
            Acepta PDF, JPG, PNG o WebP (máx. 15 MiB). Al subir el comprobante se detienen los
            recordatorios diarios y el proceso de la orden queda finalizado.
          </p>
        </div>

        <p v-else-if="isPaid" class="text-xs text-slate-500">
          <template v-if="invoice.paymentReceiptFileName">
            Archivo: <strong>{{ invoice.paymentReceiptFileName }}</strong>
          </template>
          <template v-if="invoice.paymentReceiptUploadedByName">
            &bull; Subido por {{ invoice.paymentReceiptUploadedByName }}
          </template>
          <template v-if="invoice.paymentReceiptUploadedAt">
            el {{ new Date(invoice.paymentReceiptUploadedAt).toLocaleString() }}
          </template>
          <template v-if="invoice.paymentReceiptNotes">
            &bull; Nota: {{ invoice.paymentReceiptNotes }}
          </template>
        </p>
      </div>

      <n-alert
        v-else-if="context?.eligible && context.isPricingStale"
        type="warning"
        class="mt-3"
      >
        El precio de la orden cambió después de validar. Vuelve a validar o reemplaza el PDF antes
        de enviar.
      </n-alert>

      <n-alert
        v-else-if="context?.eligible && invoice?.emailStatus === 'FAILED'"
        type="error"
        class="mt-3"
      >
        El intento de envío anterior no fue confirmado por Gmail. Revisa la carpeta Enviados antes
        de reintentar.
      </n-alert>

      <n-alert
        v-else-if="context?.eligible && !context.emailConfigured"
        type="warning"
        class="mt-3"
      >
        El envío por Gmail no está configurado en el servidor.
      </n-alert>

      <n-alert
        v-else-if="context?.eligible && !context.adminRecipientEmail"
        type="warning"
        class="mt-3"
      >
        Configura el correo destinatario de administración en la programación de reportes antes de
        enviar.
      </n-alert>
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
