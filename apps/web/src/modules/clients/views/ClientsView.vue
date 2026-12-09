<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  CLIENT_ACCOUNT_STATUS_LABELS,
  type ClientAccountStatus,
} from '@puk/contracts';
import {
  NAlert,
  NButton,
  NCard,
  NDatePicker,
  NEmpty,
  NForm,
  NFormItem,
  NInput,
  NPopconfirm,
  NSelect,
  NSpin,
  NTable,
  useMessage,
} from 'naive-ui';
import AppLayout from '@/shared/layouts/AppLayout.vue';
import { useClients } from '../useClients.js';

const {
  clients,
  selectedId,
  selected,
  loading,
  saving,
  error,
  formError,
  load,
  register,
  updateDetails,
  saveEmail,
  removeEmail,
} = useClients();
const message = useMessage();
const newName = ref('');
const name = ref('');
const legalName = ref('');
const rfc = ref('');
const platformClient = ref('');
const contactName = ref('');
const contactPhone = ref('');
const accountStatus = ref<ClientAccountStatus>('ACTIVE');
const paymentPromiseDate = ref<number | null>(null);
const email = ref('');
const emailId = ref<string | undefined>();

const clientOptions = computed(() =>
  clients.value.map((client) => ({
    label: `${client.name} (${client.clientSheetId})`,
    value: client.id,
  })),
);

const accountStatusOptions = (
  Object.keys(CLIENT_ACCOUNT_STATUS_LABELS) as ClientAccountStatus[]
).map((key) => ({
  label: CLIENT_ACCOUNT_STATUS_LABELS[key],
  value: key,
}));

watch(selected, (client) => {
  name.value = client?.name ?? '';
  legalName.value = client?.legalName ?? '';
  rfc.value = client?.rfc ?? '';
  platformClient.value = client?.platformClient ?? '';
  contactName.value = client?.contactName ?? '';
  contactPhone.value = client?.contactPhone ?? '';
  accountStatus.value = client?.accountStatus ?? 'ACTIVE';
  paymentPromiseDate.value = client?.paymentPromiseDate
    ? Date.parse(client.paymentPromiseDate)
    : null;
  cancelEmail();
  formError.value = null;
});

function cancelEmail(): void {
  email.value = '';
  emailId.value = undefined;
}

async function create(): Promise<void> {
  if (await register(newName.value)) {
    newName.value = '';
    message.success('Cliente registrado.');
  }
}

async function saveClientProfile(): Promise<void> {
  if (!selected.value) return;
  if (accountStatus.value === 'PAYMENT_PROMISE' && paymentPromiseDate.value === null) {
    formError.value =
      'La fecha de promesa de pago es obligatoria cuando el estatus es Promesa de pago.';
    return;
  }
  const ok = await updateDetails(selected.value.id, {
    name: name.value,
    legalName: legalName.value.trim() || null,
    rfc: rfc.value.trim() || null,
    platformClient: platformClient.value.trim() || null,
    contactName: contactName.value.trim() || null,
    contactPhone: contactPhone.value.trim() || null,
    accountStatus: accountStatus.value,
    paymentPromiseDate:
      paymentPromiseDate.value !== null ? new Date(paymentPromiseDate.value).toISOString() : null,
  });
  if (ok) message.success('Datos del cliente actualizados.');
}

async function submitEmail(): Promise<void> {
  if (selected.value && (await saveEmail(selected.value.id, email.value, emailId.value))) {
    cancelEmail();
    message.success('Correo guardado.');
  }
}

async function deleteEmail(id: string): Promise<void> {
  if (selected.value && (await removeEmail(selected.value.id, id))) {
    if (emailId.value === id) cancelEmail();
    message.success('Correo eliminado.');
  }
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

onMounted(() => {
  void load();
});
</script>

<template>
  <app-layout>
    <section data-tour-page="clients" class="space-y-5">
      <header>
        <h1 class="text-2xl font-bold">Clientes y correos</h1>
        <p class="text-sm text-slate-600">
          Crea clientes y administra sus datos de cuenta y destinatarios de reportes en la base de
          datos.
        </p>
      </header>
      <n-alert v-if="error" type="error"
        >{{ error }} <n-button size="small" @click="load">Reintentar</n-button></n-alert
      >
      <n-alert v-if="formError" type="error">{{ formError }}</n-alert>
      <n-card data-tour="clients-create" title="Registrar cliente">
        <n-form @submit.prevent="create">
          <n-form-item label="Nombre en el sistema">
            <n-input
              v-model:value="newName"
              :disabled="saving"
              :maxlength="200"
              :input-props="{ 'aria-label': 'Nombre del nuevo cliente' }"
            />
          </n-form-item>
          <n-button
            attr-type="submit"
            type="primary"
            :loading="saving"
            :disabled="saving || !newName.trim()"
            >Registrar</n-button
          >
        </n-form>
      </n-card>
      <n-spin :show="loading">
        <n-card data-tour="clients-manage" title="Clientes registrados">
          <n-empty v-if="!clients.length && !loading" description="No hay clientes registrados." />
          <template v-else>
            <n-select
              v-model:value="selectedId"
              filterable
              :options="clientOptions"
              :disabled="saving || loading"
              :input-props="{ 'aria-label': 'Cliente registrado' }"
              placeholder="Selecciona un cliente"
            />
            <template v-if="selected">
              <p class="my-4 text-sm text-slate-600">
                Identificador del cliente: {{ selected.clientSheetId }}. Este identificador no se
                modifica.
              </p>
              <n-form @submit.prevent="saveClientProfile">
                <div class="grid gap-3 sm:grid-cols-2">
                  <n-form-item label="Nombre en el sistema" required>
                    <n-input
                      v-model:value="name"
                      :disabled="saving"
                      :maxlength="200"
                      :input-props="{ 'aria-label': 'Nombre del cliente' }"
                    />
                  </n-form-item>
                  <n-form-item label="Razón social">
                    <n-input
                      v-model:value="legalName"
                      :disabled="saving"
                      :maxlength="250"
                      placeholder="Razón social"
                    />
                  </n-form-item>
                  <n-form-item label="RFC">
                    <n-input
                      v-model:value="rfc"
                      :disabled="saving"
                      :maxlength="20"
                      placeholder="RFC"
                    />
                  </n-form-item>
                  <n-form-item label="Cliente plataforma">
                    <n-input
                      v-model:value="platformClient"
                      :disabled="saving"
                      :maxlength="200"
                      placeholder="Usuario / cuenta en plataforma"
                    />
                  </n-form-item>
                  <n-form-item label="Persona de contacto">
                    <n-input
                      v-model:value="contactName"
                      :disabled="saving"
                      :maxlength="200"
                      placeholder="Nombre de contacto"
                    />
                  </n-form-item>
                  <n-form-item label="Celular">
                    <n-input
                      v-model:value="contactPhone"
                      :disabled="saving"
                      :maxlength="50"
                      placeholder="Número de celular"
                    />
                  </n-form-item>
                  <n-form-item label="Estatus de cuenta">
                    <n-select
                      v-model:value="accountStatus"
                      :disabled="saving"
                      :options="accountStatusOptions"
                    />
                  </n-form-item>
                  <n-form-item
                    label="Fecha promesa de pago"
                    :required="accountStatus === 'PAYMENT_PROMISE'"
                  >
                    <n-date-picker
                      v-model:value="paymentPromiseDate"
                      type="date"
                      clearable
                      :disabled="saving"
                      class="w-full"
                    />
                  </n-form-item>
                </div>
                <p v-if="selected.suspendedAt" class="mb-3 text-xs text-rose-700">
                  Fecha de suspensión registrada: {{ formatDate(selected.suspendedAt) }}
                </p>
                <n-button attr-type="submit" :loading="saving" :disabled="!name.trim()">
                  Guardar datos del cliente
                </n-button>
              </n-form>
              <h2 class="mt-6 mb-3 text-lg font-semibold">Correos del cliente</h2>
              <div v-if="selected.emails.length" class="overflow-x-auto">
                <n-table :single-line="false">
                  <thead>
                    <tr>
                      <th>Correo</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="recipient in selected.emails" :key="recipient.id">
                      <td class="break-all">{{ recipient.email }}</td>
                      <td>
                        <div class="flex flex-wrap gap-2">
                          <n-button
                            size="small"
                            :disabled="saving"
                            @click="
                              email = recipient.email;
                              emailId = recipient.id;
                            "
                            >Editar</n-button
                          >
                          <n-popconfirm
                            positive-text="Confirmar"
                            negative-text="Cancelar"
                            @positive-click="deleteEmail(recipient.id)"
                            ><template #trigger
                              ><n-button size="small" type="error" :disabled="saving"
                                >Eliminar</n-button
                              ></template
                            >¿Eliminar este correo?</n-popconfirm
                          >
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </n-table>
              </div>
              <n-empty v-else description="El cliente todavía no tiene correos." />
              <n-form class="mt-4" @submit.prevent="submitEmail">
                <n-form-item :label="emailId ? 'Editar correo' : 'Agregar correo'"
                  ><n-input
                    v-model:value="email"
                    :disabled="saving"
                    :maxlength="254"
                    :input-props="{ 'aria-label': 'Correo del cliente' }"
                    placeholder="correo@ejemplo.com"
                /></n-form-item>
                <n-button
                  attr-type="submit"
                  type="primary"
                  :loading="saving"
                  :disabled="!email.trim()"
                  >{{ emailId ? 'Guardar correo' : 'Agregar correo' }}</n-button
                >
                <n-button v-if="emailId" :disabled="saving" @click="cancelEmail">Cancelar</n-button>
              </n-form>
            </template>
          </template>
        </n-card>
      </n-spin>
    </section>
  </app-layout>
</template>
