# Plan técnico: facturas PDF de técnicos con doble validación y envío por correo

**Estado:** Definición cerrada · Listo para aprobar inicio de implementación · **Fecha:** 2026-12-23 · **Alcance:** `prisma` + `@puk/contracts` + `apps/api` + `apps/web` + pruebas

Este plan define la implementación del flujo para subir, validar y enviar por correo las facturas en PDF emitidas por técnicos para órdenes de servicio finalizadas. Reutiliza los componentes existentes del sistema (`Order.pricingTotal`, Google Drive mediante `DriveFolderResolver.ensureSharedOrderFolder`, `GmailClient`, `TechnicalReportSyncSchedule.adminRecipientEmail` y `AuditLog`). Ni `Technician.invoice` (`String?`) ni el modelo `Invoice` (exclusivo de cobranza a clientes) se modifican.

## 1. Reglas de negocio acordadas

| Regla | Decisión | Motivo técnico / operativo |
| --- | --- | --- |
| Campo `Technician.invoice` | Permanece como `String?` | Evita romper la sincronización vigente con Google Sheets (`directory-parser.ts`). |
| Formato de archivo | Solo PDF en esta fase | Los técnicos no cuentan actualmente con emisión de XML. El extractor se diseña detrás de un puerto para habilitar XML CFDI en el futuro sin reescribir el flujo. |
| Cardinalidad | 1 factura activa por orden (`Order`) | Relación 1:1. Se permite reemplazar el archivo únicamente antes de confirmar el envío (`emailStatus !== 'SENT'`), conservando la traza en `AuditLog`. Una vez enviada, queda inmutable. |
| Órdenes elegibles | `COMPLETED` y `FAILED_APPOINTMENT` con `pricingTotal > 0` | Ambas representan un gasto facturable; citas fallidas con costo `$0.00` quedan excluidas. |
| Base del cálculo de IVA | Únicamente `pricingTotal` (servicios + viáticos) | Excluye `dhlShippingCost`, que no forma parte del servicio facturado por el técnico. |
| Tasa de IVA | `16%` (`0.1600`) con snapshot en `Order` | Congela `pricingIvaRate`, `pricingIvaAmount` y `pricingTotalWithIva` junto al snapshot de precio existente. |
| Doble validación | Extracción automática + confirmación manual del administrador (exactitud a 2 decimales) | El backend extrae candidatos si el PDF tiene texto seleccionable; el administrador verifica/ajusta viendo el PDF lado a lado y el backend exige coincidencia exacta (`$0.00` de diferencia) contra la orden + 16% de IVA. |
| Bloqueo post-envío | Sin reenvío, sin reemplazo de PDF y sin modificación de precios/reapertura de la orden tras `emailStatus === 'SENT'` | La doble validación ocurre antes de enviar; una vez confirmado el envío por correo, tanto la factura como los precios y el cierre de la orden quedan bloqueados (`409`) para evitar discrepancias. |
| Autorización y destinatario | Solo rol `ADMIN` (`orders:manage`); envío a `adminRecipientEmail` | Reutiliza el destinatario ya configurado en `TechnicalReportSyncSchedule`. |

## 2. Flujo operativo y máquina de estados

```mermaid
flowchart LR
  A["Orden elegible (COMPLETED o FAILED_APPOINTMENT > 0)"] --> B["Subir PDF (PUT)"]
  B --> C{"Extraccion de texto"}
  C -->|Completa| D["EXTRACTED"]
  C -->|Parcial| E["PARTIAL"]
  C -->|Sin texto legible| F["UNREADABLE"]
  D --> G["PENDING_REVIEW"]
  E --> G
  F --> G
  G --> H["Revision ADMIN lado a lado (POST /validate)"]
  H -->|Coincide exacto a 2 decimales| I["VALIDATED"]
  H -->|Diferencia en montos| J["MISMATCH"]
  J -->|Corregir montos o reemplazar PDF antes de enviar| G
  I -->|Envio unico a adminRecipientEmail| K["POST /send"]
  K -->|Confirmado por Gmail| L["SENT (inmutable / solo lectura)"]
  K -->|Error sin confirmacion| M["FAILED (permite reintento)"]
```

- **Cambio de precio antes del envío:** mientras no exista factura o `emailStatus !== 'SENT'`, el ajuste de precios de la orden sigue habilitado. Si aún no hay factura subida, la orden simplemente actualiza su snapshot (`pricingTotal`, `pricingIvaAmount`, `pricingTotalWithIva` y `pricingVersion`); si ya hay factura cargada o validada sin enviar y `Order.pricingVersion` aumenta, el estado calculado marca `isPricingStale = true` y bloquea el envío hasta volver a validar o reemplazar el PDF contra el nuevo snapshot.
- **Reemplazo previo al envío:** mientras `emailStatus !== 'SENT'`, subir un nuevo PDF sobre la misma orden reinicia `validationStatus` a `PENDING_REVIEW`, `emailStatus` a `NOT_SENT` y registra el reemplazo (incluyendo el `objectKey` o `checksum` previo) en `AuditLog`.
- **Bloqueo definitivo post-envío:** una vez confirmado `emailStatus === 'SENT'`, no se permite reemplazar el PDF, revalidar montos, reenviar el correo, ajustar precios de la orden ni reabrir la orden por corrección (`409 ORDER_PRICING_LOCKED_BY_SENT_INVOICE`). Solo si un intento previo quedó en `FAILED` (error técnico sin confirmación de Gmail) se habilita un nuevo intento de envío.

## 3. Diseño de base de datos y migración

Archivo a modificar en implementación: `prisma/schema.prisma`, más migración SQL dedicada.

### 3.1. Cambios en `Order`

Agregar columnas de snapshot fiscal y la relación opcional 1:1:

- `pricingIvaRate Decimal? @default(0.1600) @db.Decimal(5, 4)`
- `pricingIvaAmount Decimal? @db.Decimal(10, 2)`
- `pricingTotalWithIva Decimal? @db.Decimal(10, 2)`
- `technicianInvoice TechnicianInvoice?`

**Backfill SQL en la migración** para órdenes existentes con `pricingTotal IS NOT NULL`:

```sql
UPDATE "Order"
SET
  "pricingIvaRate" = 0.1600,
  "pricingIvaAmount" = ROUND("pricingTotal" * 0.16, 2),
  "pricingTotalWithIva" = ROUND("pricingTotal" + ROUND("pricingTotal" * 0.16, 2), 2)
WHERE "pricingTotal" IS NOT NULL;
```

### 3.2. Nuevos enums

- `TechnicianInvoiceExtractionStatus`: `EXTRACTED`, `PARTIAL`, `UNREADABLE`
- `TechnicianInvoiceValidationStatus`: `PENDING_REVIEW`, `VALIDATED`, `MISMATCH`
- `TechnicianInvoiceEmailStatus`: `NOT_SENT`, `SENT`, `FAILED`

### 3.3. Nuevo modelo `TechnicianInvoice`

| Grupo | Campo | Tipo Prisma | Notas |
| --- | --- | --- | --- |
| Identidad | `id` | `String @id @default(uuid()) @db.Uuid` | Identificador interno del registro. |
| Relación | `orderId` | `String @unique @db.Uuid` | FK a `Order` con `onDelete: Cascade`. Garantiza 1 factura activa por orden. |
| Archivo en Drive | `fileName` | `String` | Nombre saneado del PDF original. |
| Archivo en Drive | `objectKey` | `String @unique` | ID del archivo en Google Drive dentro de la carpeta compartida de la orden. |
| Archivo en Drive | `mimeType` | `String @default("application/pdf")` | Solo se acepta PDF válido. |
| Archivo en Drive | `sizeBytes` | `Int` | Tamaño real verificado (`<= 15 MiB`). |
| Archivo en Drive | `checksum` | `String` | Hash SHA-256 del contenido binario. |
| Extracción | `extractionStatus` | `TechnicianInvoiceExtractionStatus` | Resultado del extractor automático. |
| Extracción | `extractedSubtotal` | `Decimal? @db.Decimal(10, 2)` | Candidato detectado en el PDF. |
| Extracción | `extractedIva` | `Decimal? @db.Decimal(10, 2)` | Candidato detectado en el PDF. |
| Extracción | `extractedTotal` | `Decimal? @db.Decimal(10, 2)` | Candidato detectado en el PDF. |
| Extracción | `extractedFolio` | `String?` | Candidato de folio detectado en el PDF. |
| Validación | `invoiceFolio` | `String?` | Folio confirmado por el administrador. |
| Validación | `confirmedSubtotal` | `Decimal? @db.Decimal(10, 2)` | Subtotal confirmado en el formulario. |
| Validación | `confirmedIva` | `Decimal? @db.Decimal(10, 2)` | IVA confirmado en el formulario. |
| Validación | `confirmedTotal` | `Decimal? @db.Decimal(10, 2)` | Total confirmado en el formulario. |
| Validación | `expectedPricingVersion` | `Int?` | Snapshot `Order.pricingVersion` usado al validar. |
| Validación | `expectedSubtotal` | `Decimal? @db.Decimal(10, 2)` | `Order.pricingTotal` al momento de validar. |
| Validación | `expectedIva` | `Decimal? @db.Decimal(10, 2)` | `Order.pricingIvaAmount` al momento de validar. |
| Validación | `expectedTotal` | `Decimal? @db.Decimal(10, 2)` | `Order.pricingTotalWithIva` al momento de validar. |
| Validación | `validationStatus` | `TechnicianInvoiceValidationStatus @default(PENDING_REVIEW)` | Estado de la doble validación. |
| Validación | `validationNotes` | `String?` | Observaciones o detalle de diferencias. |
| Validación | `validatedById` | `String? @db.Uuid` | Relación `TechnicianInvoiceValidator` con `User`. |
| Validación | `validatedAt` | `DateTime? @db.Timestamptz(3)` | Marca de tiempo de la última validación. |
| Correo | `emailStatus` | `TechnicianInvoiceEmailStatus @default(NOT_SENT)` | Estado del último intento de envío. |
| Correo | `sentToEmail` | `String?` | Snapshot del `adminRecipientEmail` utilizado. |
| Correo | `sentAt` | `DateTime? @db.Timestamptz(3)` | Fecha/hora del último envío exitoso. |
| Correo | `sentById` | `String? @db.Uuid` | Relación `TechnicianInvoiceSender` con `User`. |
| Correo | `lastMessageId` | `String?` | ID de mensaje devuelto por Gmail. |
| Auditoría | `uploadedById` | `String @db.Uuid` | Relación `TechnicianInvoiceUploader` con `User`. |
| Auditoría | `createdAt` | `DateTime @default(now()) @db.Timestamptz(3)` | Creación del registro. |
| Auditoría | `updatedAt` | `DateTime @updatedAt @db.Timestamptz(3)` | Última modificación. |

Relaciones inversas en `User`: `uploadedTechnicianInvoices`, `validatedTechnicianInvoices` y `sentTechnicianInvoices`, usando los nombres de relación `TechnicianInvoiceUploader`, `TechnicianInvoiceValidator` y `TechnicianInvoiceSender` (con `onDelete: Restrict` para `uploadedBy` y `onDelete: SetNull` para `validatedBy` y `sentBy`).

## 4. Motor de precios y read models

- **`apps/api/src/modules/orders/pricing.ts`:** extender `CalculatedOrderPricing` con `ivaRate` (`new Prisma.Decimal('0.1600')`), `ivaAmount = roundToTwoDecimals(total.times(ivaRate))` y `totalWithIva = roundToTwoDecimals(total.plus(ivaAmount))`. Mantener la validación de rango persistible en `calculatePersistableOrderPricing` incluyendo `ivaAmount` y `totalWithIva`.
- **Puntos de persistencia a actualizar (4):**
  1. `apps/api/src/modules/execution/order-finalization.service.ts` → `completeOrder`
  2. `apps/api/src/modules/execution/order-finalization.service.ts` → `failAppointment`
  3. `apps/api/src/modules/execution/order-finalization.service.ts` → `requireCorrection` (agregar guard: rechazar con `409 ORDER_PRICING_LOCKED_BY_SENT_INVOICE` si existe `technicianInvoice` con `emailStatus === 'SENT'`)
  4. `apps/api/src/modules/orders/order-pricing.service.ts` → `updateOrderPricing` (agregar guard: rechazar con `409 ORDER_PRICING_LOCKED_BY_SENT_INVOICE` si existe `technicianInvoice` con `emailStatus === 'SENT'`)
- **Nota sobre tarifas del catálogo de técnicos:** modificar tarifas en `Technician` (`technicians.service.ts`) no altera órdenes ya finalizadas porque estas conservan su propio snapshot de precios; solo aplica a órdenes nuevas o a recálculos manuales permitidos antes de `emailStatus === 'SENT'`.
- **Read models:** actualizar `apps/api/src/modules/orders/order-read-models.ts` y `packages/contracts/src/order-read-models.ts` para seleccionar y exponer `pricingIvaAmount` y `pricingTotalWithIva` (como `string | null`, consistente con `pricingTotal`).

## 5. Contratos compartidos (`packages/contracts`)

Crear `packages/contracts/src/technician-invoices.ts` usando Valibot y exportarlo desde `packages/contracts/src/index.ts`:

- `TechnicianInvoiceExtractionStatusSchema`: picklist `'EXTRACTED' | 'PARTIAL' | 'UNREADABLE'`.
- `TechnicianInvoiceValidationStatusSchema`: picklist `'PENDING_REVIEW' | 'VALIDATED' | 'MISMATCH'`.
- `TechnicianInvoiceEmailStatusSchema`: picklist `'NOT_SENT' | 'SENT' | 'FAILED'`.
- `ValidateTechnicianInvoiceSchema`: objeto estricto con `subtotal`, `iva`, `total` (números finitos no negativos con hasta 2 decimales y límite `99_999_999.99`), `invoiceFolio` opcional/nullable (hasta 100 caracteres) y `notes` opcional/nullable (hasta 1000 caracteres).
- `TechnicianInvoiceSummarySchema`: representación serializada del registro `TechnicianInvoice` (montos decimales como `string | null`, fechas ISO, estados y metadatos del archivo).
- `TechnicianInvoiceContextSchema`: incluye `eligible` (`boolean`), `ineligibleReason` (`string | null`), `expectedPricing` (`{ pricingVersion, subtotal, ivaRate, ivaAmount, totalWithIva } | null`), `isPricingStale` (`boolean`), `adminRecipientEmail` (`string | null`), `emailConfigured` (`boolean`) e `invoice` (`TechnicianInvoiceSummary | null`).
- `SendTechnicianInvoiceEmailResultSchema`: `{ attemptId, status: 'SENT' | 'FAILED', recipient, messageId?, failureCode?: 'DELIVERY_UNCONFIRMED' }`.

## 6. Nuevo módulo backend (`apps/api/src/modules/technician-invoices/`)

### 6.1. Estructura de archivos

| Archivo | Responsabilidad |
| --- | --- |
| `pdf-invoice-extractor.ts` | Define la interfaz `PdfTextExtractorPort`, un adaptador basado en `unpdf` y el parser de montos MXN (`Subtotal`, `IVA`, `Total`, folio). Degrada limpiamente a `UNREADABLE` en PDFs escaneados o sin texto seleccionable sin bloquear la carga. |
| `technician-invoice.storage.ts` | Valida firma binaria `%PDF-`, límite máximo de `15 MiB` y genera `checksum` SHA-256. Almacena, reemplaza y recupera el archivo en Google Drive dentro de la carpeta de la orden vía `DriveFolderResolver.ensureSharedOrderFolder`. |
| `technician-invoice.service.ts` | Orquesta `getContext`, `upload`, `validate`, `getFile` y `sendEmail`. Aplica reglas de elegibilidad, calcula `isPricingStale`, impide enviar si `validationStatus !== 'VALIDATED'` o si `isPricingStale === true`, y replica el patrón de auditoría `ATTEMPTED` → `SENT` / `FAILED` de `ReportEmailService` sin filtrar errores crudos del proveedor. |
| `technician-invoices.router.ts` | Expone las rutas Express bajo `/api/v1/orders/:id/technician-invoice`, todas protegidas por `requireAccess` y `authorize('orders:manage')`. |
| `index.ts` | Reexporta servicio y factory del router. |

### 6.2. Endpoints API

| Método | Ruta | Entrada | Comportamiento y respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/v1/orders/:id/technician-invoice` | `params.id` (UUID) | Devuelve `TechnicianInvoiceContext` con elegibilidad, montos esperados, estado de obsolescencia, destinatario configurado y factura actual. |
| `PUT` | `/api/v1/orders/:id/technician-invoice` | `express.raw` (`application/pdf`, `application/octet-stream`, `limit: '15mb'`) + header `X-File-Name` | Valida orden elegible y cabecera `%PDF-`; rechaza con `409 TECHNICIAN_INVOICE_LOCKED_AFTER_SEND` si `emailStatus === 'SENT'`. Sube a Drive, ejecuta extracción de texto, crea/reemplaza registro en `PENDING_REVIEW` y audita. |
| `GET` | `/api/v1/orders/:id/technician-invoice/file` | `params.id` (UUID) | Devuelve el PDF con `Content-Type: application/pdf`, `Content-Disposition: inline; filename="..."` y `Cache-Control: private, no-store`. |
| `POST` | `/api/v1/orders/:id/technician-invoice/validate` | `ValidateTechnicianInvoiceSchema` | Rechaza con `409 TECHNICIAN_INVOICE_LOCKED_AFTER_SEND` si `emailStatus === 'SENT'`. Compara `subtotal`, `iva` y `total` confirmados con coincidencia exacta a 2 decimales (`$0.00` de diferencia) contra el snapshot vigente de la orden. Marca `VALIDATED` o `MISMATCH` con detalle exacto de diferencias y audita. |
| `POST` | `/api/v1/orders/:id/technician-invoice/send` | Sin cuerpo obligatorio | Rechaza con `409 TECHNICIAN_INVOICE_ALREADY_SENT` si `emailStatus === 'SENT'`. Exige `validationStatus === 'VALIDATED'`, `!isPricingStale`, `GmailClient` configurado y `adminRecipientEmail` definido. Envía el PDF adjunto y registra auditoría `ATTEMPTED` → `SENT` / `FAILED`. |

**Plantilla de correo definida:**

- **Asunto:** `Factura de técnico - Orden <folio> - <nombre técnico> ($<total> MXN)`
- **Cuerpo (texto plano en español neutro):**
  - Folio de la orden.
  - Nombre del técnico (y clave externa si existe).
  - Folio de factura (si se capturó durante la validación).
  - Desglose de importes validados en MXN: Subtotal, IVA (16%) y Total con IVA.
  - Usuario administrador que validó la factura.
  - Mención al archivo PDF adjunto.

### 6.3. Cableado y OpenAPI

- `apps/api/src/server.ts`: instanciar `TechnicianInvoiceService` reutilizando `prisma`, `driveStorage`, `technicalReportSyncSchedule` y `gmailSender`.
- `apps/api/src/app.ts`: montar el router de facturas de técnicos bajo `/api/v1/orders` (junto a `createReportsRouter`).
- `apps/api/src/docs/openapi.ts` y `apps/api/src/docs/openapi.contract.test.ts`: registrar y validar los 5 endpoints en el contrato OpenAPI.

## 7. Diseño Frontend (`apps/web/src/modules/orders/`)

| Archivo | Responsabilidad |
| --- | --- |
| `technician-invoice.api.ts` | Llamadas tipadas a los 5 endpoints usando el cliente HTTP compartido y `arrayBuffer`/`blob` para el PDF. |
| `useTechnicianInvoice.ts` | Composable/queries para cargar contexto, subir PDF, validar montos, disparar envío y administrar errores de API. |
| `components/TechnicianInvoiceCard.vue` | Tarjeta ubicada debajo de `OrderReportCard.vue` en `OrderDetailView.vue`. Visible solo para `ADMIN` cuando la orden está en `COMPLETED` o `FAILED_APPOINTMENT`. Muestra elegibilidad, desglose esperado (`Subtotal`, `IVA 16%`, `Total`), estado de factura/correo, acción para subir o reemplazar PDF (solo si `emailStatus !== 'SENT'`), botón para abrir revisión y botón para enviar a `adminRecipientEmail`. Una vez en `SENT`, oculta/deshabilita carga, reemplazo y envío dejando solo consulta/descarga del PDF y metadatos del envío. En `OrderDetailView.vue`, cuando `emailStatus === 'SENT'`, también se deshabilitan u ocultan **Ajustar Precios** y **Solicitar corrección** con un indicador visual de bloqueo por factura enviada. |
| `components/TechnicianInvoiceReviewModal.vue` | Modal de revisión lado a lado: a la izquierda vista previa del PDF en `<iframe>` alimentada por blob URL (revocada al cerrar con `releasePrivateFileUrl`); a la derecha formulario con valores pre-extraídos (en solo lectura cuando `emailStatus === 'SENT'`), banner informativo si `extractionStatus` es `PARTIAL` o `UNREADABLE`, tabla comparativa contra los montos esperados de la orden y aviso si `isPricingStale` es verdadero. |

## 8. Decisiones y adiciones técnicas confirmadas

| Detalle | Decisión / propuesta | Por qué importa | Estado |
| --- | --- | --- | --- |
| Exactitud monetaria | Coincidencia exacta a 2 decimales (`$0.00` de diferencia) en Subtotal, IVA y Total | Elimina ambigüedades contables: cualquier discrepancia, incluso de `$0.01`, se marca como `MISMATCH`. | Confirmado por usuario |
| Plantilla de correo | Asunto `Factura de técnico - Orden <folio> - <nombre técnico> ($<total> MXN)` y cuerpo estructurado en texto plano | Estandariza la recepción en Administración con el resumen completo del gasto validado. | Confirmado por usuario |
| Bloqueo post-envío | Factura inmutable y precios/reapertura de la orden bloqueados tras `emailStatus === 'SENT'` (sin reemplazo, sin revalidación, sin reenvío, sin ajuste de precios ni corrección; `409`) | La doble validación ocurre antes del envío y garantiza un único comprobante enviado sin discrepancias posteriores con la orden. | Confirmado por usuario |
| Cambio de precio previo al envío | Guardar `expectedPricingVersion`: si no hay factura o no se ha enviado, se permiten ajustes; si ya había factura cargada/validada sin enviar, marca `isPricingStale = true` y bloquea el envío hasta revalidar o reemplazar | Permite ajustar libremente antes de enviar e impide despachar una factura validada contra un importe obsoleto. | Confirmado por usuario |
| Almacenamiento y límite | Guardar en Google Drive (carpeta de la orden), verificar `%PDF-` y tope de `15 MiB` | Reutiliza la infraestructura existente y asegura margen bajo el límite de `20 MiB` de Gmail. | Propuesto |
| Backfill histórico | Poblar `pricingIvaRate`, `pricingIvaAmount` y `pricingTotalWithIva` en la migración SQL | Evita mostrar valores `null` al abrir órdenes finalizadas previas a este cambio. | Propuesto |
| Librería de lectura PDF | Usar `unpdf` detrás del puerto `PdfTextExtractorPort` | Compatible con Node 24 ESM sin binarios nativos y reemplazable fácilmente en pruebas o ante futura migración a XML. | Propuesto |

## 9. Checkpoints de implementación y verificación

| Checkpoint | Entrega | Criterio de salida |
| --- | --- | --- |
| C1 · Datos y precios | Migración Prisma, backfill SQL, cálculo de IVA en `pricing.ts`, actualización de los 4 puntos de persistencia y read models | Tests unitarios de `pricing.ts` cubren IVA 16% y redondeo; cliente Prisma generado sin errores. |
| C2 · Contratos | `packages/contracts/src/technician-invoices.ts`, extensión de `order-read-models.ts` y tests Valibot | `pnpm --filter @puk/contracts test` en verde. |
| C3 · Backend | Módulo `technician-invoices/`, guards post-envío en `order-pricing.service.ts` y `order-finalization.service.ts`, cableado en `app.ts`/`server.ts` y documentación OpenAPI | Tests unitarios de extractor (PDF digital generado con `pdfkit` y PDF sin texto), servicio (elegibilidad, `FAILED_APPOINTMENT` con costo vs `$0`, coincidencia exacta y diferencia de `$0.01` marcada como `MISMATCH`, `isPricingStale`, correo bloqueado/enviado/fallido, e inmutabilidad `409` en `PUT`/`validate`/`send` tras `SENT`), tests de `409 ORDER_PRICING_LOCKED_BY_SENT_INVOICE` en `updateOrderPricing` y `requireCorrection` cuando la factura está en `SENT`, y router RBAC (`ADMIN` vs `BILLING`/`TECHNICIAN`). |
| C4 · Frontend | `technician-invoice.api.ts`, `useTechnicianInvoice.ts`, tarjeta y modal lado a lado en `OrderDetailView.vue` | Tests web de estado/acciones y limpieza de blob URL al cerrar el modal. |
| C5 · Verificación final | Suite completa y validación OpenAPI | Sin errores de tipos ni regresiones en contratos, API ni Web. |

Comandos de verificación previstos al ejecutar la implementación:

```bash
pnpm --filter @puk/contracts test
pnpm --filter @puk/api test
pnpm --filter @puk/api typecheck
pnpm --filter @puk/api docs:validate
pnpm --filter @puk/web test
pnpm --filter @puk/web typecheck
```

## 10. Riesgos técnicos y mitigaciones

| Riesgo | Impacto | Mitigación |
| --- | --- | --- |
| Variación de layout en PDFs de distintos facturadores | Falsos positivos o campos faltantes en la extracción | La extracción solo prellena sugerencias; la confirmación visual del administrador y la validación matemática en backend son obligatorias antes de habilitar el envío. |
| PDF escaneado o compuesto solo por imagen | El extractor devuelve `UNREADABLE` | La subida no falla; la interfaz muestra un aviso y habilita captura manual viendo el PDF al lado. |
| Ajuste de tarifas después de validar o enviar | Antes de enviar se despacharía un comprobante obsoleto; después de enviar rompería la coincidencia entre orden y factura | Comparación estricta `expectedPricingVersion === order.pricingVersion` antes de `SENT` (bloquea envío hasta revalidar), y bloqueo duro `409 ORDER_PRICING_LOCKED_BY_SENT_INVOICE` en `updateOrderPricing` y `requireCorrection` una vez `SENT`. |
| Falla o timeout de Gmail durante el envío | Incertidumbre de si el correo salió | Registro previo `ATTEMPTED` en `AuditLog`, sin reintento automático, y estado `FAILED` con código genérico `DELIVERY_UNCONFIRMED`. |
| Carga de archivos no válidos o excesivamente grandes | Errores de memoria o rechazo por límite de Gmail | Verificación de firma `%PDF-`, tope de `15 MiB` en `express.raw` y almacenamiento directo en Google Drive. |
