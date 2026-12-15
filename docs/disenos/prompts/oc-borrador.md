# Recorte · oc-borrador

> Encargo de Ignacio (arquitecto), 15-dic-2026 (reescrito tras el rediseño de David del mismo día: tipo de
> documento por plantilla, impuestos por empresa y boleta con gross-up). **Este texto es el prompt del
> propose: se usa tal cual.** Si algo de aquí no se puede cumplir, se consulta a la mesa; no se reinterpreta.
> Diseño: `docs/disenos/ordenes-compra-odoo.md` (léelo completo: reglas, mapeo y lo verificado contra Odoo).
> Base: `odoo-conexion`, `odoo-parametros-backend` y `odoo-parametros-v2` ya fusionados en `preprod`
> (las tablas de parámetros existen, con `tax_invoice_*`, `tax_fee_*` y `document_type`).

## 1. Objetivo

Que un contrato firmado se convierta en una **orden de compra en borrador** en Odoo, de forma segura y
repetible: busca al proveedor por RUT (lo crea si no existe), calcula la línea de la OC según el **tipo de
documento de la plantilla** (factura o boleta de honorarios), crea la OC con los impuestos de la empresa, y
deja registro de todo (estado, ids de Odoo, intentos, errores por paso).

Al terminar existen, **sin interfaz** (la web y el MCP vienen en el último recorte):
- `purchaseOrderService` con `listContracts`, `preview`, `generate` y `getByContract`.
- Los endpoints para usarlos.
- El permiso `PurchaseOrder` con `read` y `create`.

## 2. Reglas de negocio (decididas por David, 15-dic)

1. **El tipo de documento sale de la plantilla** (`purchase_order_template_rule.document_type`:
   `factura` o `boleta_honorarios`), **no** del tipo de proveedor. Los impuestos salen de la **empresa**:
   `tax_invoice_id` para factura y `tax_fee_id` para boleta.
2. **Factura:** el monto del contrato es el **neto**. La línea lleva `price_unit` = monto y el impuesto de
   factura (IVA de compras, hoy 19 %). Total de la OC = neto + IVA.
3. **Boleta de honorarios (gross-up):** el monto del contrato es lo que el proveedor debe **recibir** después
   de la retención. La línea lleva `price_unit` = monto ÷ (1 − r), con `r` = porcentaje de la retención
   (se lee del impuesto elegido en Odoo, **nunca fijo en el código**; hoy 15,25 %), redondeado **al peso más
   cercano**, y el impuesto de boleta (la retención, que en Odoo es un impuesto de porcentaje negativo).
   Retención = línea × r, redondeada al peso. Total de la OC = línea − retención.
4. **Ejemplos reales de Incrementa (deben ser pruebas):**
   - Boleta, contrato $100.000, 15,25 %: línea $117.994, retención $17.994, total $100.000 (OC P03728).
   - Boleta, contrato $900.000, 15,25 %: línea $1.061.947, retención $161.947, total $900.000.
   - Factura, neto $925.000, 19 %: IVA $175.750, total $1.100.750 (OC P03771).
5. **La OC no se genera, y se explica qué falta**, si: la plantilla está pendiente (sin regla, o regla sin tipo
   de documento), la empresa no tiene parámetros o le falta **el impuesto que ese tipo de documento exige**
   (a una empresa sin impuesto de boleta solo le afecta una plantilla de boleta), o falta producto. El mensaje
   nombra la plantilla o la empresa y lo que falta (p. ej. «La plantilla “Persona Natural” está pendiente:
   falta el tipo de documento»).
6. Solo CLP y solo Chile en la v1 (México y USD fuera).

## 3. Arquitectura

### Migraciones (nuevas; no corras ninguna)

- `backend/migrations/202612160001_purchase_order.js`, tablas nuevas (compatibles con el código anterior),
  reversible:
  - **`purchase_order`**: `id` uuid PK; `draft_document_id` uuid not null → `draft_document(id)`
    `ON DELETE RESTRICT`; `company_id` uuid not null → `company(id)`; `supplier_id` uuid not null →
    `supplier(id)`; `status varchar(16) not null default 'pending'` con
    `CHECK (status IN ('pending','draft','confirmed','sent','cancelled'))`; `odoo_partner_id integer null`;
    `odoo_po_id integer null`; `odoo_po_name text null`; `document_type varchar(24) null` con
    `CHECK (document_type IS NULL OR document_type IN ('factura','boleta_honorarios'))`;
    `contract_amount integer null` (lo que el proveedor debe recibir o el neto, según el documento);
    `line_amount integer null` (`price_unit` enviado); `tax_amount integer null` (con signo: positivo en
    factura, **negativo** en boleta); `total_amount integer null` (total esperado de la OC);
    `tax_id integer null`; `tax_rate numeric(6,3) null` (porcentaje en valor absoluto, p. ej. `15.250`);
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
  - Un array o un objeto hacia una columna `jsonb` se pasa con `JSON.stringify` (el driver serializa los
    arrays de JS como arrays de Postgres).

### Funciones puras

- **`backend/utils/purchaseOrderAmount.js`**:
  - `resolvePayableAmount(overrides, amountSource, currencyCode)` (el monto del contrato):
    - `amountSource === 'none'` → `{ ok: false, code: 'OC_NO_CORRESPONDE', message: 'Este tipo de contrato no
      genera orden de compra.' }`.
    - `currencyCode` distinto de `CLP` → `OC_MONEDA_NO_SOPORTADA` («La v1 solo genera OC en pesos chilenos»).
    - Lee `overrides[amountSource]` (`precio_numero` o `pago_dinero_numero`). Vacío o ausente →
      `OC_MONTO_FALTANTE`. **El valor guardado viene con prefijo de moneda** (`$580.000`): se le quita el
      `$` inicial y se usa **`parsePriceInput`** (ya exportado por `documentBuilderService.js`; no lo
      copies). Si no es válido o es 0 → `OC_MONTO_INVALIDO`. Éxito: `{ ok: true, value: <entero> }`.
  - **`computeOrderLine({ contractAmount, documentType, taxRate })`** (nueva, el corazón del recorte).
    `taxRate` es el porcentaje en valor absoluto (`19`, `15.25`). Devuelve `{ ok: true, data: {
    documentType, contractAmount, lineAmount, taxAmount, totalAmount, taxRate } }` o `{ ok: false, code,
    message }`:
    - `factura`: `lineAmount = contractAmount`; `taxAmount = round(lineAmount × taxRate / 100)`;
      `totalAmount = lineAmount + taxAmount`.
    - `boleta_honorarios`: `r = taxRate / 100`; `lineAmount = round(contractAmount / (1 − r))`;
      `taxAmount = −round(lineAmount × r)`; `totalAmount = lineAmount + taxAmount`.
    - `round` = al entero más cercano, medios hacia arriba (`Math.round`), en pesos.
    - `taxRate` no numérico, negativo o ≥ 100 → `OC_IMPUESTO_INVALIDO`. En `boleta_honorarios` con
      `taxRate` 0 → `OC_IMPUESTO_INVALIDO` (una boleta sin retención es un error de parámetros).
      `documentType` desconocido → `OC_TIPO_DOCUMENTO_INVALIDO`.
- **`backend/utils/odooVat.js`**:
  - `canonicalRut(documentDisplay)` → `NNNNNNNN-D` (sin puntos, con guion, `K` en mayúscula) o `null` si no
    tiene forma de RUT.
  - `rutSearchVariants(documentDisplay)` → lista sin repetidos: el canónico, el con puntos
    (`12.345.678-K`) y el canónico con `k` minúscula si el dígito es `K`. `null` si no es un RUT.
- **`backend/utils/purchaseOrderText.js`** (textos que se imprimen al proveedor):
  - `buildLineDescription({ productName, supplierName, clientName, executionMonth, reelCount })` = dos
    líneas separadas por `\n`: la primera es el nombre del producto; la segunda une con ` · ` los tramos no
    vacíos de `<N> reel` / `<N> reels` (singular si es 1; solo si `reelCount` es un entero positivo),
    `supplierName`, `clientName` y `executionMonth`. Sin tramos, queda solo el nombre del producto.
  - `buildPartnerRef({ clientName, executionMonth, year })` = `Influencers <cliente> campaña <mes> <año>`;
    los tramos vacíos se omiten sin dejar dobles espacios (p. ej. sin cliente: `Influencers campaña
    noviembre 2026`). Es la «Referencia de su pedido» que ve el proveedor.
  - `expectedArrivalDate(executionMonth, signedAt)` → `'YYYY-MM-DD'` del **último día** del mes de ejecución
    o `null`. `executionMonth` es texto libre: reconoce un nombre de mes en español (en cualquier
    combinación de mayúsculas, con o sin tilde) y un año de cuatro dígitos opcional; sin año usa el de
    `signedAt` (zona America/Santiago). Si no reconoce el mes → `null` (no se envía la fecha).

### Adaptador

**`backend/services/odooPurchaseAdapter.js`** → `createOdooPurchaseAdapter({ client })`, donde `client` es
el de `odooConnectionService.getActiveClient()`. Cada método usa `client.call(model, method, body)` y deja
pasar los `OdooError`:
- `findPartnersByVat(variants)` → `res.partner` / `search_read`, `domain: [["vat","in",variants]]`,
  `fields: ["name","vat","email","is_company"]`, `context: { "active_test": false }`.
- `findPartnersByName(name)` → `res.partner` / `search_read`, `domain: [["name","=ilike",name]]`,
  `fields: ["name","vat","email"]`, `limit: 5`, `context: { "active_test": false }` (solo para avisar de un
  posible duplicado; nunca se usa para elegir contacto).
- `resolveRutTypeId()` → `l10n_latam.identification.type` / `search_read`,
  `domain: [["name","=","RUT"],["country_id.code","=","CL"]]`, `limit: 1`; sin resultado →
  `OdooError`-compatible `ODOO_RUT_TYPE_NOT_FOUND`.
- `resolveCountryId('CL')` → `res.country` / `search_read` por `code`.
- `resolveCurrencyId('CLP')` → `res.currency` / `search_read`, `domain: [["name","=","CLP"]]`,
  `fields: ["active"]`, `context: { "active_test": false }`; no existe o está inactiva →
  `ODOO_MONEDA_INACTIVA` («La moneda CLP no está activa en Odoo»).
- `readTax(taxId, odooCompanyId)` → `account.tax` / `read`, `ids: [taxId]`,
  `fields: ["name","amount","amount_type","price_include","type_tax_use","company_id"]`. Devuelve `{ id, name,
  rate: Math.abs(amount), signedAmount: amount, amountType, priceInclude }`. Impuesto inexistente →
  `ODOO_REFERENCE_NOT_FOUND`.
- `findUserByLogin(login)` → `res.users` / `search_read`, `domain: [["login","=",login]]`,
  `fields: ["name"]`, `limit: 1` → `{ id, name }` o `null`.
- `createPartner(vals)` → `res.partner` / `create` con `{ vals_list: [vals] }` → id.
- `findOrderByOrigin(origin, odooCompanyId)` → `purchase.order` / `search_read`,
  `domain: [["origin","=",origin],["company_id","=",odooCompanyId]]`,
  `fields: ["name","state","partner_id"]`.
- `createOrder(vals, odooCompanyId)` → `purchase.order` / `create` con `{ vals_list: [vals], context: {
  "allowed_company_ids": [odooCompanyId] } }` → id; después `read` de `name`, `amount_untaxed`, `amount_tax`
  y `amount_total` para devolver `{ id, name, amountTotal }`.

### Servicio

**`backend/services/purchaseOrderService.js`** → `createPurchaseOrderService({ repo, odooConnection,
settingsRepo, contractLoader, now, claimTtlMs = 120000, createAdapter = createOdooPurchaseAdapter })`. Los
accesos a datos van en módulos delgados con knex (`purchaseOrderRepository.js`; el cargador del contrato
reutiliza los joins existentes de `contractsQueryService` / `supplierService` para traer el contrato, la
plantilla, el proveedor ya unido —`supplier_type`, `razon_social` o `full_name`, `document_type_code`,
`document_display`, `email`, `phone`, `country_code`, `address` / `direccion_empresa`— y el cliente);
las pruebas inyectan versiones en memoria. `settingsRepo` entrega, para la empresa y la plantilla del
contrato, la fila de `purchase_order_company_setting` y la de `purchase_order_template_rule` (campos de
`odoo-parametros-v2`: `tax_invoice_*`, `tax_fee_*`, `document_type`). **Reutiliza**
`backend/utils/purchaseOrderSettingsStatus.js` (`templateStatus`, `suggestDocumentType`, `DOCUMENT_TYPES`,
ya existentes) para decidir si la plantilla está pendiente y qué le falta; no copies esa lógica. De la empresa
**no uses `companyStatus`** para bloquear: exige los dos impuestos, y a esta generación solo le importa el que
el tipo de documento pide (los bloqueos de empresa se evalúan aparte, abajo).

- **`preview(draftDocumentId, { userEmail })`** → `{ ok: true, data }`, sin escribir en Odoo (solo lecturas):
  `{ can_generate, blockers: [{code, message}], warnings: [{code, message}], contract: {…}, supplier: {…},
  partner: { found, odoo_id, name, email, email_differs } | { found: false },
  odoo_company_name, product: {id,name}, document_type, tax: { id, name, rate } | null,
  calculation: { contract_amount, line_amount, tax_amount, total_amount } | null, currency_code,
  line_description, partner_ref, expected_arrival: 'YYYY-MM-DD' | null, buyer: { found, name } ,
  existing: <vista pública de la OC si ya existe> | null }`.
  **Bloqueos** (`blockers`, cada uno con su código y un mensaje en español que dice qué falta y dónde):
  `OC_CONTRATO_NO_FIRMADO` (`draft_document.status !== 'signed'`);
  `OC_EMPRESA_SIN_PARAMETROS` (no hay fila de la empresa) y `OC_EMPRESA_PENDIENTE` (falta la compañía de
  Odoo);
  `OC_PLANTILLA_SIN_REGLA` (la plantilla no tiene regla); `OC_PLANTILLA_SIN_TIPO_DOCUMENTO` (la regla genera
  OC pero no tiene tipo de documento: «La plantilla “X” está pendiente: falta el tipo de documento»);
  `OC_EMPRESA_SIN_IMPUESTO_FACTURA` / `OC_EMPRESA_SIN_IMPUESTO_BOLETA` (solo el que exige el tipo de
  documento de la plantilla; «La empresa “Y” no tiene impuesto para boleta (retención)»); `OC_SIN_PRODUCTO`;
  los de `resolvePayableAmount` y `computeOrderLine`; `OC_IMPUESTO_NO_PORCENTUAL` (el impuesto leído de
  Odoo no es de tipo porcentaje) y `OC_IMPUESTO_PRECIO_INCLUIDO` (`price_include` verdadero: rompe el
  cálculo); `OC_DOCUMENTO_NO_SOPORTADO` (el proveedor no tiene RUT: v1 solo Chile); `OC_PROVEEDOR_SIN_CORREO`
  (sin correo no se podrá enviar); `ODOO_PARTNER_AMBIGUOUS` (más de un contacto con ese RUT).
  **Avisos** (`warnings`): `OC_CONTACTO_NUEVO` (no existe contacto con ese RUT y se creará); 
  `OC_CONTACTO_MISMO_NOMBRE` (no hay contacto con ese RUT pero sí uno con el mismo nombre, con su id: puede
  ser un duplicado sin RUT); el contacto existe y su correo difiere del de Gestión (`email_differs`);
  `OC_COMPRADOR_NO_ENCONTRADO` (`userEmail` no corresponde a un usuario de Odoo: la orden saldrá a nombre
  del usuario técnico; desde el MCP, que no tiene `userEmail`, no se avisa).
  El **comprador** (`buyer`) se busca con `findUserByLogin(userEmail)` solo si hay `userEmail`.
  El **tipo de proveedor ya no decide impuestos**: solo `is_company` del contacto.
- **`generate(draftDocumentId, { via, userProfileId, userEmail })`**:
  1. Si ya hay una OC no cancelada para el contrato y su `status` ≠ `pending` →
     `{ ok: true, data: <vista pública>, already_exists: true }` **sin llamar a Odoo**.
  2. Corre `preview`; si hay bloqueos → `{ ok: false, status: 409, code: <primer bloqueo>, message,
     blockers }`.
  3. **Reclama el contrato**: inserta la fila `pending` (índice único) con `claimed_at = now`. Si ya hay una
     `pending` con `claimed_at` de hace menos de `claimTtlMs` → 409 `OC_EN_PROCESO`; si es más vieja, la
     adopta (actualiza `claimed_at`) y continúa.
  4. **Paso `partner`**: si no se encontró contacto, lo crea con `{ name, vat: <RUT canónico>,
     l10n_latam_identification_type_id, country_id (Chile), is_company: <supplier_type === 'empresa'>,
     email, phone, street: <dirección> }` (los vacíos no se envían). Guarda `odoo_partner_id`. Un contacto
     existente **no se modifica nunca**.
  5. **Paso `order`**: antes de crear, `findOrderByOrigin(<id del contrato>, odooCompanyId)`; si ya existe una
     OC con ese origen que no esté cancelada, **la adopta** (guarda `odoo_po_id` y `odoo_po_name`) en vez de
     crear otra. Si no, `createOrder` con `{ partner_id, partner_ref: <buildPartnerRef>, origin: <id del
     contrato>, company_id: <odoo_company_id>, currency_id, date_planned: <expectedArrivalDate, solo si no
     es null>, user_id: <comprador, solo si se encontró>, order_line: [[0, 0, { product_id, name:
     <buildLineDescription>, product_qty: 1, price_unit: <lineAmount>, tax_ids: [[6, 0, [<tax_id>]]] }]] }`.
     **No se envían** `date_order` ni términos de pago.
     **`origin` es la llave de idempotencia** (es lo que se busca); `partner_ref` es solo texto para el
     proveedor.
  6. Éxito: `status = 'draft'`, guarda `document_type`, `contract_amount`, `line_amount`, `tax_amount`,
     `total_amount`, `tax_id`, `tax_rate`, `currency_code`, `amount_source` y `request_snapshot` (producto,
     impuesto, descripción, referencia, ids y el total que calculó Odoo), borra `error_*`, escribe un intento
     `generate` con `ok: true`. **Verificación del total:** si el `amount_total` que devuelve Odoo es
     distinto de `total_amount`, la OC **igual queda en `draft`** y la respuesta lleva el aviso
     `OC_TOTAL_DIFIERE` con ambos números (puede ser por redondeo de $1); no es un error.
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
  amount_text (de la OC: el total; sin OC, el monto del contrato formateado si la plantilla tiene regla),
  document_type, oc: null | { status, odoo_po_name, error_step, error_message } }`. Filtro `status`:
  `sin_oc`, `borrador`, `confirmada`, `enviada`, `error` (`pending` con `error_code`). Paginado como
  `contractsQueryService`. La respuesta incluye además `odoo_base_url` (la URL de la conexión, o `null` si
  no hay) para que la web arme el enlace a Odoo.
- **Vista pública** de la OC: nunca incluye `request_snapshot` completo ni nada de la conexión.

### Rutas y permiso

- `GET /api/purchase-orders` → `authorize('read', 'PurchaseOrder')` (`listContracts`).
- `GET /api/contracts/:id/purchase-order` → `read`. `GET /api/contracts/:id/purchase-order/preview` → `read`
  (pasa el correo del usuario autenticado como `userEmail`).
- `POST /api/contracts/:id/purchase-order` → `create` (`generate`, con `via: 'web'` y el `userEmail`).
- `permissionsCatalog.js`: subject `{ id: 'PurchaseOrder', label: 'Órdenes de compra' }`, acciones
  `['read', 'create']` (las demás llegan después). Agrégalo donde más se enumeren los subjects, como se hizo
  con `OdooIntegration`. No asignes el permiso a ningún rol.
- Nodo de navegación y pantalla: **no en este recorte**.

## 4. Reglas (tabla de pruebas)

| Caso | Resultado |
|---|---|
| `$580.000` con `precio_numero` y CLP | 580000 |
| `$50.000` y `$900.000` con regla `pago_dinero_numero` | 900000 |
| Regla `none` | `OC_NO_CORRESPONDE` |
| `US$1,290` o plantilla USD | `OC_MONEDA_NO_SOPORTADA` |
| `$0` o `$12,5` | `OC_MONTO_INVALIDO` |
| Boleta, 100.000 y 15,25 % | línea 117994, impuesto −17994, total 100000 |
| Boleta, 900.000 y 15,25 % | línea 1061947, impuesto −161947, total 900000 |
| Factura, 925.000 y 19 % | línea 925000, impuesto 175750, total 1100750 |
| Boleta con tasa 0 o factura con tasa 100 | `OC_IMPUESTO_INVALIDO` |
| `12.345.678-k` | canónico `12345678-K`; variantes con puntos y con `k` |
| `mes_ejecucion` «Noviembre» firmado en 2026 | `2026-11-30` |
| `mes_ejecucion` «febrero 2028» | `2028-02-29` |
| `mes_ejecucion` «próximo mes» | `null` |
| Plantilla pendiente (sin tipo de documento) | bloqueo `OC_PLANTILLA_SIN_TIPO_DOCUMENTO` |
| Empresa sin impuesto de boleta y plantilla de factura | **sin bloqueo** por ese motivo |
| Empresa sin impuesto de boleta y plantilla de boleta | bloqueo `OC_EMPRESA_SIN_IMPUESTO_BOLETA` |
| Dos pedidos simultáneos | uno crea, el otro `OC_EN_PROCESO` |
| Contacto existente con otro correo | se usa tal cual y se avisa en `warnings` |
| Falla `createOrder` tras crear el contacto | `odoo_partner_id` guardado; reintento solo crea la orden |
| Llamar a `generate` dos veces con éxito | una sola OC; la segunda `already_exists` sin llamar a Odoo |
| Odoo devuelve un total distinto del esperado | queda `draft` con aviso `OC_TOTAL_DIFIERE` |

## 5. Recomendaciones

- El orden de los pasos y el guardado después de cada uno son lo importante: una función `runStep(name, fn)`
  que guarda el resultado o el error evita repetir el patrón.
- `preview` y `generate` comparten el cálculo (`buildOrderPlan`); `generate` no vuelve a decidir nada.
- Los códigos de error de Odoo se traducen en `backend/utils/odooErrors.js` (creado en el recorte anterior).
- El porcentaje se lee de Odoo con `readTax` **en cada previsualización y generación**; no se copia de los
  parámetros guardados (allí solo está el nombre), así un cambio de la retención en Odoo se aplica solo.

## 6. Restricciones

- **No toques** `openspec/config.yaml`, `CLAUDE.md`, `.cursor/rules/**`, `docs/**`, `backend/config.js`,
  `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**`, `infra/**` ni nada de
  `frontend/**`.
- **Las migraciones existentes no se editan**: solo se agrega la nueva. **No la corras** ni ejecutes nada que
  se conecte a la base, a Odoo o a Azure.
- **No llames** `button_confirm` ni ningún envío de correo: eso es del recorte siguiente. Solo lecturas y las
  dos creaciones de este recorte (`res.partner` y `purchase.order`).
- Sin dependencias nuevas. Mensajes, documentación y commits, en español.

## 7. Pruebas existentes

Ninguna prueba existente cambia. **No modifiques ningún archivo de prueba existente, ni para agregarle
pruebas.** Si una falla, **no la ajustes: consulta a la mesa.**

## 8. Pruebas nuevas

**Todas en archivos nuevos**, ejecutando el comportamiento; ninguna lee el código fuente ni se conecta a la
base, a Odoo o a Azure.

- **`backend/test/purchaseOrderAmount.test.js`**: cada fila de la tabla de montos; vacío; sin prefijo
  (`580000`); con separador de coma (`$1,500,000`) rechazado por `parsePriceInput`; la moneda.
- **`backend/test/purchaseOrderComputeLine.test.js`**: las tres filas reales de cálculo (boleta 100.000,
  boleta 900.000, factura 925.000); que `taxAmount` es negativo en boleta y positivo en factura; que en
  boleta `lineAmount + taxAmount` es `totalAmount`; tasa 0, tasa ≥ 100, tasa no numérica y tipo
  desconocido; redondeo (un monto cuyo bruto cae en .5 y otro en .4999); montos grandes (por ejemplo
  `12.345.678`) sin pérdida de precisión.
- **`backend/test/odooVat.test.js`**: `canonicalRut` y `rutSearchVariants` con puntos, sin puntos, `k`
  minúscula, sin guion, con espacios y con basura (`null`).
- **`backend/test/purchaseOrderText.test.js`**: `buildLineDescription` con todos los tramos, con tramos
  vacíos, `reelCount` 1 / 2 / 0 / no numérico; `buildPartnerRef` completo y sin cliente; `expectedArrivalDate`
  con las tres filas de la tabla, con año bisiesto, con tilde y mayúsculas, sin año (usa el de la firma) y con
  texto no reconocible.
- **`backend/test/odooPurchaseAdapter.test.js`**, con un cliente falso que registra llamadas: modelo, método
  y cuerpo exactos de cada método (incluido `context.active_test` y `context.allowed_company_ids`, `tax_ids`
  en comando `[6,0,ids]`, `readTax` con `rate` en valor absoluto aunque `amount` sea negativo, y `origin` en
  `findOrderByOrigin`); `ODOO_RUT_TYPE_NOT_FOUND` y `ODOO_MONEDA_INACTIVA`.
- **`backend/test/purchaseOrderService.preview.test.js`**: caso feliz de factura y caso feliz de boleta con
  el cálculo completo; cada bloqueo con su código y el mensaje que nombra la plantilla o la empresa;
  contacto encontrado, no encontrado (aviso `OC_CONTACTO_NUEVO`), mismo nombre sin RUT, ambiguo y con correo
  distinto; **el tipo de proveedor no cambia el impuesto** (proveedor persona natural con plantilla de
  factura usa el impuesto de factura); comprador encontrado y no encontrado; impuesto no porcentual y con
  precio incluido; **ninguna llamada de escritura a Odoo** en `preview`.
- **`backend/test/purchaseOrderService.generate.test.js`**, con repos en memoria y un Odoo simulado con
  estado (contactos y órdenes en listas): crea contacto y orden y deja `draft`; la orden creada lleva
  `price_unit` = línea, `tax_ids` = `[[6,0,[id]]]`, `origin` = id del contrato, `partner_ref` legible y
  `date_planned`; contacto existente no se modifica ni se duplica; segunda llamada `already_exists` sin
  llamadas a Odoo; falla de `createOrder` deja el contacto guardado, el error por paso y permite reintentar
  creando solo la orden; **adopta una OC existente por `origin`** cuando la base no la tenía registrada; dos
  `generate` simultáneos (`Promise.all`) crean una sola orden y uno recibe `OC_EN_PROCESO`; un reclamo
  viejo se adopta; el intento guarda `via` y `user_profile_id`; el mensaje de error de Odoo no contiene
  `debug`; un total distinto del de Odoo deja `draft` con `OC_TOTAL_DIFIERE`.
- **`backend/test/purchaseOrderApi.test.js`**: permisos por ruta (403 sin permiso; `read` no puede `POST`) y
  forma de las respuestas, con `createApp` y un servicio falso; que la previsualización y la generación
  reciben el correo del usuario autenticado.
- **`backend/test/purchaseOrderListContracts.test.js`**: el listado incluye solo contratos firmados, el
  filtro por estado (`sin_oc`, `borrador`, `error`) y la paginación, con repos en memoria.
- **`backend/test/purchaseOrderMigration.test.js`** (estilo de `purchaseOrderSettingsMigration.test.js`, con
  knex falso): crea las dos tablas y el índice único parcial, y `down` las elimina.

## 9. Puntos de atención

- Las llamadas a Odoo no son transaccionales entre sí: la idempotencia depende del reclamo, del índice
  único y de la búsqueda por `origin`. Una prueba debe cubrir cada una por separado.
- El campo de impuestos de la línea en Odoo 19 se llama **`tax_ids`** (no `taxes_id`). La retención es un
  impuesto de porcentaje **negativo** en Odoo: por eso se usa el valor absoluto para calcular y se envía el
  mismo id de impuesto sin tocar su signo.
- Odoo calcula los impuestos por su cuenta: nuestro cálculo es el esperado, y `OC_TOTAL_DIFIERE` avisa si
  no coinciden.
- Pruebas del perfil: `cd backend && env -u DATABASE_URL npm test`. En verde. El frontend no cambia.
