<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { refDebounced, useDebounceFn } from '@vueuse/core';
import {
  NAlert,
  NButton,
  NCard,
  NEmpty,
  NInput,
  NPagination,
  NSelect,
  NSpin,
  NTag,
  useMessage,
} from 'naive-ui';
import {
  ORDER_SERVICE_LABELS,
  OrderServiceTypeSchema,
  TechnicianInvoiceFilterSchema,
  type OrderStatus,
  type OrderServiceType,
  type TechnicianInvoiceFilter,
} from '@puk/contracts';
import {
  formatOrderStatus,
  formatServiceType,
  formatTechnicianInvoiceBadge,
  orderStatusTagType,
  technicianInvoiceIndicatorStyle,
} from '../formatters.js';
import DeleteOrderModal from '../components/DeleteOrderModal.vue';
import { useDeleteOrder } from '../composables/useDeleteOrder.js';
import AppLayout from '@/shared/layouts/AppLayout.vue';
import { useSessionStore } from '@/stores/session';
import { useOrdersQuery } from '../queries';

const route = useRoute();
const router = useRouter();
const session = useSessionStore();

// Initialize filters from URL query
const search = ref<string>(typeof route.query.search === 'string' ? route.query.search : '');
const debouncedSearch = refDebounced(search, 250);
const statusFilter = ref<string>(typeof route.query.status === 'string' ? route.query.status : '');
const serviceTypeFilter = ref<OrderServiceType | ''>(
  OrderServiceTypeSchema.options.find((type) => type === route.query.serviceType) ?? '',
);
const technicianInvoiceFilter = ref<TechnicianInvoiceFilter | ''>(
  TechnicianInvoiceFilterSchema.options.find((value) => value === route.query.technicianInvoice) ??
    '',
);
const isAdmin = computed(() => session.user?.role === 'ADMIN');
const page = ref<number>(
  typeof route.query.page === 'string' && !isNaN(Number(route.query.page))
    ? Math.max(1, Number(route.query.page))
    : 1,
);
const pageSize = 15;

const queryParams = computed(() => ({
  search: debouncedSearch.value ? debouncedSearch.value.trim() : undefined,
  status: statusFilter.value ? (statusFilter.value as OrderStatus) : undefined,
  serviceType: serviceTypeFilter.value || undefined,
  technicianInvoiceFilter:
    isAdmin.value && technicianInvoiceFilter.value ? technicianInvoiceFilter.value : undefined,
  page: page.value,
  pageSize,
}));

const ordersQuery = useOrdersQuery(queryParams);

const orders = computed(() => ordersQuery.data.value?.data ?? []);
const pagination = computed(() => ordersQuery.data.value?.meta.pagination);

const displayedOrders = computed(() => {
  const list = orders.value;
  if (statusFilter.value === 'CANCELLED') {
    return list;
  }
  return list.filter((order) => order.status !== 'CANCELLED');
});

const message = useMessage();
const deleteOrder = useDeleteOrder({
  notifySuccess: (msg) => message.success(msg),
  notifyError: (msg) => message.error(msg),
  onSuccess: () => ordersQuery.refetch(),
});

// Sync query changes to URL query
function updateUrlQuery() {
  const query: Record<string, string> = {};
  if (search.value.trim()) query.search = search.value.trim();
  if (statusFilter.value) query.status = statusFilter.value;
  if (serviceTypeFilter.value) query.serviceType = serviceTypeFilter.value;
  if (isAdmin.value && technicianInvoiceFilter.value) {
    query.technicianInvoice = technicianInvoiceFilter.value;
  }
  if (page.value > 1) query.page = String(page.value);

  router.replace({ query });
}

// Watch for manual changes in route query (e.g. back/forward navigation)
watch(
  () => route.query,
  (newQuery) => {
    const querySearch = typeof newQuery.search === 'string' ? newQuery.search : '';
    const queryStatus = typeof newQuery.status === 'string' ? newQuery.status : '';
    const queryServiceType =
      OrderServiceTypeSchema.options.find((type) => type === newQuery.serviceType) ?? '';
    const queryTechnicianInvoice =
      TechnicianInvoiceFilterSchema.options.find((value) => value === newQuery.technicianInvoice) ??
      '';
    const queryPage =
      typeof newQuery.page === 'string' && !isNaN(Number(newQuery.page))
        ? Math.max(1, Number(newQuery.page))
        : 1;

    if (querySearch !== search.value) search.value = querySearch;
    if (queryStatus !== statusFilter.value) statusFilter.value = queryStatus;
    if (queryServiceType !== serviceTypeFilter.value) serviceTypeFilter.value = queryServiceType;
    if (queryTechnicianInvoice !== technicianInvoiceFilter.value) {
      technicianInvoiceFilter.value = queryTechnicianInvoice;
    }
    if (queryPage !== page.value) page.value = queryPage;
  },
);

function onFilterChange() {
  page.value = 1;
  updateUrlQuery();
}

const onSearchChange = useDebounceFn(onFilterChange, 250);

function onPageChange(newPage: number) {
  page.value = newPage;
  updateUrlQuery();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function resetFilters() {
  search.value = '';
  statusFilter.value = '';
  serviceTypeFilter.value = '';
  technicianInvoiceFilter.value = '';
  page.value = 1;
  updateUrlQuery();
}

const technicianInvoiceOptions = [
  { label: 'Todas', value: '' },
  { label: 'Sin factura (facturan)', value: 'MISSING' },
  { label: 'Factura por validar / enviar', value: 'IN_PROGRESS' },
  { label: 'Esperando comprobante', value: 'AWAITING_PAYMENT' },
  { label: 'Pagadas / Finalizadas', value: 'PAID' },
  { label: 'Factura enviada (todas)', value: 'SENT' },
  { label: 'Cuenta sin factura pendiente', value: 'CONSOLIDATED_PENDING' },
  { label: 'Cuenta sin factura enviada', value: 'CONSOLIDATED_SENT' },
];

const statusOptions = [
  { label: 'Todos los estados', value: '' },
  { label: 'Borrador', value: 'DRAFT' },
  { label: 'Asignada', value: 'ASSIGNED' },
  { label: 'En Progreso', value: 'IN_PROGRESS' },
  { label: 'Requiere Corrección', value: 'REQUIRES_CORRECTION' },
  { label: 'Completada', value: 'COMPLETED' },
  { label: 'Cita Fallida', value: 'FAILED_APPOINTMENT' },
  { label: 'Cancelada', value: 'CANCELLED' },
];

const statusColor = orderStatusTagType;
const serviceTypeOptions = [
  { label: 'Todos los servicios', value: '' },
  ...OrderServiceTypeSchema.options.map((value) => ({ label: ORDER_SERVICE_LABELS[value], value })),
];
</script>

<template>
  <app-layout>
    <div
      data-tour-page="orders"
      :data-tour-ready="!ordersQuery.isPending.value"
      :data-tour-error="ordersQuery.isError.value"
      class="space-y-6"
    >
      <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 class="text-2xl font-bold text-slate-800">
            {{ session.user?.role === 'ADMIN' ? 'Órdenes de Servicio' : 'Mis Órdenes de Servicio' }}
          </h1>
          <p class="text-sm text-slate-500">
            {{
              session.user?.role === 'ADMIN'
                ? 'Gestión administrativa, seguimiento y sincronización vehicular'
                : 'Lista de servicios vehiculares asignados para ejecución'
            }}
          </p>
        </div>

        <n-button
          v-if="session.user?.role === 'ADMIN'"
          data-tour="new-order"
          type="primary"
          @click="router.push('/orders/new')"
        >
          + Nueva Orden
        </n-button>
      </div>

      <!-- Filters Card -->
      <n-card data-tour="order-filters" class="shadow-sm">
        <div
          class="grid grid-cols-1 sm:grid-cols-2 gap-4"
          :class="isAdmin ? 'lg:grid-cols-5' : 'lg:grid-cols-4'"
        >
          <div>
            <label class="block text-xs font-medium text-slate-600 mb-1">Buscar</label>
            <n-input
              v-model:value="search"
              placeholder="Folio o cliente..."
              clearable
              @update:value="onSearchChange"
            />
          </div>
          <div>
            <label class="block text-xs font-medium text-slate-600 mb-1">Filtrar por Estado</label>
            <n-select
              v-model:value="statusFilter"
              :options="statusOptions"
              @update:value="onFilterChange"
            />
          </div>
          <div>
            <label class="block text-xs font-medium text-slate-600 mb-1"
              >Filtrar por Servicio</label
            >
            <n-select
              v-model:value="serviceTypeFilter"
              :options="serviceTypeOptions"
              @update:value="onFilterChange"
            />
          </div>
          <div v-if="isAdmin">
            <label class="block text-xs font-medium text-slate-600 mb-1">Factura técnico</label>
            <n-select
              v-model:value="technicianInvoiceFilter"
              :options="technicianInvoiceOptions"
              @update:value="onFilterChange"
            />
          </div>
          <div class="flex items-end">
            <n-button secondary class="w-full sm:w-auto" @click="resetFilters">
              Limpiar filtros
            </n-button>
          </div>
        </div>
      </n-card>

      <!-- Loading / Error states -->
      <div v-if="ordersQuery.isPending.value" class="grid min-h-48 place-items-center">
        <n-spin size="large" />
      </div>

      <n-alert v-else-if="ordersQuery.isError.value" type="error">
        Ocurrió un error al cargar el listado de órdenes. Verifica tu conexión e intenta de nuevo.
      </n-alert>

      <!-- Empty State -->
      <div
        v-else-if="displayedOrders.length === 0"
        class="bg-white rounded-xl border border-slate-200 py-12 px-4 text-center"
      >
        <n-empty description="No se encontraron órdenes con los filtros seleccionados.">
          <template #extra>
            <n-button
              v-if="search || statusFilter || serviceTypeFilter || technicianInvoiceFilter"
              size="small"
              secondary
              @click="resetFilters"
            >
              Restablecer filtros
            </n-button>
          </template>
        </n-empty>
      </div>

      <!-- Orders Cards Grid -->
      <div v-else data-tour="order-list" class="grid grid-cols-1 gap-4">
        <n-card
          v-for="order in displayedOrders"
          :key="order.id"
          hoverable
          class="cursor-pointer transition-shadow"
          @click="
            session.user?.role === 'TECHNICIAN'
              ? router.push(`/orders/${order.id}/execute`)
              : router.push(`/orders/${order.id}`)
          "
        >
          <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-mono font-bold text-indigo-700 text-base">{{ order.folio }}</span>
                <n-tag size="small" :type="statusColor(order.status)">
                  {{ formatOrderStatus(order.status) }}
                </n-tag>
                <template v-if="order.status === 'FAILED_APPOINTMENT'">
                  <n-tag
                    size="small"
                    :type="
                      order.failedAppointmentResolution === 'RESCHEDULED'
                        ? 'info'
                        : order.failedAppointmentResolution === 'CANCELLED'
                          ? 'default'
                          : 'warning'
                    "
                  >
                    {{
                      order.failedAppointmentResolution === 'RESCHEDULED'
                        ? 'Reprogramada'
                        : order.failedAppointmentResolution === 'CANCELLED'
                          ? 'Cancelada'
                          : 'Pendiente'
                    }}
                  </n-tag>
                  <router-link
                    v-if="
                      order.failedAppointmentResolution === 'RESCHEDULED' && order.rescheduledOrder
                    "
                    class="text-xs font-mono font-semibold text-blue-700 hover:underline"
                    :to="`/orders/${order.rescheduledOrder.id}`"
                    @click.stop
                  >
                    {{ order.rescheduledOrder.folio }}
                  </router-link>
                </template>
                <span class="text-xs text-slate-500 font-medium">{{
                  formatServiceType(order.serviceType)
                }}</span>
              </div>
              <p class="text-base font-semibold text-slate-800 mt-1">
                {{ order.clientNameSnapshot }}
              </p>
              <p class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
                <span>
                  Técnico:
                  <span class="font-medium text-slate-700">{{
                    order.technician?.name || 'Sin asignar'
                  }}</span>
                </span>
                <span aria-hidden="true">&bull;</span>
                <span>
                  Unidades:
                  <span class="font-medium text-slate-700">{{ order._count?.units ?? 0 }}</span>
                </span>
                <template v-if="isAdmin && order.technicianInvoiceBadge">
                  <span aria-hidden="true">&bull;</span>
                  <span
                    class="inline-flex items-center gap-1.5"
                    :class="technicianInvoiceIndicatorStyle(order.technicianInvoiceBadge).text"
                  >
                    <span
                      v-if="technicianInvoiceIndicatorStyle(order.technicianInvoiceBadge).dot"
                      class="h-1.5 w-1.5 rounded-full shrink-0"
                      :class="technicianInvoiceIndicatorStyle(order.technicianInvoiceBadge).dot"
                      aria-hidden="true"
                    />
                    {{ formatTechnicianInvoiceBadge(order.technicianInvoiceBadge) }}
                  </span>
                </template>
              </p>
            </div>

            <div
              class="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center w-full sm:w-auto gap-2"
            >
              <div class="text-left sm:text-right">
                <span class="text-xs text-slate-400 block">Programado para</span>
                <span class="text-sm font-medium text-slate-700">
                  {{ new Date(order.scheduledAt).toLocaleDateString() }}
                  {{
                    new Date(order.scheduledAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  }}
                </span>
              </div>
              <div class="flex items-center gap-2">
                <n-button
                  v-if="session.user?.role === 'TECHNICIAN'"
                  size="small"
                  type="primary"
                  @click.stop="router.push(`/orders/${order.id}/execute`)"
                >
                  Ver Orden →
                </n-button>
                <template v-else>
                  <n-button
                    v-if="deleteOrder.canDeleteOrder(order.status, session.user?.role)"
                    size="small"
                    type="error"
                    secondary
                    @click.stop="deleteOrder.open(order)"
                  >
                    Eliminar
                  </n-button>
                  <n-button
                    size="small"
                    secondary
                    @click.stop="router.push(`/orders/${order.id}`)"
                  >
                    Detalle →
                  </n-button>
                </template>
              </div>
            </div>
          </div>
        </n-card>

        <!-- Pagination -->
        <div v-if="pagination && pagination.totalPages > 1" class="flex justify-center pt-4">
          <n-pagination
            :page="page"
            :page-count="pagination.totalPages"
            :page-size="pageSize"
            @update:page="onPageChange"
          />
        </div>
      </div>

      <!-- Modal: Delete Order -->
      <delete-order-modal
        v-model:show="deleteOrder.showModal.value"
        v-model:reason="deleteOrder.deleteReason.value"
        :folio="deleteOrder.targetOrder.value?.folio"
        :loading="deleteOrder.isDeleting.value"
        @confirm="deleteOrder.confirm"
      />
    </div>
  </app-layout>
</template>
