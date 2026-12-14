# Recorte · oc-confirmar-enviar

> Encargo de Ignacio (arquitecto), 14-dic-2026. **Este texto es el prompt del propose: se usa tal
> cual.** Si algo de aquí no se puede cumplir, se consulta a la mesa; no se reinterpreta. Diseño:
> `docs/disenos/ordenes-compra-odoo.md`. Base: `oc-borrador` ya fusionado en `preprod`.

## 1. Objetivo

Que una OC en borrador se **confirme** en Odoo y se **envíe por correo** al proveedor (con el PDF de la OC
adjunto), como dos pasos separados y explícitos, con reintento y sin posibilidad de mandar el correo dos
veces por error.

Al terminar, el servicio tiene `confirm` y `send`, los endpoints correspondientes y los permisos
`PurchaseOrder:confirm` y `PurchaseOrder:send`. Sin interfaz (viene en el último recorte).

## 2. Arquitectura

### Sin migraciones

La tabla `purchase_order` ya tiene `confirmed_at`, `confirmed_by`, `sent_at`, `sent_by` y los intentos con
`action` `confirm` / `send`. No hay migración en este recorte.

### Adaptador (`backend/services/odooPurchaseAdapter.js`, se amplía; no cambies lo que ya hace)

Verificado a mano contra Odoo 19 el 14-dic: este es el flujo que funciona.
- `readOrder(poId, odooCompanyId)` → `purchase.order` / `read`, `ids: [poId]`,
  `fields: ["name","state","partner_id","partner_ref"]`, con `context.allowed_company_ids`.
- `confirmOrder(poId, odooCompanyId)` → `purchase.order` / `button_confirm`, `{ ids: [poId], context }`.
  El estado esperado después es `purchase`.
- `lastOrderMessageId(poId)` → `mail.message` / `search_read`,
  `domain: [["model","=","purchase.order"],["res_id","=",poId],["message_type","=","comment"]]`,
  `fields: ["id","attachment_ids","partner_ids"]`, `order: "id desc"`, `limit: 1` → el mensaje o `null`.
- `sendOrder({ poId, mailTemplateId, odooCompanyId })`, en este orden:
  1. `purchase.order` / `action_rfq_send` con `{ ids: [poId], context }` → devuelve una acción de Odoo
     cuyo `context` trae las claves `default_model`, `default_res_ids`, `default_template_id`,
     `default_composition_mode`, etc.
  2. Toma ese `context` de la acción (agrégale `allowed_company_ids`). Si hay `mailTemplateId`, **reemplaza**
     `default_template_id` por él.
  3. `mail.compose.message` / `create` con `{ vals_list: [{}], context }` → id del asistente.
  4. `mail.compose.message` / `action_send_mail` con `{ ids: [wizardId], context }`.
- El usuario técnico **no puede leer `mail.mail`**: no lo consultes. «Enviado» significa «Odoo aceptó el
  envío», no «entregado».

### Servicio (`purchaseOrderService`, se amplía)

- **`confirm(draftDocumentId, { via, userProfileId })`**:
  - No hay OC → 404 `OC_NO_EXISTE`. Estado `confirmed` o `sent` → `{ ok: true, data, already_done: true }` sin
    llamar a Odoo. Solo se confirma desde `draft` (`pending` → 409 `OC_NO_ESTA_EN_BORRADOR`).
  - Reclama la OC igual que `generate` (mismo `claimed_at` y `claimTtlMs`; ocupada → 409 `OC_EN_PROCESO`).
  - Lee la orden en Odoo: si ya está en `purchase` (alguien la confirmó allá), **la adopta** sin llamar a
    `button_confirm`; si está en `cancel` → error `ODOO_OC_CANCELADA`; si está en `draft` / `sent`,
    llama a `confirmOrder` y vuelve a leer: si el estado no es `purchase` (por ejemplo `to approve`) →
    error `ODOO_OC_NO_CONFIRMADA` con el mensaje «Odoo dejó la orden en estado <estado>; revísala en Odoo»,
    sin cambiar nuestro `status`.
  - Éxito: `status = 'confirmed'`, `confirmed_at`, `confirmed_by`, borra `error_*`, intento `confirm` `ok`.
  - Fallo: `error_step = 'confirm'`, `error_code`, `error_message`; el `status` se mantiene `draft`;
    intento `ok: false`; libera el reclamo.
- **`send(draftDocumentId, { via, userProfileId, correoDestino })`**:
  - `correoDestino` es **obligatorio** (texto). Sin él → 400 `VALIDATION_ERROR` («Indica el correo de
    destino»).
  - No hay OC → 404; `status = 'sent'` → `{ ok: true, data, already_done: true }` **sin enviar nada** (en la
    v1 no se reenvía una OC ya enviada); `status` ≠ `confirmed` → 409 `OC_NO_ESTA_CONFIRMADA`.
  - Lee el contacto en Odoo (`res.partner` / `read`, `email`). Sin correo → 409
    `OC_CONTACTO_SIN_CORREO`. Si `correoDestino` no coincide (sin distinguir mayúsculas ni espacios) con el
    correo del contacto → 409 `OC_CORREO_NO_COINCIDE` con ambos correos en el mensaje. **No se envía.**
  - Reclama la OC. Antes de enviar guarda el id del último mensaje (`lastOrderMessageId`). Envía con
    `sendOrder`, usando `mail_template_id` de los parámetros de la empresa (puede ser `null`). Después
    **verifica** que apareció un mensaje nuevo con al menos un adjunto; si no →
    `ODOO_ENVIO_NO_CONFIRMADO`.
  - **Si `sendOrder` falla a medias** (lanza error) pero ya apareció un mensaje nuevo con adjunto, se
    considera enviado (no se reintenta): evita mandar el correo dos veces.
  - Éxito: `status = 'sent'`, `sent_at`, `sent_by`, borra `error_*`, intento `send` `ok`.
  - Fallo: `error_step = 'send'` y el `status` se mantiene `confirmed`. **Reintentar es llamar de nuevo a
    `send`**, con las mismas comprobaciones.
- La vista pública de la OC suma `confirmed_at`, `sent_at` y los intentos `confirm` y `send`.
- `listContracts` y el filtro `status` ya contemplan `confirmada` y `enviada`: compruébalo y ajusta solo si
  falta algo.

### Rutas y permisos

- `POST /api/contracts/:id/purchase-order/confirm` → `authorize('confirm', 'PurchaseOrder')`.
- `POST /api/contracts/:id/purchase-order/send` → `authorize('send', 'PurchaseOrder')`; cuerpo
  `{ "correoDestino": "..." }`.
- `permissionsCatalog.js`: `PurchaseOrder` pasa a `['read', 'create', 'confirm', 'send']` y
  `ACTION_LABELS` suma `confirm: 'Confirmar'` y `send: 'Enviar'`. Revisa dónde más se enumeran las
  acciones.

## 3. Reglas

| Caso | Resultado |
|---|---|
| Confirmar una OC ya confirmada | `already_done`, sin llamar a Odoo |
| Confirmar y Odoo la deja `to approve` | `ODOO_OC_NO_CONFIRMADA`; `status` sigue `draft` |
| La orden ya está `purchase` en Odoo | se adopta como confirmada sin `button_confirm` |
| Enviar sin `correoDestino` | 400 |
| Enviar con un correo distinto al del contacto | 409 `OC_CORREO_NO_COINCIDE`, sin envío |
| Enviar una OC `draft` | 409 `OC_NO_ESTA_CONFIRMADA` |
| Enviar una OC ya `sent` | `already_done`, sin enviar |
| El envío falla pero el mensaje quedó registrado | se marca `sent`, sin reintentar |
| El envío falla de verdad | `confirmed` + `error_step = 'send'`; reintentable |

## 4. Recomendaciones

- Reutiliza `runStep`, el reclamo y el registro de intentos del recorte anterior; no dupliques.
- Un solo lugar compara correos (`sameEmail(a, b)`: recorta y pasa a minúsculas).

## 5. Restricciones

- **No toques** `openspec/config.yaml`, `CLAUDE.md`, `.cursor/rules/**`, `docs/**`, `backend/config.js`,
  `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**`, `infra/**`.
- Sin migraciones. **No ejecutes nada que se conecte a la base, a Odoo o a Azure.**
- Sin dependencias nuevas. Mensajes, documentación y commits, en español.

## 6. Pruebas existentes

Ninguna prueba existente cambia. **No modifiques ningún archivo de prueba existente, ni para agregarle
pruebas.** Si una falla, **no la ajustes: consulta a la mesa.**

## 7. Pruebas nuevas

**Todas en archivos nuevos**, ejecutando el comportamiento.

- **`backend/test/odooPurchaseAdapter.confirmSend.test.js`**, con un cliente falso que registra llamadas:
  la secuencia exacta de `sendOrder` (acción, `create` del asistente con el `context` devuelto más
  `allowed_company_ids`, `action_send_mail`); que `mailTemplateId` reemplaza a `default_template_id` y que sin
  él se conserva el de Odoo; `readOrder`, `confirmOrder` y `lastOrderMessageId` con modelo, método y cuerpo
  exactos; **ninguna llamada toca `mail.mail`**.
- **`backend/test/purchaseOrderService.confirm.test.js`**, con repos en memoria y un Odoo simulado con
  estado: cada fila de la tabla de reglas que corresponda a `confirm`; permisos de estado; intento registrado
  con `via` y `user_profile_id`; fallo que deja `error_step = 'confirm'` y reintento exitoso que lo limpia;
  dos `confirm` simultáneos → una sola llamada a `button_confirm`.
- **`backend/test/purchaseOrderService.send.test.js`**: cada fila de la tabla que corresponda a `send`;
  **un `send` repetido tras éxito no genera un segundo envío** (cuenta las llamadas a `action_send_mail`);
  el fallo a medias con mensaje registrado se adopta como enviado; el fallo real y su reintento; sin
  adjunto en el mensaje nuevo → `ODOO_ENVIO_NO_CONFIRMADO`; la comparación de correos ignora mayúsculas y
  espacios; el mensaje de error no contiene `debug`.
- **`backend/test/purchaseOrderConfirmSendApi.test.js`**: permisos por ruta (`confirm` no permite `send` y
  viceversa; `create` no permite ninguno), cuerpo obligatorio de `send`, con `createApp` y un servicio falso.
- **`backend/test/permissionsCatalogPurchaseOrder.test.js`**: `PurchaseOrder` acepta `read`, `create`,
  `confirm` y `send` y rechaza `update`.

## 8. Puntos de atención

- El envío es el único paso irreversible hacia afuera (le llega un correo real a un tercero): las
  comprobaciones previas (`correoDestino`, estado, ya enviado) son lo más importante del recorte.
- Pruebas del perfil: `cd backend && env -u DATABASE_URL npm test`. En verde. El frontend no cambia.
