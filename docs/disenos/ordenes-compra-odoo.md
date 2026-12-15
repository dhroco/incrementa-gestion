# Dominio · órdenes de compra en Odoo desde contratos firmados

> Diseño de Ignacio (arquitecto), 14-dic-2026. Decisiones de David, mismo día. **Rediseño del 15-dic:** el tipo de
> documento (factura o boleta de honorarios) va en la plantilla, los impuestos van por empresa y la boleta se calcula
> con gross-up (ver «Decisiones», puntos 7 a 10, «Cálculo de la OC» y el mapeo). Lo que contradiga esto en el resto
> del texto quedó superado. Contexto de origen:
> `docs/ordenes-compra-odoo/contexto-arquitecto.md` (rama `david/odoo-preprod`).

## Qué es

Después de que un contrato se firma, hoy alguien busca al proveedor en Odoo, lo crea si no existe,
crea la orden de compra (OC), la confirma y la envía. Gestión pasa a hacerlo, con reglas fijas, desde
la web y desde el MCP (Claude Desktop). La regla del proyecto: lo que se puede hacer por MCP se puede
hacer en la web.

## Decisiones (David, 14-dic)

1. **Gestión habla con Odoo; Claude solo llama herramientas del MCP de Gestión** (alternativa D del
   contexto). Un adaptador Odoo y un servicio de OC dentro del backend aplican el mapeo, la
   idempotencia y la trazabilidad. Se descartó el MCP genérico de terceros (A) y la OC automática al
   firmar (C, queda como evolución sobre esta base).
2. **La clave de API de Odoo se guarda cifrada en PostgreSQL** (AES-256-GCM). La clave maestra
   `ODOO-CLAVE-CIFRADO` vive en Key Vault y llega como variable al backend y al MCP, igual que
   `DATABASE-URL`. No se escribe en Key Vault desde la aplicación: eso exigiría darle al backend
   permiso de escritura sobre el vault que guarda todos los secretos, y el MCP es otra Container App
   que también lo necesitaría. Cambiar la clave de Odoo desde la web no requiere reiniciar nada.
3. **No hay columna de monto.** El monto sale de una función pura según una **regla por plantilla**
   (`amount_source`): `precio_numero`, `pago_dinero_numero` o `none` (no corresponde OC). El monto se
   congela en el registro de la OC al generarla.
4. **Una conexión global** a Odoo. La equivalencia empresa de Gestión ↔ compañía de Odoo va en los
   parámetros.
5. **v1 solo CLP, solo Chile.** México y USD quedan fuera (confirmado).
6. **Pre-prod apunta al Odoo de prueba de Azure** (`http://ca-odoo-preprod`, base `odoo_preprod`). El
   staging de Odoo.sh es solo para las pruebas finales antes de producción. **Nota del 15-dic:** el Odoo que
   ya existe en `incrementa.odoo.com` es el real (producción); el staging aún no tiene usuario. Se usa solo
   para consultas de solo lectura con una clave temporal, nunca para crear órdenes.
7. **El tipo de documento sale de la plantilla, no del tipo de proveedor** (David, 15-dic). Cada plantilla define el
   monto (`amount_source`) y el `document_type`: `factura` o `boleta_honorarios`. La pantalla puede sugerirlo
   (empresa → factura, persona natural → boleta), pero la sugerencia no se aplica sola: decide una persona. Una
   plantilla que genera OC no está «Configurada» hasta tener monto y tipo de documento.
8. **Los impuestos van por empresa y por tipo de documento:** `tax_invoice_id` (IVA de compras) y `tax_fee_id`
   (retención de honorarios), elegidos de las listas que se leen de Odoo. Se eliminan las listas por tipo de
   proveedor. El porcentaje de la retención **se lee del impuesto en Odoo**, no está en el código.
9. **Cálculo según el documento:** factura = el monto del contrato es el neto y la línea lleva el IVA; boleta =
   gross-up, la línea es monto ÷ (1 − r) para que, descontada la retención, el proveedor reciba el monto del
   contrato. Redondeo al peso más cercano (confirmado con la OC real P03728).
10. **Las pantallas** de parámetros son web solamente (el MCP solo tiene una consulta de lectura). Una sola
    pantalla con dos listas con scroll (Empresas y Plantillas) y un detalle por fila. Se edita solo en la web.

## Lo verificado (no es suposición)

En el código de Gestión:
- **No existe número de contrato.** `draft_document` solo tiene UUID y `file_name`. Referencia en
  Odoo (ajustada el 15-dic): `origin` = id del contrato (llave de idempotencia) y `partner_ref` = texto legible para
  el proveedor.
- **El precio se guarda ya formateado** en `contract_overrides` (`$580.000`; en USD, `US$1,290`), con el
  prefijo de la moneda de la plantilla (comprobado en la base de prod el 14-dic: todos los valores son
  `$…`; los de «Canje más Pago» traen además `pago_dinero_numero`, p. ej. `$50.000` de canje y
  `$900.000` de dinero). Para leerlo hay que quitar el prefijo y usar el parser estricto
  `parsePriceInput` (`documentBuilderService.js`, ya exportado): solo enteros con un solo tipo de
  separador de miles.
- **En «Canje más Pago»** `precio_numero` es el valor del canje y el dinero real es
  `pago_dinero_numero`. En las de solo canje no hay dinero. Por eso la columna única era ambigua.
- Solo existen CLP y USD (`template.currency_code`). El contrato firmado es
  `draft_document.status = 'signed'` (firma Firme o firma interna) y `document.signed_at`.
- **El MCP actúa con el perfil `MCP_SERVICE` (manage/all, sin login en prod):** no hay identidad de
  persona ni permisos finos. Consecuencia: `via='mcp'` y sin usuario en el historial, y la
  protección de «enviar» no puede ser un permiso sino el diseño de la herramienta (pide el correo
  destino y debe coincidir).
- El backend no tiene cliente de Key Vault; los secretos entran como variables en
  `containerapps.bicep` (`secretosDe`, `nombresSecretos`). Los permisos son filas `role_permissions`
  contra `backend/config/permissionsCatalog.js`; los menús, el menú (`MENU_CONFIG`; la tabla `navigation_node` ya no existe, no hay migración de navegación).

En el Odoo de prueba de pre-prod (14-dic, con la clave de Key Vault; los datos de prueba se borraron):
- **JSON-2** responde como dice el contexto. Los errores traen `{name, message, arguments, context,
  debug}`; **`debug` trae el traceback y nunca se reenvía al usuario ni se guarda.**
- **RUT:** Odoo lo guarda como `11111111-1` (sin puntos, con guion) cuando se manda
  `l10n_latam_identification_type_id` = RUT (id 4 en esta base; se busca por nombre `RUT` y país Chile,
  no por id) y `country_id` Chile. Buscar con `vat = '11111111-1'` lo encuentra; con puntos o con
  prefijo `CL` no. El adaptador busca con el formato canónico y, de respaldo, con puntos.
- **Flujo completo probado a mano:** crear contacto → crear OC (`purchase.order.create` con
  `order_line` en comando `[0,0,{…}]`) → `button_confirm` (estado `purchase`) → envío con
  `purchase.order.action_rfq_send` (devuelve el contexto del asistente) → `mail.compose.message.create`
  con ese contexto (`default_*`) → `action_send_mail`. Resultado: mensaje con el PDF
  «Purchase Order - P00001.pdf» adjunto. La plantilla de correo de OC confirmada es
  `Purchase: Purchase Order` (se elige en los parámetros por nombre).
- **El usuario técnico no puede leer `mail.mail`** (solo Administrador): «enviada» significa
  «Odoo aceptó el envío», no «entregada». Así se muestra en la web y en el MCP.
- El Odoo de prueba trae una compañía «My Company» de Estados Unidos, en USD, con CLP inactiva y sin
  impuestos chilenos. **La preparación del Odoo de prueba (compañía chilena en CLP, impuestos de
  compra, un producto de servicio) la hago yo** antes de probar en pre-prod; no es parte de los
  recortes.

## Modelo de datos (tablas en inglés y singular)

| Tabla | Para qué | Notas |
|---|---|---|
| `odoo_connection` | La conexión global (una sola fila). | `base_url`, `database_name`, `login`, `api_key_encrypted`, `api_key_expires_at` (fecha que escribe el admin, para avisar antes de que venza), `is_active` (false por defecto), `last_test_at/ok/message`, auditoría. |
| `purchase_order_company_setting` | Una fila por empresa de Gestión. | `company_id` (único), `odoo_company_id`, `odoo_company_name`, `default_product_id`, `tax_invoice_id` (IVA de compras) y `tax_fee_id` (retención de honorarios), `mail_template_id` (opcional hasta el recorte de envío). Los nombres de Odoo se guardan para mostrar sin consultar. **Estado:** «Configurada» si tiene compañía, producto y los dos impuestos. |
| `purchase_order_template_rule` | Regla por plantilla. | `template_id` (único), `amount_source` (`precio_numero` / `pago_dinero_numero` / `none`), `document_type` (`factura` / `boleta_honorarios`; nulo con `none`), `product_id` opcional (reemplaza al de la empresa). Sin regla, o con regla sin tipo de documento = «Pendiente»: no se puede generar OC con esa plantilla. |
| `purchase_order` | Una OC por contrato. | `draft_document_id` (índice único parcial mientras `status <> 'cancelled'`), `company_id`, `supplier_id`, `status` (`pending`, `draft`, `confirmed`, `sent`, `cancelled`), `odoo_partner_id`, `odoo_po_id`, `odoo_po_name`, `document_type`, `contract_amount`, `line_amount`, `tax_amount` (con signo), `total_amount` (enteros), `tax_id`, `tax_rate`, `currency_code`, `amount_source`, `request_snapshot` (JSONB: producto, impuestos, descripción), `error_step` (`partner`/`order`/`confirm`/`send`), `error_code`, `error_message`, `claimed_at`, fechas y quién de generada/confirmada/enviada, `requested_via` (`web`/`mcp`). `cancelled` queda reservado: la v1 no tiene la acción. |
| `purchase_order_attempt` | Historial de intentos. | `purchase_order_id`, `action` (`generate`/`confirm`/`send`), `ok`, `error_code`, `message`, `via`, `user_profile_id` (nulo desde el MCP), `created_at`. |

Estado visto desde el contrato: **sin OC** (no hay fila) · **en proceso/con error** (`pending`, con o sin
`error_*`) · **borrador** · **confirmada** · **enviada**.

## Mapeo (Gestión → Odoo)

| Gestión | Odoo | Regla |
|---|---|---|
| Documento del proveedor (RUT) | `res.partner.vat` + `l10n_latam_identification_type_id` (RUT) | Llave de búsqueda, `active_test=false`. Formato canónico `NNNNNNNN-D` con la K en mayúscula; de respaldo, con puntos. Más de un resultado = error `ODOO_PARTNER_AMBIGUOUS`; no se elige. |
| Nombre / razón social | `name` | Solo al **crear**. Un contacto existente no se modifica; si su correo difiere del de Gestión, la previsualización lo avisa. |
| Tipo de proveedor | `is_company` | Empresa = true, persona natural = false. |
| Correo, teléfono, país | `email`, `phone`, `country_id` (Chile) | El correo del contacto es el destino del envío. |
| Empresa del contrato | `purchase.order.company_id` | Por `purchase_order_company_setting`; se manda `context.allowed_company_ids`. |
| Contrato | `origin` = id del contrato; `partner_ref` = texto legible «Influencers <cliente> campaña <mes> <año>» | La «Referencia de su pedido» es la que ve el proveedor. Antes de crear se busca por `origin` y se adopta lo que ya exista. |
| Comprador | `user_id` | La persona que genera la OC desde la web, buscada en Odoo por su correo; si no existe (o desde el MCP) sale el usuario técnico. |
| Fecha esperada | `date_planned` | Último día del mes de ejecución, si el texto del contrato se reconoce; si no, no se envía. |
| Términos de pago | — | No se envían (las OC reales salen sin términos). |
| Moneda | `currency_id` (CLP) | Plantilla en USD = `OC_MONEDA_NO_SOPORTADA`. CLP inactiva en Odoo = `ODOO_MONEDA_INACTIVA`. |
| Monto | `price_unit`, cantidad 1 | `resolvePayableAmount` da el monto del contrato; `computeOrderLine` lo convierte en la línea según el tipo de documento (ver «Cálculo de la OC»). |
| Producto | `product_id` | El de la regla de la plantilla o, si no hay, el de la empresa. |
| Descripción de la línea | `name` | Dos líneas: el nombre del producto y, debajo, «<N> reels · <proveedor> · <cliente/marca> · <mes de ejecución>». |
| Impuestos | `tax_ids` | Uno: el de factura o el de boleta de la **empresa**, según el tipo de documento de la plantilla. |

## Cálculo de la OC (15-dic)

| Documento | Línea (`price_unit`) | Impuesto | Total de la OC |
|---|---|---|---|
| Factura | monto del contrato (neto) | + IVA de compras (hoy 19 %) | neto + IVA |
| Boleta de honorarios | monto ÷ (1 − r), al peso más cercano | − retención (r = % del impuesto en Odoo, hoy 15,25 %) | línea − retención = monto del contrato |

Ejemplos reales: boleta de $100.000 → línea $117.994, retención $17.994 (OC P03728); factura neta de $925.000 →
IVA $175.750, total $1.100.750 (OC P03771). El porcentaje se lee de Odoo en cada previsualización; la retención es
un impuesto de porcentaje negativo (se usa el valor absoluto). Odoo recalcula los impuestos: si su total difiere
del esperado, la OC queda en borrador con el aviso `OC_TOTAL_DIFIERE`. Si la plantilla está pendiente o a la
empresa le falta el impuesto que ese documento exige, no se genera y el mensaje dice qué falta (web y MCP).

## Reglas

- Solo contratos con `draft_document.status = 'signed'`.
- Un contrato, una OC vigente. Generar de nuevo devuelve la que existe (idempotente).
- La OC se crea en **borrador**; confirmar y enviar son pasos separados y explícitos.
- Cada paso guarda su resultado antes de seguir (las llamadas a Odoo no son transaccionales entre
  sí) y un fallo guarda `error_step`, `error_code` y un mensaje en español. **Reintentar** repite
  desde el paso que falló.
- Un reclamo de 2 minutos (`claimed_at`) evita que dos pedidos simultáneos creen dos OC: el segundo
  recibe `OC_EN_PROCESO`; pasado ese tiempo se adopta el trabajo a medias.
- Errores de Odoo: se traducen a códigos propios y mensajes en español; el texto original de Odoo
  se guarda recortado en el intento, sin `debug`. Tiempo máximo de 20 s por llamada, sin reintentos
  automáticos en escrituras.
- **Seguridad de la conexión:** en producción la URL debe ser `https`; fuera de producción se admite
  `http`. Se rechazan URLs con credenciales, con consulta, y los destinos de metadatos de la nube
  (`169.254.*`). La clave de API no se devuelve nunca por la API, no se registra y no va en
  mensajes de error. Se muestra solo «configurada, actualizada el …» y su vencimiento.
- Avisar cuando falten 30 días para `api_key_expires_at` (banner en la pantalla de conexión; el
  correo queda fuera de la v1).

## Permisos

`OdooIntegration` (`read`, `update`) y `PurchaseOrder` (`read`, `create`, `confirm`, `send`). Se
asignan a los roles desde la pantalla de roles existente. El MCP no los consulta (perfil
`MCP_SERVICE`), por eso sus herramientas llevan protecciones propias (abajo).

## MCP

Las mismas acciones de la web, sobre el mismo servicio:
`listar_contratos_sin_oc`, `previsualizar_orden_compra`, `generar_orden_compra`,
`confirmar_orden_compra`, `enviar_orden_compra`, `estado_orden_compra` y `consultar_parametros_oc`
(solo lectura). Protecciones:
- `enviar_orden_compra` exige `correoDestino`, que debe coincidir con el del contacto en Odoo; la
  descripción obliga a mostrar a la persona la OC, el monto y el destinatario antes de pedirlo.
- `generar_orden_compra` y `confirmar_orden_compra` exigen haber previsualizado: la descripción lo
  indica y la respuesta de `generar` repite proveedor, monto y producto.
- Ninguna herramienta toca la conexión ni los parámetros.

## Infra (la hace el arquitecto, aparte de los recortes)

`ODOO-CLAVE-CIFRADO` (32 bytes aleatorios en base64) en Key Vault de pre-prod y prod, como variable
`ODOO_CLAVE_CIFRADO` del backend y del MCP (el job del barrido no la necesita). Parámetro nuevo
`usarClaveOdoo` en `main.bicep` y `containerapps.bicep`, igual que `usarFirme`: **el secreto tiene que
existir antes de aplicar la infra**. Script `cargar-clave-cifrado-odoo.sh <entorno>` que la genera y la
guarda sin imprimirla, y que se niega a sobrescribirla. La corrida de AOD no toca `infra/**`.

## Quién hace qué (reparto aprobado por David, 14-dic)

Por **AOD** (implementa otro, reviso yo): donde un error sale caro.
- `odoo-conexion` (solo backend, con el cifrado), `odoo-parametros-backend` (tablas, reglas de monto y
  listas desde Odoo; añadido el 14-dic para no dejar parada la vía), `oc-borrador` (montos, idempotencia) y
  `oc-confirmar-enviar` (el correo es lo único irreversible hacia afuera). Plan en
  `ordenes-compra-odoo.recortes.yaml`.

**Directo, por el arquitecto** (un PR a `preprod` cada uno, con suite completa y una revisión de código
independiente): trabajo mecánico sobre contratos ya definidos. Las especificaciones están en
`docs/disenos/directos-ordenes-compra-odoo/`.
- La **infra de la clave maestra**, `odoo-conexion-pantalla`, `odoo-parametros-oc` y `oc-web-mcp`.

Orden real, que controla el arquitecto: `odoo-conexion` (AOD) → infra de la clave → `odoo-conexion-pantalla`
→ `odoo-parametros-oc` → **`odoo-parametros-v2` (directo, 15-dic: backend y pantallas del rediseño)** → `oc-borrador` (AOD, reescrito) → `oc-confirmar-enviar` (AOD) → `oc-web-mcp`.

## Pruebas y ambientes

- Las corridas no se conectan a Odoo: el adaptador recibe `fetch` inyectado y las pruebas usan
  respuestas grabadas con la forma real de JSON-2 (incluido el error con `debug`).
- Pre-prod: contra `ca-odoo-preprod` (lo hago yo, con el proveedor de prueba «David Roco», después de
  preparar la compañía chilena). Final: contra el staging de Odoo.sh, con el correo atrapado; recién
  después, producción con la conexión desactivada hasta que David la active.
- Mientras la conexión esté desactivada, el código puede ir a producción sin efecto.

## Qué queda fuera de la v1

México y USD; cuotas o varias OC por contrato; cancelar o anular una OC; aprobación por monto;
correo de aviso de vencimiento de la clave; conector MCP de Odoo de solo lectura en Claude;
conciliación con facturas de proveedor; copias (CC) del envío; corregir un contacto existente.

## Preguntas para Incrementa (no bloquean el diseño; se contestan al configurar)

- Producto de la línea: ¿uno genérico o uno por tipo de contrato? (el producto propio por plantilla ya existe,
  opcional). La OC real usa «Influencer».
- ~~Impuestos por tipo de proveedor / líquido o bruto~~ (resuelto el 15-dic: tipo de documento por plantilla y
  gross-up en boleta). Sigue abierto: ¿hay proveedores exentos de IVA? (se resolvería con otra plantilla o un
  tercer tipo de documento).
- ¿Los contratos de solo canje generan OC? (la v1 los deja en `none` salvo que se diga otra cosa.)
- ¿Hay contratos en cuotas o en UF? ¿Hay aprobación por monto?
- ¿Odoo tiene una compañía o varias?
