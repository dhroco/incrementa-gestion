## Context

`odoo-conexion` ya está en `preprod`: permiso `OdooIntegration` (`read`, `update`), `createOdooClient`, `OdooError` y `odooConnectionService.getActiveClient()`. Con la conexión desactivada, `getActiveClient()` lanza `OdooError` `ODOO_NOT_ACTIVE` («La integración con Odoo está desactivada»). El cliente habla JSON-2 con `call(model, method, body)`; la prueba de conexión ya usa `search_read` y `read` con `domain`, `fields`, `limit` e `ids`.

Este recorte es solo backend. Deja las tablas y la API para que, más adelante, la pantalla «Parámetros de OC» (otro recorte, del arquitecto) elija compañía, producto, impuestos y plantilla de correo, y fije de qué variable sale el monto. El diseño de dominio está en `docs/disenos/ordenes-compra-odoo.md`. No se reinterpreta: si un punto de ese encargo no se puede cumplir, se consulta a la mesa.

La fábrica sigue siendo `createApp`. El servicio devuelve `{ ok: true, data }` o `{ ok: false, status, code, message }`. El controlador usa `sendOk` / `sendError`. El actor es el `user_profile` del token, igual que en `odooConnectionController`.

## Goals / Non-Goals

**Goals:**

- Guardar, por empresa de Gestión, la compañía de Odoo, el producto por omisión, los impuestos de compra (persona natural y empresa) y la plantilla de correo. Los nombres persistidos son los que devuelve Odoo.
- Guardar, por plantilla estándar, el origen del monto y un producto opcional que reemplaza al de la empresa. Poder borrar esa regla.
- Sugerir el origen del monto leyendo el JSON TipTap, sin decidir por la persona cuando solo aparece `precio_numero`.
- Listar desde la conexión activa compañías, productos, impuestos de compra y plantillas de correo, para elegir ids. Verificar esos ids al guardar.
- Rechazar una regla distinta de `none` si la plantilla no es de Chile y CLP.
- Traducir `OdooError` en un solo módulo, reutilizable por los recortes siguientes.

**Non-Goals:**

- Pantalla, ítem de menú, migraciones de `navigation_node`, creación de órdenes, confirmación, envío y herramientas MCP.
- Escrituras en Odoo: nada de `create`, `write`, `unlink` ni `button_*`.
- Tocar `frontend/**`, `docs/**`, `openspec/config.yaml`, `CLAUDE.md`, `.cursor/rules/**`, `backend/config.js`, `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**` e `infra/**`.
- Editar migraciones o pruebas que ya existen. Correr la migración. Llamar a la base, a Odoo o a Azure desde las pruebas o desde esta corrida.
- Dependencias npm nuevas. Cambiar el catálogo de permisos.

## Decisions

### D1 — Dos tablas nuevas, una migración, sin ejecutarla

`backend/migrations/202612150001_purchase_order_settings.js`. `up` crea solo estas tablas; `down` las borra en orden `purchase_order_template_rule`, luego `purchase_order_company_setting`. No se edita ninguna migración anterior. El código de esta corrida no llama a knex migrate ni abre una conexión.

`purchase_order_company_setting`:

- `id` uuid PK, default `gen_random_uuid()`.
- `company_id` uuid not null unique → `company(id)` ON DELETE RESTRICT.
- `odoo_company_id` integer not null, `odoo_company_name` text not null.
- `default_product_id` integer null, `default_product_name` text null.
- `tax_ids_natural` y `tax_ids_empresa` jsonb not null default `'[]'::jsonb`. Cada elemento guardado es `{ "id": <entero>, "name": <texto> }`.
- `mail_template_id` integer null, `mail_template_name` text null.
- `created_at` y `updated_at` timestamptz not null default `now()`.
- `updated_by` uuid null → `user_profile(id)` ON DELETE SET NULL.

`purchase_order_template_rule`:

- `id` uuid PK, default `gen_random_uuid()`.
- `template_id` uuid not null unique → `template(id)` ON DELETE CASCADE.
- `amount_source` varchar(24) not null con CHECK `amount_source IN ('precio_numero', 'pago_dinero_numero', 'none')`.
- `product_id` integer null, `product_name` text null.
- `created_at`, `updated_at` y `updated_by` igual que arriba.

Son tablas nuevas: el código que ya está en producción no las lee. La migración puede aplicarse antes del deploy y el proceso viejo sigue arrancando. El proceso nuevo las necesita antes de que alguien llame estas rutas; las aplica el arquitecto, primero en pre-prod y después en prod, y esta corrida no lo hace.

**Alternativa:** columnas en `company` y `template`. Se descarta: el diseño fija tablas propias, y borrar la regla de una plantilla no debe tocar el resto de la plantilla.

### D2 — Sugerencia pura sobre nodos `variable`

`suggestAmountSource(contentJson)` en `backend/utils/suggestAmountSource.js` no tiene I/O. Recorre el árbol (documento, párrafos, ítems de lista y cualquier `content` anidado). Una variable es un nodo `type: 'variable'` con `attrs.variableId`. El texto plano no cuenta.

- Si aparece `pago_dinero_numero`, el resultado es `'pago_dinero_numero'` aunque también esté `precio_numero`.
- Si no aparece ni `precio_numero` ni `pago_dinero_numero` (documento vacío, `null` o sin esas variables), el resultado es `'none'`.
- Si aparece `precio_numero` y no `pago_dinero_numero`, el resultado es `null`: no se sabe si es dinero o canje, y la persona decide.

**Alternativa:** sugerir `precio_numero` cuando es la única variable. Se descarta: en las plantillas de solo canje ese valor no es dinero.

### D3 — Un traductor de `OdooError`

`backend/utils/odooErrors.js` exporta `translateOdooError(err)`.

- Si `err` es `OdooError` y `code === 'ODOO_NOT_ACTIVE'`: `{ ok: false, status: 409, code: 'ODOO_NOT_ACTIVE', message: err.message }`.
- Si `err` es cualquier otro `OdooError`: `{ ok: false, status: 502, code: err.code, message: err.message }` (el mensaje ya está en español en el cliente).
- Si no es `OdooError`, devuelve `null` y el llamador no lo convierte en una respuesta de Odoo.

`odooLookupService` es el único que llama al cliente en este recorte, y pasa por aquí. No se copia el `if` en el servicio de parámetros: si el lookup responde `ok: false`, el guardado no escribe y devuelve ese mismo status, código y mensaje.

El campo `debug` no se agrega a la respuesta. El cliente de `odoo-conexion` ya lo deja fuera.

### D4 — Lookup de solo lectura, dominios literales

`createOdooLookupService({ getClient })`. En `createApp`, `getClient` es `odooConnectionService.getActiveClient`. Cada método pide el cliente, llama `call`, y traduce el throw con `translateOdooError`.

| Método | Modelo | Método Odoo | Cuerpo |
|---|---|---|---|
| `listCompanies()` | `res.company` | `search_read` | `{ domain: [], fields: ['name'] }` |
| `listProducts({ odooCompanyId, search })` | `product.product` | `search_read` | domain de abajo, `fields: ['name']`, `limit: 50` |
| `listPurchaseTaxes({ odooCompanyId })` | `account.tax` | `search_read` | `{ domain: [['type_tax_use', '=', 'purchase'], ['company_id', '=', odooCompanyId]], fields: ['name', 'amount'] }` |
| `listMailTemplates()` | `mail.template` | `search_read` | `{ domain: [['model', '=', 'purchase.order']], fields: ['name'] }` |

Domain de productos, en este orden:

```
[['purchase_ok', '=', true], ['type', '=', 'service'], ['company_id', 'in', [false, odooCompanyId]]]
```

Si `search` tiene texto después de `trim`, se agrega `['name', 'ilike', texto]` al final. `false` es el booleano JSON (producto compartido, sin compañía), no `null`. No se envuelve el domain en `%`: `ilike` de Odoo pone los comodines.

`odooCompanyId` tiene que ser un entero positivo (número seguro, o un string decimal de un entero positivo). Si no, `{ ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'Indica la compañía de Odoo' }` y no se llama a `getClient`.

La respuesta `data` es una lista de `{ id, name }` (impuestos además con `amount`, el número que devuelve Odoo, sin reformatear).

`verifyReferences({ odooCompanyId, productId, taxIds, mailTemplateId })` hace `read` solo de los ids que vienen:

- compañía → `res.company`, `fields: ['name']`
- producto → `product.product`, `fields: ['name']`
- impuestos → `account.tax`, `ids` de la lista, `fields: ['name']`
- plantilla de correo → `mail.template`, `fields: ['name']`

El cuerpo es `{ ids, fields }`, igual que la prueba de conexión. Si el resultado no trae alguno de los ids pedidos, o si ese `read` lanza `OdooError` con un código distinto de `ODOO_NOT_ACTIVE` y de los de red (`ODOO_TIMEOUT`, `ODOO_UNREACHABLE`, `ODOO_AUTH`, `ODOO_NOT_FOUND`, `ODOO_BAD_RESPONSE`), la respuesta es `{ ok: false, status: 400, code: 'ODOO_REFERENCE_NOT_FOUND', message: 'No se encontró en Odoo el identificador indicado' }`. `ODOO_NOT_ACTIVE` sigue en 409. Un error de red, de autenticación o de respuesta ilegible sigue en 502 con su código. Así un id borrado en Odoo no se guarda como 502 ni con el nombre que mandó el cliente.

Con `ok: true`, `data` trae los nombres de Odoo: `company`, `product` y `mailTemplate` como `{ id, name }` o ausentes si no se pidieron, y `taxes` como `[{ id, name }, …]` en el orden de `taxIds`.

Ningún método de este servicio invoca otro método de Odoo que no sea `search_read` o `read`.

### D5 — Parámetros: servicio con repo inyectado, nombres de Odoo

`createPurchaseOrderSettingsService({ repo, lookup, now })`. `now` es una función que devuelve la fecha; los tests la fijan. El repo (`purchaseOrderSettingsRepository.js`) es el único que usa knex. Los tests del servicio usan un repo en memoria y un lookup falso.

`getSettings()` no llama a `lookup` ni a `getClient`. Devuelve:

- `companies`: todas las filas de `company`, cada una `{ company_id, company_name, setting }`. `company_name` es `business_name`. `setting` es `null` o los campos de la tabla (ids, nombres, listas de impuestos, `updated_at`, `updated_by`).
- `templates`: plantillas estándar activas (`template` con fila en `template_standard` y `status = 'active'`), cada una `{ template_id, code, name, country_code, currency_code, suggested_amount_source, rule }`. `suggested_amount_source` sale de `suggestAmountSource(content_json)`. `rule` es `null` o la fila (`amount_source`, `product_id`, `product_name`, `updated_at`, `updated_by`).

`saveCompanySetting(companyId, input, actor)`:

1. La empresa tiene que existir. Si no: `404 COMPANY_NOT_FOUND`, «La empresa no existe».
2. `odoo_company_id` es un entero positivo. `default_product_id` y `mail_template_id` son un entero positivo o `null` / ausente (se guarda `null`). `tax_ids_natural` y `tax_ids_empresa`, si vienen, son listas (vacío es válido) de enteros positivos; si no vienen, se tratan como `[]`. Cualquier otra forma: `400 VALIDATION_ERROR`, «Los identificadores de Odoo deben ser enteros positivos». No se aceptan strings en el JSON del cuerpo.
3. `lookup.verifyReferences` con la compañía, el producto si hay, los impuestos (las dos listas, unidas, sin repetir ids en la llamada) y la plantilla de correo si hay. Si `ok: false`, se devuelve tal cual y el repo no escribe.
4. Upsert por `company_id`. Los nombres son los de `verifyReferences`, nunca los del cuerpo. `updated_at = now()`, `updated_by = actor`. `created_at` se conserva en el segundo guardado. Dos guardados de la misma empresa dejan una sola fila.

`saveTemplateRule(templateId, input, actor)`:

1. La plantilla tiene que existir y ser estándar (fila en `template_standard`). Si no: `404 TEMPLATE_NOT_FOUND`, «La plantilla no existe». El estado activo o inactivo no impide guardar: `getSettings` igual oculta las inactivas.
2. `amount_source` es uno de los tres valores. Otro: `400 VALIDATION_ERROR`, «El origen del monto no es válido».
3. Si `currency_code !== 'CLP'` o `country_code !== 'CL'` (incluye `null`), solo se admite `none`. Si no: `400 OC_PLANTILLA_NO_SOPORTADA`, «La v1 solo genera OC para plantillas de Chile en CLP». `none` sí se puede guardar en una plantilla de México o en USD.
4. `product_id` es un entero positivo o `null`. Si hay id, `lookup.verifyReferences({ productId })` (sin compañía: el `read` es por id). Si falla, no se escribe. El `product_name` guardado es el de Odoo.
5. Upsert por `template_id`, misma regla de `created_at` / `updated_at` / `updated_by`.

`deleteTemplateRule(templateId)`: si la plantilla estándar no existe, el mismo 404. Si existe, borra la fila de la regla (si no había, sigue `ok: true`) y la plantilla queda sin regla.

Los errores de validación ocurren antes del lookup: con la integración desactivada, un id mal formado no llega a Odoo y responde 400, no 409.

### D6 — Rutas bajo el mismo permiso

Cableado en `app.js`, servicios inyectables (`odooLookupService`, `purchaseOrderSettingsService`), igual que `odooConnectionService`. El controlador es delgado y resuelve el perfil del actor en los PUT.

| Ruta | Autorización |
|---|---|
| `GET /api/admin/odoo/options/companies` | `read` `OdooIntegration` |
| `GET /api/admin/odoo/options/products?odooCompanyId=&search=` | `read` |
| `GET /api/admin/odoo/options/taxes?odooCompanyId=` | `read` |
| `GET /api/admin/odoo/options/mail-templates` | `read` |
| `GET /api/admin/odoo/purchase-settings` | `read` |
| `PUT /api/admin/odoo/purchase-settings/companies/:companyId` | `update` |
| `PUT /api/admin/odoo/purchase-settings/templates/:templateId` | `update` |
| `DELETE /api/admin/odoo/purchase-settings/templates/:templateId` | `update` |

Sin el permiso, 403. `read` no alcanza para PUT ni DELETE. Las listas no se arman dentro de `getSettings`: quien configure las pide cuando las necesita.

La validación de este recorte es de backend. No hay pantalla que validar.

## Risks / Trade-offs

- [Odoo responde error al hacer `read` de un id que no existe, en vez de una lista más corta] → Ese error de API se mapea a `400 ODOO_REFERENCE_NOT_FOUND`. Los de red y `ODOO_NOT_ACTIVE` no se disfrazan de «no encontrado».
- [Los nombres guardados quedan viejos si en Odoo renombran el producto] → Es el comportamiento pedido: `getSettings` no consulta Odoo, así la pantalla muestra algo con la integración apagada. Volver a guardar refresca el nombre.
- [Un producto de otra compañía pasa el `read` por id] → La lista para elegir ya filtra `company_id in [false, id]`. La verificación comprueba que el id exista, que es lo que pide el encargo. No se agrega un filtro extra.
- [Alguien despliega el código antes de la migración] → Estas rutas fallarían al leer tablas que no están. La migración es compatible hacia atrás; el arquitecto la aplica antes de promover el código. Esta corrida no la corre.
- [`precio_numero` solo deja la sugerencia en `null`] → La API no completa la regla por su cuenta. Sin fila en `purchase_order_template_rule` no hay origen elegido.

## Migration Plan

1. Esta corrida agrega el archivo de migración y no lo ejecuta. No abre conexión a PostgreSQL, a Odoo ni a Azure.
2. El arquitecto aplica `202612150001_purchase_order_settings.js` en pre-prod y, al promover, en prod, antes del código que lee esas tablas. Procedimiento ya documentado para Container Apps; no se cambia `infra/**`.
3. Rollback: `down` elimina las dos tablas. No hay datos previos que restaurar. El código de este recorte no debe quedar desplegado si las tablas se revierten.
4. No hay backfill. Las empresas y las plantillas aparecen con `setting: null` y `rule: null` hasta que alguien guarde.

## Open Questions

Ninguna. El encargo fija las tablas, los dominios de Odoo, los tres orígenes de monto, la restricción Chile/CLP y los códigos `ODOO_REFERENCE_NOT_FOUND`, `ODOO_NOT_ACTIVE` y `OC_PLANTILLA_NO_SOPORTADA`.
