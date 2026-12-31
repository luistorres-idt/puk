# Propuesta funcional: control, validación y envío de facturas de técnicos

**Fecha:** 2026-12-23 · **Estado:** Definición funcional cerrada · Lista para compartir · **Área responsable:** Administración / Operaciones

Esta propuesta incorpora en cada orden de servicio finalizada un espacio para subir la factura en PDF emitida por el técnico, compararla contra el importe autorizado más el 16% de IVA y enviarla por correo al destinatario administrativo configurado. Su objetivo es evitar errores y diferencias de monto antes de procesar pagos, además de mantener respaldo centralizado e historial de quién realizó cada paso.

## 1. Qué incluye y qué queda fuera de esta fase

| Incluye en esta fase | No incluye en esta fase |
| --- | --- |
| Órdenes completadas y citas fallidas con costo mayor a `$0.00` | Recepción o validación de archivos XML (CFDI) |
| Carga de una factura en PDF por cada orden de servicio | Facturas que agrupen varias órdenes en un solo archivo |
| Cálculo automático del importe esperado: total de la orden (servicios y viáticos, sin envío DHL) + 16% de IVA | Cambios en el directorio actual de técnicos ni en su indicador actual de facturación |
| Doble validación exacta a 2 decimales (lectura automática de PDFs digitales y revisión visual de Administración) | Consulta o validación automática ante el portal del SAT |
| Respaldo del archivo PDF en la carpeta de la orden en Google Drive | Automatización de dispersiones o registros de pago bancario |
| Envío único por correo desde el sistema al destinatario administrativo ya configurado | Reenvío o sustitución de facturas una vez confirmadas como enviadas |
| Bitácora completa de quién subió, validó, reemplazó (antes del envío) o envió cada factura | Envío directo por parte de técnicos u otros perfiles operativos |
| Bloqueo definitivo en solo lectura de la factura y de los precios/reapertura de la orden una vez enviado el correo | Alteración del módulo existente de cobranza a clientes |

## 2. Cómo funcionará el proceso paso a paso

```mermaid
flowchart LR
  A["Orden finalizada"] --> B["Administracion sube PDF"]
  B --> C["Sistema pre-lee montos y muestra comparativo"]
  C --> D["Administrador confirma montos viendo el PDF"]
  D --> E{"Coincidencia exacta a 2 decimales"}
  E -->|Si| F["Envio unico por correo a Administracion y bloqueo en solo lectura"]
  E -->|No| G["Se bloquea envio y se corrige o reemplaza PDF antes de enviar"]
```

1. **Acceso en la orden finalizada:** dentro del detalle de una orden completada o una cita fallida con costo, el perfil administrador verá una nueva tarjeta de factura de técnico con el desglose esperado (subtotal de la orden, IVA del 16% y total con IVA).
2. **Carga del documento:** el administrador sube el archivo PDF entregado por el técnico. El sistema lo resguarda en Google Drive y, si el documento contiene texto seleccionable, pre-llena automáticamente el folio, subtotal, IVA y total detectados.
3. **Revisión lado a lado y doble validación:** se abre una ventana dividida con la vista previa del PDF a la izquierda y el formulario de montos a la derecha. El administrador revisa los importes (o los captura manualmente si el documento es una imagen escaneada) y ejecuta la validación exacta a 2 decimales contra el importe autorizado de la orden.
4. **Envío único por correo y bloqueo:** únicamente cuando los montos coinciden exactamente con el total esperado y no existen cambios posteriores en el precio de la orden, se habilita el botón de envío. El correo sale con el asunto *"Factura de técnico - Orden [folio] - [nombre técnico] ($[total] MXN)"*, un resumen en texto con el desglose validado (folio de la orden, técnico, folio de factura si se capturó, subtotal, IVA 16%, total con IVA y administrador que validó) y el PDF adjunto. Confirmado el envío, tanto la factura como los precios y el cierre de la orden quedan bloqueados en solo lectura (sin reemplazo, sin reenvío y sin ajustes posteriores).

## 3. Reglas de control y prevención de errores

| Escenario | Cómo responde el sistema | Beneficio |
| --- | --- | --- |
| Los montos no coinciden exactamente (a 2 decimales) con la orden + 16% de IVA | Bloquea el envío por correo y muestra la diferencia exacta por concepto (subtotal, IVA y total) para corregir o solicitar un nuevo PDF antes de enviar. | Evita aprobar o enviar facturas con cualquier diferencia, incluso de centavos. |
| PDF escaneado o fotografía sin texto seleccionable | Permite subir el archivo, informa que no fue posible extraer el texto y habilita la captura manual viendo el documento al lado, manteniendo intacta la validación matemática exacta. | No detiene la operación ante distintos proveedores de facturación sin sacrificar el control de montos. |
| Ajuste posterior al precio de la orden | Antes del envío: si aún no hay factura, se actualiza normalmente; si ya hay factura cargada o validada sin enviar, marca la validación como desactualizada e impide enviar hasta volver a validar o reemplazar el PDF. Después del envío confirmado: el ajuste de precios de la orden y su reapertura también quedan bloqueados. | Permite corregir precios antes del envío y evita cualquier discrepancia entre la orden y la factura ya enviada. |
| Factura corregida por el técnico | Permite reemplazar el PDF únicamente mientras la factura no haya sido enviada; la validación anterior se reinicia y todo queda registrado en el historial de auditoría. Tras el envío confirmado, la factura queda bloqueada en solo lectura. | Asegura la integridad de la doble validación previa y mantiene un único comprobante definitivo por orden. |
| Cita fallida sin costo (`$0.00`) o envío DHL | No habilita la carga de factura cuando la cita fallida no generó costo; el costo de envío DHL se mantiene fuera de la base del 16% de IVA. | Asegura que solo se facturen y calculen gastos que realmente corresponden al técnico. |

> [!NOTE]
> **Nota sobre formato PDF y evolución futura a XML:** esta propuesta responde al requerimiento actual de operar únicamente con PDF, incorporando doble validación para reducir el margen de error humano. El diseño queda preparado internamente para que, si en el futuro se decide recibir archivos XML (CFDI) emitidos por los técnicos, sea posible incorporar su lectura automática sin rehacer el módulo ni el proceso operativo.

## 4. Etapas de entrega sugeridas

| Etapa | Entregable visible | Resultado esperado |
| --- | --- | --- |
| Etapa 1 | Cálculo de IVA en órdenes y estructura de respaldo | Todas las órdenes finalizadas (nuevas y previas) muestran su subtotal, IVA del 16% y total con IVA de forma consistente. |
| Etapa 2 | Carga de PDF, lectura automática, doble validación y envío de correo | Flujo completo de validación estricta, resguardo en Google Drive, bitácora de acciones y envío controlado al correo administrativo. |
| Etapa 3 | Pantalla de revisión lado a lado dentro del detalle de la orden | Experiencia ágil para que Administración compare el PDF contra el importe esperado y despache el correo desde un solo lugar. |
| Etapa 4 | Pruebas integrales y liberación | Validación de escenarios reales (órdenes completadas, citas fallidas con y sin costo, PDF digital, PDF escaneado y diferencias de monto) antes de liberar. |

## 5. Políticas acordadas

- [x] **Exactitud a 2 decimales:** no se aplica margen de diferencia; subtotal, IVA (16%) y total deben coincidir exactamente con el cálculo de la orden.
- [x] **Formato del correo:** asunto estandarizado (`Factura de técnico - Orden [folio] - [nombre técnico] ($[total] MXN)`) y cuerpo con el desglose validado más el archivo PDF adjunto.
- [x] **Bloqueo definitivo tras el envío:** no se permite reemplazar ni reenviar una factura, ni ajustar los precios o reabrir la orden, una vez enviado el correo; toda corrección debe resolverse antes del envío durante la doble validación previa (salvo reintento por falla técnica en un envío que no logró confirmarse).
