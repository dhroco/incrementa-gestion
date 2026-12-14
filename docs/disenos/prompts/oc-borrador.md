# Recorte · oc-borrador

> Encargo de Ignacio (arquitecto), 14-dic-2026. **Este texto es el prompt del propose: se usa tal
> cual.** Si algo de aquí no se puede cumplir, se consulta a la mesa; no se reinterpreta. Diseño:
> `docs/disenos/ordenes-compra-odoo.md` (léelo completo: reglas, mapeo y lo verificado contra Odoo).
> Base: `odoo-conexion` y `odoo-parametros-backend` ya fusionados en `preprod` (las tablas de parámetros existen).

## 1. Objetivo

Que un contrato firmado se convierta en una **orden de compra en borrador** en Odoo, de forma segura y
repetible: busca al proveedor por RUT (lo crea si no existe), calcula el monto según la regla de la
plantilla, crea la OC, y deja registro de todo (estado, ids de Odoo, intentos, errores por paso).

Al terminar existen, **sin interfaz** (la web y el MCP vienen en el último recorte):
- `purchaseOrderService` con `listContracts`, `preview`, `generate` y `getByContract`.
- Los endpoints para usarlos.
- El permiso `PurchaseOrder` con `read` y `create`.

## 2. Arquitectura

### Migraciones (nuevas; no corras ninguna)

- `backend/migrations/202612160001_purchase_order.js`, tablas nuevas (compatibles con el código anterior),
  reversible:
  - **`purchase_order`**: `id` uuid PK; `draft_document_id` uuid not null → `draft_document(id)`
    `ON DELETE RESTRICT`; `company_id` uuid not null → `company(id)`; `supplier_id` uuid not null →
    `supplier(id)`; `status varchar(16) not null default 'pending'` con
    `CHECK (status IN ('pending','draft','confirmed','sent','cancelled'))`; `odoo_partner_id integer null`;
    `odoo_po_id integer null`; `odoo_po_name text null`; `amount integer null`;
    `currency_code varchar(3) null`; `amount_source varchar(24) null`; `request_snapshot jsonb null`;
    `error_step varchar(16) null`, `error_code text null`, `error_message text null`, `error_at timestamptz
    null`; `claimed_at timestamptz null`; `requested_via varchar(8) not null` con
    `CHECK (requested_via IN ('web','mcp'))`; `requested_by uuid null` → `user_profile(id)` `ON DELETE SET
    NULL`; `created_at`, `updated_at` (`timestamptz not null default now()`);
    `confirmed_at`, `confirmed_by`, `sent_at`, `sent_by` (reservadas para el recorte siguiente; `*_by`
    uuid null → `user_profile`). **Índice único parcial** `purchase_order_one_active_per_contract` sobre
    `draft_document_id` `WHERE status <> 'cancelled'`.
  - **`purchase_order_attempt`**: `id` uuid PK, `purchase_order_id` uuid not null → `purchase_order(id)`
    `ON DELETE CASCADE`, `action varchar(16) not null` (`generate`, `confirm`, `send`), `ok boolean not
    null`, `error_code text null`, `message text null`, `via varchar(8) not null`, `user_profile_id uuid
    null` → `user_profile(id)` `ON DELETE SET NULL`, `created_at timestamptz not null default now()`.
    Índice por `purchase_order_id`.

### Funciones puras

- **`backend/utils/purchaseOrderAmount.js`** → `resolvePayableAmount(overrides, amountSource,
  currencyCode)`:
  - `amountSource === 'none'` → `{ ok: false, code: 'OC_NO_CORRESPONDE', message: 'Este tipo de contrato no
    genera orden de compra.' }`.
  - `currencyCode` distinto de `CLP` → `OC_MONEDA_NO_SOPORTADA` («La v1 solo genera OC en pesos chilenos»).
  - Lee `overrides[amountSource]` (`precio_numero` o `pago_dinero_numero`). Vacío o ausente →
    `OC_MONTO_FALTANTE`. **El valor guardado viene con prefijo de moneda** (`$580.000`): se le quita el
    `$` inicial y se usa **`parsePriceInput`** (ya exportado por `documentBuilderService.js`; no lo
    copies). Si no es válido o es 0 → `OC_MONTO_INVALIDO`. Éxito: `{ ok: true, value: <entero> }`.
- **`backend/utils/odooVat.js`**:
  - `canonicalRut(documentDisplay)` → `NNNNNNNN-D` (sin puntos, con guion, `K` en mayúscula) o `null` si no
    tiene forma de RUT.
  - `rutSearchVariants(documentDisplay)` → lista sin repetidos: el canónico, el con puntos
    (`12.345.678-K`) y el canónico con `k` minúscula si el dígito es `K`. `null` si no es un RUT.
- **`backend/utils/purchaseOrderDescription.js`** → `buildLineDescription({ supplierName, clientName,
  executionMonth })` = `Servicios de influencer · <proveedor> · <cliente> · <mes>`; omite los tramos
  vacíos (sin dejar «· ·»).

### Adaptador

**`backend/services/odooPurchaseAdapter.js`** → `createOdooPurchaseAdapter({ client })`, donde `client` es
el de `odooConnectionService.getActiveClient()`. Cada método usa `client.call(model, method, body)` y deja
pasar los `OdooError`:
- `findPartnersByVat(variants)` → `res.partner` / `search_read`, `domain: [["vat","in",variants]]`,
  `fields: ["name","vat","email","is_company"]`, `context: { "active_test": false }`.
- `resolveRutTypeId()` → `l10n_latam.identification.type` / `search_read`,
  `domain: [["name","=","RUT"],["country_id.code","=","CL"]]`, `limit: 1`; sin resultado →
  `OdooError`-compatible `ODOO_RUT_TYPE_NOT_FOUND`.
- `resolveCountryId('CL')` → `res.country` / `search_read` por `code`.
- `resolveCurrencyId('CLP')` → `res.currency` / `search_read`, `domain: [["name","=","CLP"]]`,
  `fields: ["active"]`, `context: { "active_test": false }`; no existe o está inactiva →
  `ODOO_MONEDA_INACTIVA` («La moneda CLP no está activa en Odoo»).
- `createPartner(vals)` → `res.partner` / `create` con `{ vals_list: [vals] }` → id.
- `findOrderByRef(partnerRef, odooCompanyId)` → `purchase.order` / `search_read`,
  `domain: [["partner_ref","=",partnerRef],["company_id","=",odooCompanyId]]`,
  `fields: ["name","state","partner_id"]`.
- `createOrder(vals, odooCompanyId)` → `purchase.order` / `create` con `{ vals_list: [vals], context: {
  "allowed_company_ids": [odooCompanyId] } }` → id; después `read` de `name` para devolver `{ id, name }`.

### Servicio

**`backend/services/purchaseOrderService.js`** → `createPurchaseOrderService({ repo, odooConnection,
settingsRepo, contractLoader, now, claimTtlMs = 120000, createAdapter = createOdooPurchaseAdapter })`. Los
accesos a datos van en módulos delgados con knex (`purchaseOrderRepository.js`; el cargador del contrato
reutiliza los joins existentes de `contractsQueryService` / `supplierService` para traer el contrato, la
plantilla, el proveedor ya unido —`supplier_type`, `razon_social` o `full_name`, `document_type_code`,
`document_display`, `email`, `phone`, `country_code`, `address` / `direccion_empresa`— y el cliente); las
pruebas inyectan versiones en memoria.

- **`preview(draftDocumentId)`** → `{ ok: true, data }`, sin escribir en Odoo (solo lecturas):
  `{ can_generate, blockers: [{code, message}], warnings: [{code, message}], contract: {…}, supplier: {…},
  partner: { found, odoo_id, name, email, email_differs } | { found: false },
  odoo_company_name, product: {id,name}, taxes: [{id,name}], amount, currency_code, line_description,
  partner_ref, existing: <vista pública de la OC si ya existe> | null }`.
  **Bloqueos** (`blockers`, cada uno con su código): `OC_CONTRATO_NO_FIRMADO`
  (`draft_document.status !== 'signed'`), `OC_EMPRESA_SIN_PARAMETROS` (no hay
  `purchase_order_company_setting` de esa empresa), `OC_SIN_PRODUCTO` (ni regla ni empresa tienen producto),
  `OC_SIN_REGLA_MONTO` (la plantilla no tiene regla), y los de `resolvePayableAmount`;
  `OC_DOCUMENTO_NO_SOPORTADO` (el proveedor no tiene RUT: v1 solo Chile); `OC_PROVEEDOR_SIN_CORREO` (sin
  correo no se podrá enviar); `ODOO_PARTNER_AMBIGUOUS` (más de un contacto con ese RUT).
  **Avisos** (`warnings`): el contacto existe y su correo difiere del de Gestión (`email_differs`).
  Los impuestos salen de `tax_ids_natural` o `tax_ids_empresa` según `supplier_type`.
- **`generate(draftDocumentId, { via, userProfileId })`**:
  1. Si ya hay una OC no cancelada para el contrato y su `status` ≠ `pending` →
     `{ ok: true, data: <vista pública>, already_exists: true }` **sin llamar a Odoo**.
  2. Corre `preview`; si hay bloqueos → `{ ok: false, status: 409, code: <primer bloqueo>, message }`.
  3. **Reclama el contrato**: inserta la fila `pending` (índice único) con `claimed_at = now`. Si ya hay una
     `pending` con `claimed_at` de hace menos de `claimTtlMs` → 409 `OC_EN_PROCESO`; si es más vieja, la
     adopta (actualiza `claimed_at`) y continúa.
  4. **Paso `partner`**: si no se encontró contacto, lo crea con `{ name, vat: <RUT canónico>,
     l10n_latam_identification_type_id, country_id (Chile), is_company: <supplier_type === 'empresa'>,
     email, phone, street: <dirección> }` (los vacíos no se envían). Guarda `odoo_partner_id`. Un contacto
     existente **no se modifica nunca**.
  5. **Paso `order`**: antes de crear, `findOrderByRef(draftDocumentId, odooCompanyId)`; si ya existe una OC
     con esa referencia que no esté cancelada, **la adopta** (guarda `odoo_po_id` y `odoo_po_name`) en vez de
     crear otra. Si no, `createOrder` con `{ partner_id, partner_ref: <id del contrato>, origin:
     <file_name>, company_id: <odoo_company_id>, currency_id, order_line: [[0, 0, { product_id, name:
     <descripción>, product_qty: 1, price_unit: <monto>, tax_ids: [[6, 0, <ids>]] }]] }`.
  6. Éxito: `status = 'draft'`, guarda `amount`, `currency_code`, `amount_source` y `request_snapshot`
     (producto, impuestos, descripción, ids), borra `error_*`, escribe un intento `generate` con `ok: true`.
  7. **Un fallo en cualquier paso** deja `error_step`, `error_code`, `error_message` (el mensaje en español;
     para `OdooError`, `message` + el `odooMessage` ya recortado, **nunca `debug`**) y `error_at`, mantiene
     el `status` `pending`, libera el reclamo (`claimed_at = null`), escribe el intento con `ok: false` y
     devuelve `{ ok: false, status: 502 | 409, code, message }`. **Lo ya hecho se conserva** (p. ej. si el
     contacto se creó y la orden falló, `odoo_partner_id` queda guardado y el reintento no lo vuelve a
     crear).
  8. **Reintentar es llamar de nuevo a `generate`**: continúa desde el paso que falta.
  Cada intento guarda `via` y `user_profile_id` (nulo desde el MCP).
- **`getByContract(draftDocumentId)`** → vista pública con los últimos 20 intentos.
- **`listContracts({ status, search, page, pageSize })`** → contratos con `draft_document.status = 'signed'`
  y su OC (si hay): `{ draft_document_id, file_name, supplier_name, client_name, template_name, signed_at,
  amount_text (de la OC, o el campo de monto formateado del contrato si hay regla), oc: null | { status,
  odoo_po_name, error_step, error_message } }`. Filtro `status`: `sin_oc`, `borrador`, `confirmada`,
  `enviada`, `error` (`pending` con `error_code`). Paginado como `contractsQueryService`. La respuesta incluye además `odoo_base_url` (la URL de la conexión, o `null` si no hay) para que la web arme el enlace a Odoo.
- **Vista pública** de la OC: nunca incluye `request_snapshot` completo ni nada de la conexión.

### Rutas y permiso

- `GET /api/purchase-orders` → `authorize('read', 'PurchaseOrder')` (`listContracts`).
- `GET /api/contracts/:id/purchase-order` → `read`. `GET /api/contracts/:id/purchase-order/preview` → `read`.
- `POST /api/contracts/:id/purchase-order` → `create` (`generate`, con `via: 'web'`).
- `permissionsCatalog.js`: subject `{ id: 'PurchaseOrder', label: 'Órdenes de compra' }`, acciones
  `['read', 'create']` (las demás llegan después). Agrégalo donde más se enumeren los subjects, como se hizo
  con `OdooIntegration`. No asignes el permiso a ningún rol.
- Nodo de navegación y pantalla: **no en este recorte**.

## 3. Reglas

| Caso | Resultado |
|---|---|
| `$580.000` con `precio_numero` y CLP | 580000 |
| `$50.000` y `$900.000` con regla `pago_dinero_numero` | 900000 |
| Regla `none` | `OC_NO_CORRESPONDE` |
| `US$1,290` o plantilla USD | `OC_MONEDA_NO_SOPORTADA` |
| `$0` o `$12,5` | `OC_MONTO_INVALIDO` |
| `12.345.678-k` | canónico `12345678-K`; variantes con puntos y con `k` |
| Dos pedidos simultáneos | uno crea, el otro `OC_EN_PROCESO` |
| Contacto existente con otro correo | se usa tal cual y se avisa en `warnings` |
| Falla `createOrder` tras crear el contacto | `odoo_partner_id` guardado; reintento solo crea la orden |
| Llamar a `generate` dos veces con éxito | una sola OC; la segunda `already_exists` sin llamar a Odoo |

## 4. Recomendaciones

- El orden de los pasos y el guardado después de cada uno son lo importante: una función `runStep(name, fn)`
  que guarda el resultado o el error evita repetir el patrón.
- `preview` y `generate` comparten el cálculo (`buildOrderPlan`); `generate` no vuelve a decidir nada.
- Los códigos de error de Odoo se traducen en `backend/utils/odooErrors.js` (creado en el recorte anterior).

## 5. Restricciones

- **No toques** `openspec/config.yaml`, `CLAUDE.md`, `.cursor/rules/**`, `docs/**`, `backend/config.js`,
  `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**`, `infra/**`.
- **Las migraciones existentes no se editan**: solo se agrega la nueva. **No la corras** ni ejecutes nada que
  se conecte a la base, a Odoo o a Azure.
- **No llames** `button_confirm` ni ningún envío de correo: eso es del recorte siguiente.
- Sin dependencias nuevas. Mensajes, documentación y commits, en español.

## 6. Pruebas existentes

Ninguna prueba existente cambia. **No modifiques ningún archivo de prueba existente, ni para agregarle
pruebas.** Si una falla, **no la ajustes: consulta a la mesa.**

## 7. Pruebas nuevas

**Todas en archivos nuevos**, ejecutando el comportamiento; ninguna lee el código fuente ni se conecta a la
base, a Odoo o a Azure.

- **`backend/test/purchaseOrderAmount.test.js`**: cada fila de la tabla de montos; vacío; sin prefijo
  (`580000`); con separador de coma (`$1,500,000`) rechazado por `parsePriceInput`; la moneda.
- **`backend/test/odooVat.test.js`**: `canonicalRut` y `rutSearchVariants` con puntos, sin puntos, `k`
  minúscula, sin guion, con espacios y con basura (`null`).
- **`backend/test/purchaseOrderDescription.test.js`**: los cuatro tramos, y con tramos vacíos.
- **`backend/test/odooPurchaseAdapter.test.js`**, con un cliente falso que registra llamadas: modelo, método
  y cuerpo exactos de cada método (incluido `context.active_test` y `context.allowed_company_ids`, y
  `tax_ids` en comando `[6,0,ids]`); `ODOO_RUT_TYPE_NOT_FOUND` y `ODOO_MONEDA_INACTIVA`.
- **`backend/test/purchaseOrderService.preview.test.js`**: caso feliz; cada bloqueo con su código;
  contacto encontrado, no encontrado, ambiguo y con correo distinto (aviso); impuestos por tipo de
  proveedor; **ninguna llamada de escritura a Odoo** en `preview`.
- **`backend/test/purchaseOrderService.generate.test.js`**, con repos en memoria y un Odoo simulado con
  estado (contactos y órdenes en listas): crea contacto y orden y deja `draft`; contacto existente no se
  modifica ni se duplica; segunda llamada `already_exists` sin llamadas a Odoo; falla de `createOrder`
  deja el contacto guardado, el error por paso y permite reintentar creando solo la orden; **adopta una OC
  existente por `partner_ref`** cuando la base no la tenía registrada; dos `generate` simultáneos
  (`Promise.all`) crean una sola orden y uno recibe `OC_EN_PROCESO`; un reclamo viejo se adopta; el intento
  guarda `via` y `user_profile_id`; el mensaje de error de Odoo no contiene `debug`.
- **`backend/test/purchaseOrderApi.test.js`**: permisos por ruta (403 sin permiso; `read` no puede `POST`) y
  forma de las respuestas, con `createApp` y un servicio falso.
- **`backend/test/purchaseOrderListContracts.test.js`**: el listado incluye solo contratos firmados, el
  filtro por estado (`sin_oc`, `borrador`, `error`) y la paginación, con repos en memoria.

## 8. Puntos de atención

- Las llamadas a Odoo no son transaccionales entre sí: la idempotencia depende del reclamo, del índice
  único y de la búsqueda por `partner_ref`. Una prueba debe cubrir cada una por separado.
- El campo de impuestos de la línea en Odoo 19 se llama **`tax_ids`** (no `taxes_id`).
- Pruebas del perfil: `cd backend && env -u DATABASE_URL npm test`. En verde. El frontend no cambia.
