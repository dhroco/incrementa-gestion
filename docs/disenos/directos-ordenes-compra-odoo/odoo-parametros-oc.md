# Recorte · odoo-parametros-oc (SOLO LA PANTALLA; el backend va por AOD)

> **15-dic-2026: SUPERADO** por `odoo-parametros-v2.md` (rediseño aprobado por David: tipo de documento por plantilla, impuestos de factura y boleta por empresa, una pantalla con dos listas). Este texto queda como historia de la versión 1 (#59).

> **15-dic-2026 (corrección):** la tabla `navigation_node` ya no existe (la eliminó `202605290015`); el menú se arma solo con `MENU_CONFIG` y los permisos CASL. **Este recorte NO lleva migración de navegación**; ignora cualquier mención a ellas en este texto.

> **14-dic-2026:** la migración, los servicios, las rutas y las pruebas de backend de este texto pasaron a AOD
> como `odoo-parametros-backend` (`docs/disenos/prompts/odoo-parametros-backend.md`). Aquí queda para el
> arquitecto: la página `PurchaseOrderSettingsPage.jsx`, su ítem de menú y la migración de navegación.

> Encargo de Ignacio (arquitecto), 14-dic-2026. **Este texto es el prompt del propose: se usa tal
> cual.** Si algo de aquí no se puede cumplir, se consulta a la mesa; no se reinterpreta. Diseño:
> `docs/disenos/ordenes-compra-odoo.md`. Base: `odoo-conexion` y `odoo-conexion-pantalla` ya fusionados en `preprod`.

## 1. Objetivo

Para generar una OC, Gestión necesita saber con qué compañía, producto, impuestos y plantilla de correo
de Odoo trabajar, y de dónde sale el monto de cada tipo de contrato. Eso se parametriza desde la web.

Al terminar, un administrador, desde «Administración Global → Parámetros de OC»:
- Para **cada empresa de Gestión**: elige la compañía de Odoo, el producto por omisión, los impuestos
  de compra para proveedores persona natural y para proveedores empresa (pueden quedar vacíos) y la
  plantilla de correo de la OC.
- Para **cada plantilla de contrato**: define de qué variable sale el monto (`precio_numero`,
  `pago_dinero_numero` o «no genera OC») y, si quiere, un producto propio que reemplaza al de la
  empresa.
- Todas las opciones se **eligen de listas leídas desde Odoo** (con la conexión activa); no se
  escriben ids a mano.

## 2. Arquitectura

### Migraciones (nuevas; no corras ninguna)

- `backend/migrations/202612150001_purchase_order_settings.js`, tablas nuevas (compatibles con el código
  anterior), reversible:
  - **`purchase_order_company_setting`**: `id` uuid PK, `company_id` uuid `not null unique` → `company(id)`
    `ON DELETE RESTRICT`, `odoo_company_id integer not null`, `odoo_company_name text not null`,
    `default_product_id integer null`, `default_product_name text null`,
    `tax_ids_natural jsonb not null default '[]'`, `tax_ids_empresa jsonb not null default '[]'` (listas de
    `{ "id": 2, "name": "IVA 19%" }`), `mail_template_id integer null`, `mail_template_name text null`,
    `created_at`, `updated_at` (`timestamptz not null default now()`), `updated_by uuid null` →
    `user_profile(id)` `ON DELETE SET NULL`.
  - **`purchase_order_template_rule`**: `id` uuid PK, `template_id` uuid `not null unique` →
    `template(id)` `ON DELETE CASCADE`, `amount_source varchar(24) not null` con
    `CHECK (amount_source IN ('precio_numero', 'pago_dinero_numero', 'none'))`,
    `product_id integer null`, `product_name text null`, `created_at`, `updated_at`, `updated_by` como arriba.
- `backend/migrations/202612150002_purchase_settings_navigation_nodes.js`: igual en forma a
  `202605290004_insert_proveedores_navigation_nodes.js` y a la de `odoo-conexion`:
  `NAV_ITEM_ADMIN_GLOBAL_ODOO_PARAMETROS_OC` («Parámetros de OC», ruta
  `/app/admin-global/odoo/parametros-oc`), con acciones `NAV_ACTION_ADMIN_GLOBAL_ODOO_PARAMETROS_OC_READ`
  y `..._UPDATE`. `sort_order` justo después del de «Integración Odoo». `down` los borra.

### Backend

- **`backend/utils/suggestAmountSource.js`** (pura): `suggestAmountSource(contentJson)` recorre el JSON
  TipTap de la plantilla y devuelve `'pago_dinero_numero'` si hay una variable `pago_dinero_numero`;
  `'none'` si no hay ni `precio_numero` ni `pago_dinero_numero`; y `null` (sin sugerencia) si solo hay
  `precio_numero`: en ese caso no se puede saber si es dinero o canje y la decisión es de una persona.
  Una variable se reconoce por un nodo con `type: 'variable'` y `attrs.variableId`.
- **`backend/services/odooLookupService.js`**: `createOdooLookupService({ getClient })`, con
  `getClient = odooConnectionService.getActiveClient`. Solo lectura. Cada método devuelve
  `{ ok: true, data }` o `{ ok: false, status, code, message }` (los `OdooError` se traducen: conexión
  desactivada → 409 `ODOO_NOT_ACTIVE`; los demás, 502 con el mensaje en español del error).
  - `listCompanies()` → `res.company` / `search_read`, `fields: ["name"]` → `[{ id, name }]`.
  - `listProducts({ odooCompanyId, search })` → `product.product` / `search_read`, `domain`:
    `[["purchase_ok","=",true],["type","=","service"],["company_id","in",[false, odooCompanyId]]]` más
    `["name","ilike",search]` si hay texto; `fields: ["name"]`, `limit: 50`.
  - `listPurchaseTaxes({ odooCompanyId })` → `account.tax` / `search_read`, `domain`:
    `[["type_tax_use","=","purchase"],["company_id","=",odooCompanyId]]`, `fields: ["name","amount"]`.
  - `listMailTemplates()` → `mail.template` / `search_read`, `domain`: `[["model","=","purchase.order"]]`,
    `fields: ["name"]`.
  - `verifyReferences({ odooCompanyId, productId, taxIds, mailTemplateId })`: lee con `read` (por `ids`) cada
    id que viene y devuelve los **nombres que dice Odoo**; si algún id no existe →
    `{ ok: false, status: 400, code: 'ODOO_REFERENCE_NOT_FOUND', message }`.
- **`backend/services/purchaseOrderSettingsService.js`**:
  `createPurchaseOrderSettingsService({ repo, lookup, now })`; el acceso a datos va en `repo` (módulo
  delgado `purchaseOrderSettingsRepository.js` con knex; lo inyectable se prueba con uno en memoria).
  - `getSettings()` → `{ companies: [...], templates: [...] }`. **companies**: todas las empresas de
    Gestión con `{ company_id, company_name, setting: null | {…campos de la tabla…} }`. **templates**: las
    plantillas de contrato con proveedor (las que lista `standardTemplatesService`, sin las inactivas) con
    `{ template_id, code, name, country_code, currency_code, suggested_amount_source, rule: null | {…} }`;
    `suggested_amount_source` sale de `suggestAmountSource(content_json)`.
  - `saveCompanySetting(companyId, input, actor)`: valida que la empresa exista, que los ids sean enteros
    positivos y que `tax_ids_*` sean listas de enteros; llama `lookup.verifyReferences` y **guarda los
    nombres que devolvió Odoo, no los que mande el cliente**; upsert por `company_id`.
  - `saveTemplateRule(templateId, input, actor)`: valida que la plantilla exista, que `amount_source` sea
    uno de los tres valores y, si hay `product_id`, lo verifica en Odoo; upsert por `template_id`.
    `deleteTemplateRule(templateId)`: borra la regla (la plantilla vuelve a «sin regla»).
  - Una plantilla con `currency_code` distinto de `CLP` o un país distinto de `CL` **no admite** una regla
    distinta de `none`: error 400 `OC_PLANTILLA_NO_SOPORTADA` («La v1 solo genera OC para plantillas de
    Chile en CLP»).
- **Controlador y rutas** (cableado en `app.js`, servicios inyectables en `createApp`):
  - `GET /api/admin/odoo/options/companies`, `/products?odooCompanyId=&search=`,
    `/taxes?odooCompanyId=`, `/mail-templates` → `authorize('read', 'OdooIntegration')`.
  - `GET /api/admin/odoo/purchase-settings` → `read`.
  - `PUT /api/admin/odoo/purchase-settings/companies/:companyId` → `update`.
  - `PUT /api/admin/odoo/purchase-settings/templates/:templateId` → `update`.
  - `DELETE /api/admin/odoo/purchase-settings/templates/:templateId` → `update`.

### Frontend

Página **`frontend/src/pages/PurchaseOrderSettingsPage.jsx`** en `/app/admin-global/odoo/parametros-oc`,
con su ítem en `MENU_CONFIG` (`check: { action: 'read', subject: 'OdooIntegration' }`) y su ícono en `sidebarIconography.jsx`. Mismo estilo y
convenciones que `odoo-conexion`.
- Sección **Empresas**: una tarjeta por empresa de Gestión con selectores (compañía de Odoo, producto,
  impuestos persona natural, impuestos empresa —selección múltiple—, plantilla de correo) y **Guardar**.
  Al elegir la compañía se cargan productos e impuestos de esa compañía.
- Sección **Plantillas**: tabla con código, nombre, país/moneda y un selector «Monto de la OC»
  (`Precio`, `Pago en dinero`, `No genera OC`, `Sin definir`) y el producto propio opcional. Si hay
  sugerencia, se muestra como texto («Sugerido: Pago en dinero») y **no se aplica sola**. Las plantillas
  que no son de Chile en CLP aparecen deshabilitadas con la nota «Fuera de la v1».
- Si la integración está desactivada (`ODOO_NOT_ACTIVE`): aviso con enlace a «Integración Odoo»; los
  selectores no se cargan.

## 3. Reglas

| Caso | Resultado |
|---|---|
| Plantilla con `pago_dinero_numero` | sugerencia `pago_dinero_numero` |
| Plantilla sin variables de precio | sugerencia `none` |
| Plantilla solo con `precio_numero` | sin sugerencia (`null`) |
| Guardar con un producto que no existe en Odoo | 400 `ODOO_REFERENCE_NOT_FOUND` |
| Guardar con la integración desactivada | 409 `ODOO_NOT_ACTIVE`, no se guarda nada |
| Regla `precio_numero` para una plantilla de México | 400 `OC_PLANTILLA_NO_SOPORTADA` |
| Impuestos vacíos | válido: la OC irá sin impuestos |

## 4. Recomendaciones

- Un solo lugar traduce `OdooError` a `{ ok:false, status, code, message }`; `odooLookupService` y los
  servicios de los recortes siguientes lo reutilizan (`backend/utils/odooErrors.js`).
- Las listas se piden bajo demanda, no al abrir la página entera.

## 5. Restricciones

- **No toques** `openspec/config.yaml`, `CLAUDE.md`, `.cursor/rules/**`, `docs/**`, `backend/config.js`,
  `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**`, `infra/**`.
- **Las migraciones existentes no se editan**: solo se agregan las dos nuevas. **No las corras** ni
  ejecutes nada que se conecte a la base, a Odoo ni a Azure.
- **Solo lecturas a Odoo** en este recorte: ninguna llamada `create`, `write`, `unlink` ni `button_*`.
- Sin dependencias nuevas. Mensajes, documentación y commits, en español.

## 6. Pruebas existentes

Ninguna prueba existente cambia. **No modifiques ningún archivo de prueba existente, ni para agregarle
pruebas.** Si una falla, **no la ajustes: consulta a la mesa.**

## 7. Pruebas nuevas

**Todas en archivos nuevos**, ejecutando el comportamiento; ninguna lee el código fuente ni se conecta a la
base, a Odoo o a Azure.

- **`backend/test/suggestAmountSource.test.js`**: las tres filas de la tabla, con documentos TipTap mínimos
  (variables anidadas en párrafos y en listas); documento vacío → `none`.
- **`backend/test/odooLookupService.test.js`**, con un cliente falso que registra las llamadas: el modelo,
  el método y el `domain` exactos de cada lista (incluido `company_id in [false, id]` y el `ilike`); todas
  las llamadas son de lectura (`search_read` o `read`); `ODOO_NOT_ACTIVE` y un `OdooError` de red se
  traducen a 409 y 502; `verifyReferences` devuelve los nombres de Odoo y falla con un id inexistente.
- **`backend/test/purchaseOrderSettingsService.test.js`**, con `repo` en memoria y `lookup` falso: guardar y
  releer por empresa; **el nombre guardado es el de Odoo aunque el cliente mande otro**; upsert (guardar
  dos veces no duplica); ids inválidos; regla por plantilla (los tres valores, un cuarto valor rechazado);
  borrar la regla; plantilla de México o en USD solo admite `none`; `getSettings` junta empresas, plantillas
  y sugerencias.
- **`backend/test/purchaseOrderSettingsApi.test.js`**: permisos por ruta (sin permiso 403, `read` solo los
  `GET`, `update` las escrituras) con `createApp` y servicios falsos.
- **`frontend/src/pages/PurchaseOrderSettingsPage.test.jsx`**: renderiza empresas y plantillas; la
  sugerencia se muestra pero no se aplica; plantillas fuera de la v1 deshabilitadas; aviso si la
  integración está desactivada; guardar llama a la API con el cuerpo esperado.

## 8. Puntos de atención

- `odoo-conexion` ya dejó el permiso `OdooIntegration` y el cliente, y `odoo-conexion-pantalla` la página de la conexión: reutilízalos, no los dupliques.
- `getSettings` no debe fallar si Odoo está desactivado: las listas de Odoo se cargan por separado, solo
  los nombres ya guardados se muestran.
- Pruebas del perfil: `cd backend && env -u DATABASE_URL npm test`, `cd frontend && npm test` y
  `cd frontend && npm run lint`. Las tres en verde.
