# Plan de limpieza UI/UX para pagos a técnicos

Este plan elimina el ruido visual (exceso de badges, alertas en flujos normales, cajas anidadas y texto de relleno) y corrige inconsistencias de formato y flujo detectadas en la auditoría de las pantallas de facturas PDF, comprobantes de pago y cuenta consolidada.

> [!NOTE]
> **Punto de rollback:** El estado previo a este refactor quedó guardado en el commit `9b0fe6d` (`feat(technician-payouts): add PDF invoice verification, consolidated non-invoicing payouts, and payment receipts`), sin incluir `apps/web/src/modules/billing/views/BillingView.vue`.

## Rollback rápido

Si el resultado no convence, revertir únicamente el refactor sin tocar `BillingView.vue`:

```bash
git checkout -- \
  apps/web/src/app/theme.ts \
  apps/web/src/app/styles.css \
  apps/web/src/modules/orders/formatters.ts \
  apps/web/src/modules/orders/components/TechnicianInvoiceCard.vue \
  apps/web/src/modules/orders/components/TechnicianInvoiceReviewModal.vue \
  apps/web/src/modules/orders/components/OrderReportCard.vue \
  apps/web/src/modules/orders/views/OrderDetailView.vue \
  apps/web/src/modules/orders/views/OrdersListView.vue \
  apps/web/src/modules/sync/components/NonInvoicingPayoutPanel.vue \
  apps/web/src/modules/sync/components/SyncScheduleDrawerLayout.vue \
  apps/web/src/modules/sync/views/SyncOperationsView.vue \
  apps/web/src/modules/technicians/components/TechnicianFormDrawer.vue
```

Para volver a `9b0fe6d` después de un commit futuro, usar `git revert <commit-del-refactor>`.

## Reglas del sistema visual

1. **Indicadores `Dot + Text` en lugar de `<n-tag>`:** Un punto de color de 6 px + texto semibold (`text-xs`) en tonos con puente dark-mode en `apps/web/src/app/styles.css` (`slate`, `blue`, `emerald`, `amber`, `red`). Nunca `sky-*` ni `bg-slate-50/60`.
2. **Superficies planas y separadores limpios:** Tarjetas simples (`size="small"`), sin `border-l-4` decorativo ni `shadow-sm`. En lugar de cajas anidadas dentro de tarjetas, usar `border-y`/`border-t` y `divide-y`.
3. **Alertas reservadas para errores o bloqueos reales:** Sin `<n-alert>` en estados exitosos o informativos normales; usar línea sutil `border-l-2` únicamente cuando exista discrepancia, error de envío o requisito bloqueante.
4. **Una acción principal por etapa y formato unificado:** Un solo botón `primary` por banda/modal; montos en MXN (`formatMxn`), fechas consistentes en `es-MX` (`formatDateTimeMx` / `formatDateMx`), pluralización natural (sin `(s)`/`(es)`) y cero párrafos de relleno.

## Alcance por archivo

| Archivo | Cambio principal |
|---------|------------------|
| `apps/web/src/app/theme.ts` | Ajustar `primaryColor` (`#7bb8fc`), `primaryColorPressed` (`#60a5fa`), `inputColor` (`#131d2f`), `inputColorDisabled`, `placeholderColor` (`#94a3b8`) y `placeholderColorDisabled` en `darkThemeOverrides` para cumplir WCAG AA en botones `primary secondary` y placeholders. |
| `apps/web/src/app/styles.css` | Separar `.bg-slate-200` (`#334155`) de `.bg-white` (`#1e293b`), puentear `.bg-slate-300` (`#64748b`) para mantener jerarquía en puntos inactivos y `.bg-blue-500` (`#60a5fa`) para contraste de barra de progreso y puntos activos en modo oscuro. |
| `apps/web/src/modules/orders/formatters.ts` | Conservar `orderStatusTagType`; agregar `formatMxn`, `formatDateTimeMx`, `formatDateMx` y `orderStatusIndicatorStyle`; migrar `VALIDATED` de `sky` a `blue`; acortar etiquetas (`VALIDATED` → `Lista para enviar`, `PAID` → `Pagada`). |
| `apps/web/src/modules/orders/components/TechnicianInvoiceCard.vue` | Quitar `NTag`, `NAlert`, `border-l-4` y `shadow-sm`; encabezado `Dot + Text`; mostrar monto facturado vs. esperado en `MISMATCH`; corregir espacio en `PM .`; quitar textos duplicados (`Precios bloqueados`, `Pago confirmado y proceso finalizado.`); enlace `Ver cuenta consolidada →` a `/sync#consolidated-payout`; en Banda 2 ubicar nota SPEI a la izquierda de `Subir comprobante`. |
| `apps/web/src/modules/orders/components/TechnicianInvoiceReviewModal.vue` | Quitar `NTag`, `NAlert` y cajas anidadas; header/footer fijos (`#footer`); botón `Abrir en pestaña` junto a `Descargar PDF`; tabla unificada de 4 columnas (`Concepto`, `Esperado`, `En factura`, `Dif.`) con `:show-button="false"`; Folio y Notas lado a lado; colapsar sección SAT `NO_QR_DATA` a una línea cuando no haya advertencias. |
| `apps/web/src/modules/orders/components/OrderReportCard.vue` | Quitar `NTag`, `border-l-4` y `shadow-sm`; indicador `Dot + Text`; bajar `Generar reporte` de `warning` a `secondary`; usar `formatDateTimeMx`. |
| `apps/web/src/modules/orders/views/OrderDetailView.vue` | Quitar `NTag` en estado de orden, tipo de servicio y pills `Precios bloqueados`; eliminar botón duplicado `Ajustar Precios`, `shadow-sm` y emoji `⚠️`; reemplazar mini-tarjetas por filas `divide-y` con `formatMxn` y pluralización correcta; distinguir `Subtotal` vs. `Total con IVA`; reemplazar `REQUIRES_CORRECTION` crudo por `Requiere corrección`; usar `formatDateTimeMx`. |
| `apps/web/src/modules/orders/views/OrdersListView.vue` | Quitar `NTag` en tarjetas (`orderStatusIndicatorStyle` + texto simple para cita fallida); corregir doble punto `• •` con separador `border-l`; bajar `Detalle →` y `Eliminar` a `quaternary`; acortar etiquetas de filtro y alinear opciones con indicadores; quitar subtítulo de relleno; usar `formatDateTimeMx`. |
| `apps/web/src/modules/sync/components/NonInvoicingPayoutPanel.vue` | Agregar `id="consolidated-payout"`; quitar `NAlert`, `NProgress`, `shadow-sm` y cajas anidadas; franja métrica de 2 columnas (`border-y divide-x`), barra Tailwind de 6 px + `%`; pluralización natural (`1 orden · 1 técnico`); encabezado `Historial` sobrio; tablas `divide-y`; quitar punto verde en `Enviada`; `Excel` en `size="tiny" quaternary`. |
| `apps/web/src/modules/sync/components/SyncScheduleDrawerLayout.vue` y `SyncOperationsView.vue` | Quitar `NTag`, `NDivider` y `shadow-sm`; resumen `Dot + Text` con conteo exacto de destinatarios activos y sin duplicar `Límite sin factura`; envolver `Enviar reportes ahora` en `NPopconfirm`; cerrar drawer solo tras guardar con éxito; renombrar drawer a `Configuración de envíos y pagos` y sección a `Correos y recordatorios`; quitar párrafos de relleno; `:show-button="false"` en límite y grilla de 2 columnas para límite/fecha. |
| `apps/web/src/modules/technicians/components/TechnicianFormDrawer.vue` | Elevar clasificación en vivo de `Factura` a `Dot + Text` (`blue` para PDF +16% IVA, `slate` para consolidado); quitar aviso redundante en `Tarifas`; agregar `:show-button="false"` en los 7 inputs de tarifa. |

## Criterios de verificación

- [ ] `pnpm --filter @puk/web typecheck` pasa sin errores.
- [ ] `pnpm --filter @puk/web test` pasa sin regresiones.
- [ ] ESLint sobre los 10 archivos modificados reporta 0 errores y 0 warnings.
- [ ] Re-captura visual (`after-*.png`) inspeccionada para los 8 flujos, confirmando cero recortes, cero doble punto `• •`, fechas `es-MX` consistentes y contraste limpio.
- [ ] `apps/web/src/modules/billing/views/BillingView.vue` permanece sin modificar y fuera de staging.
- [ ] Reporte `reporte-flujos-pagos-tecnicos.md` actualizado con comparativa Antes/Después.

## Siguiente paso

Aplicar el refactor en los 10 archivos, ejecutar verificaciones y actualizar las capturas Antes/Después.
