export function formatOrderStatus(status?: string | null): string {
  switch (status) {
    case 'DRAFT':
      return 'Borrador';
    case 'ASSIGNED':
      return 'Asignada';
    case 'IN_PROGRESS':
      return 'En Progreso';
    case 'REQUIRES_CORRECTION':
      return 'Requiere Corrección';
    case 'COMPLETED':
      return 'Completada';
    case 'FAILED_APPOINTMENT':
      return 'Cita Fallida';
    case 'CANCELLED':
      return 'Cancelada';
    default:
      return status || '';
  }
}

export function formatMxn(value: string | number | null | undefined): string {
  const parsed = Number(value ?? 0);
  const amount = Number.isFinite(parsed) ? parsed : 0;
  return `$${amount.toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTimeMx(
  value: string | Date | null | undefined,
  timeZone?: string,
): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-MX', {
    ...(timeZone ? { timeZone } : {}),
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

export function formatDateMx(value: string | Date | null | undefined, timeZone?: string): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('es-MX', {
    ...(timeZone ? { timeZone } : {}),
    dateStyle: 'short',
  });
}

export function orderStatusIndicatorStyle(status?: string | null): {
  dot: string;
  text: string;
} {
  switch (status) {
    case 'DRAFT':
      return { dot: 'bg-slate-400', text: 'text-slate-600 font-medium' };
    case 'ASSIGNED':
      return { dot: 'bg-blue-500', text: 'text-blue-700 font-medium' };
    case 'IN_PROGRESS':
    case 'REQUIRES_CORRECTION':
      return { dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
    case 'COMPLETED':
      return { dot: 'bg-emerald-500', text: 'text-emerald-700 font-medium' };
    case 'FAILED_APPOINTMENT':
    case 'CANCELLED':
      return { dot: 'bg-red-500', text: 'text-red-700 font-medium' };
    default:
      return { dot: 'bg-slate-400', text: 'text-slate-600 font-medium' };
  }
}

export function orderStatusTagType(
  status?: string | null,
): 'default' | 'info' | 'warning' | 'success' | 'error' {
  switch (status) {
    case 'DRAFT':
      return 'default';
    case 'ASSIGNED':
      return 'info';
    case 'IN_PROGRESS':
    case 'REQUIRES_CORRECTION':
      return 'warning';
    case 'COMPLETED':
      return 'success';
    case 'FAILED_APPOINTMENT':
    case 'CANCELLED':
      return 'error';
    default:
      return 'default';
  }
}

export function formatUnitStatus(status?: string | null): string {
  switch (status) {
    case 'PENDING':
      return 'Pendiente';
    case 'IN_PROGRESS':
      return 'En Progreso';
    case 'COMPLETED':
      return 'Completada';
    default:
      return status || '';
  }
}

export function unitStatusTagType(
  status?: string | null,
): 'default' | 'info' | 'warning' | 'success' | 'error' {
  switch (status) {
    case 'PENDING':
      return 'default';
    case 'IN_PROGRESS':
      return 'warning';
    case 'COMPLETED':
      return 'success';
    default:
      return 'default';
  }
}

export function formatEquipmentStatus(status?: string | null): string {
  switch (status) {
    case 'MATCHED':
      return 'Coincidente';
    case 'DISCREPANCY_REPORTED':
      return 'Discrepancia';
    case 'PENDING':
    default:
      return 'Pendiente';
  }
}

// Al agregar una acción de auditoría, agrega también aquí su título en español.
const AUDIT_ACTION_LABELS: Record<string, string> = {
  AUTH_LOGIN: 'Inicio de sesión',
  CHECKLIST_SAVED: 'Lista de verificación guardada',
  DISCREPANCY_REPORTED: 'Discrepancia reportada',
  EQUIPMENT_ASSIGNED: 'Equipo asignado',
  EQUIPMENT_REMOVED: 'Equipo retirado',
  EQUIPMENT_VERIFIED: 'Equipo verificado',
  EXECUTION_NOTES_UPDATED: 'Notas de ejecución actualizadas',
  FAILED_APPOINTMENT_CANCELLED: 'Cita fallida cancelada',
  FAILED_APPOINTMENT_RESCHEDULED: 'Cita fallida reprogramada',
  ORDER_ASSIGNED: 'Orden asignada',
  ORDER_CANCELLED: 'Orden cancelada',
  ORDER_COMPLETED: 'Orden completada',
  ORDER_CORRECTION_REQUESTED: 'Corrección solicitada',
  ORDER_CREATED: 'Orden creada',
  ORDER_CREATED_FROM_FAILED_APPOINTMENT: 'Orden creada por cita fallida',
  ORDER_FAILED_APPOINTMENT: 'Orden marcada como cita fallida',
  ORDER_PRICING_ADJUSTED: 'Precio de la orden ajustado',
  ORDER_PRICING_CONFIGURED: 'Precio de la orden configurado',
  NON_INVOICING_PAYOUT_BATCH_CREATED: 'Cuenta consolidada sin factura creada',
  NON_INVOICING_PAYOUT_CUTOFF_PROCESSED: 'Corte de cuenta consolidada procesado',
  NON_INVOICING_PAYOUT_EMAIL_FAILED: 'Falló el envío de cuenta consolidada',
  NON_INVOICING_PAYOUT_EMAIL_SENT: 'Cuenta consolidada enviada por correo',
  ORDER_STARTED: 'Orden iniciada',
  ORDER_UPDATED: 'Orden actualizada',
  SERVICE_ORDER_REPORT_DOWNLOADED: 'Reporte de servicio descargado',
  SERVICE_ORDER_REPORT_EMAIL_ATTEMPTED: 'Intento de envío del reporte por correo',
  SERVICE_ORDER_REPORT_EMAIL_FAILED: 'Gmail no confirmó el envío del reporte',
  SERVICE_ORDER_REPORT_EMAIL_SENT: 'Reporte de servicio aceptado por Gmail',
  SERVICE_ORDER_REPORT_FAILED: 'Error al generar el reporte de servicio',
  SERVICE_ORDER_REPORT_GENERATED: 'Reporte de servicio generado',
  SERVICE_ORDER_REPORT_REQUESTED: 'Reporte de servicio solicitado',
  SERVICE_ORDER_REPORT_RETRIED: 'Generación del reporte reintentada',
  SHARED_TECHNICIAN_ACCOUNT_CHANGED: 'Cuenta de técnico compartida actualizada',
  SHARED_TECHNICIAN_ORDER_ENABLED: 'Acceso compartido a la orden habilitado',
  TECHNICIAN_CREATED: 'Técnico creado',
  TECHNICIANS_SYNCED_FROM_SHEETS: 'Técnicos sincronizados desde la hoja de cálculo',
  TECHNICIAN_UPDATED: 'Técnico actualizado',
  TECHNICIAN_INVOICE_DISCREPANCY_ALERT_FAILED: 'Falló el envío de alerta de discrepancia',
  TECHNICIAN_INVOICE_DISCREPANCY_ALERT_SENT: 'Alerta de discrepancia de factura enviada',
  TECHNICIAN_INVOICE_DISCREPANCY_ALERT_SKIPPED: 'Alerta de discrepancia omitida (sin correo)',
  TECHNICIAN_INVOICE_PAYMENT_RECEIPT_UPLOADED: 'Comprobante de pago registrado',
  TECHNICIAN_INVOICE_PAYMENT_REMINDER_FAILED: 'Falló recordatorio diario de pago',
  TECHNICIAN_INVOICE_PAYMENT_REMINDER_SENT: 'Recordatorio diario de pago enviado',
  TECHNICAL_REPORT_SYNC_SCHEDULE_UPDATED: 'Horario de sincronización del reporte actualizado',
  UNIT_ADDED: 'Unidad agregada',
  UNIT_CREATED: 'Unidad creada',
  UNIT_DELETED: 'Unidad eliminada',
  UNIT_UPDATED: 'Unidad actualizada',
  USER_CREATED: 'Usuario creado',
  USER_UPDATED: 'Usuario actualizado',
};

export function formatAuditAction(action?: string | null): string {
  if (!action) return 'Evento de auditoría';
  return AUDIT_ACTION_LABELS[action] ?? action.replaceAll('_', ' ').toLocaleLowerCase('es-MX');
}

export function equipmentStatusTagType(
  status?: string | null,
): 'default' | 'info' | 'warning' | 'success' | 'error' {
  switch (status) {
    case 'MATCHED':
      return 'success';
    case 'DISCREPANCY_REPORTED':
      return 'warning';
    case 'PENDING':
    default:
      return 'default';
  }
}

export function formatTechnicianInvoiceBadge(status?: string | null): string {
  switch (status) {
    case 'MISSING':
      return 'Factura pendiente';
    case 'PENDING_REVIEW':
      return 'Factura por validar';
    case 'MISMATCH':
      return 'Factura con diferencias';
    case 'STALE':
      return 'Revalidar factura';
    case 'VALIDATED':
      return 'Lista para enviar';
    case 'FAILED':
      return 'Error al enviar factura';
    case 'SENT':
      return 'Factura enviada';
    case 'AWAITING_PAYMENT':
      return 'Esperando comprobante';
    case 'PAID':
      return 'Pagada';
    case 'CONSOLIDATED_PENDING':
      return 'Cuenta por pagar';
    case 'CONSOLIDATED_SENT':
      return 'Cuenta enviada';
    case 'CONSOLIDATED_FAILED':
      return 'Error en cuenta';
    default:
      return '';
  }
}

export function technicianInvoiceIndicatorStyle(status?: string | null): {
  dot: string | null;
  text: string;
} {
  switch (status) {
    case 'MISSING':
    case 'PENDING_REVIEW':
    case 'STALE':
    case 'AWAITING_PAYMENT':
      return { dot: 'bg-amber-500', text: 'text-amber-700 font-medium' };
    case 'MISMATCH':
    case 'FAILED':
    case 'CONSOLIDATED_FAILED':
      return { dot: 'bg-red-500', text: 'text-red-700 font-medium' };
    case 'VALIDATED':
      return { dot: 'bg-blue-500', text: 'text-blue-700 font-medium' };
    case 'CONSOLIDATED_PENDING':
      return { dot: 'bg-slate-400', text: 'text-slate-600' };
    case 'SENT':
    case 'PAID':
    case 'CONSOLIDATED_SENT':
      return { dot: null, text: 'text-slate-400' };
    default:
      return { dot: null, text: 'text-slate-500' };
  }
}

export const CATEGORY_NAMES: Record<string, string> = {
  DASHBOARD: 'Tablero e Instrumentos',
  WINDOWS: 'Vidrios y Cristales',
  ACCESSORIES: 'Accesorios y Conectores',
  TRIMS: 'Molduras y Tapicería',
  BODYWORK: 'Carrocería y Exteriores',
};
export { formatOrderServiceType as formatServiceType } from '@puk/contracts';
