# Recorte · odoo-parametros-backend

> Encargo de Ignacio (arquitecto), 14-dic-2026. **Este texto es el prompt del propose: se usa tal
> cual.** Si algo de aquí no se puede cumplir, se consulta a la mesa; no se reinterpreta. Diseño:
> `docs/disenos/ordenes-compra-odoo.md`. Base: `odoo-conexion` ya fusionado en `preprod`.
> **Este recorte es solo backend.** La pantalla «Parámetros de OC» y su ítem de menú los hace el arquitecto
> aparte, sobre la API que deja este recorte.

## 1. Objetivo

Para generar una OC, Gestión necesita saber con qué compañía, producto, impuestos y plantilla de correo
de Odoo trabajar, y de dónde sale el monto de cada tipo de contrato. Este recorte deja **la API y los datos**
de esa parametrización; la pantalla es posterior.

Al terminar, existe una API (con permiso `OdooIntegration`) que permite:
- Para **cada empresa de Gestión**: guardar la compañía de Odoo, el producto por omisión, los impuestos de
  compra para proveedores persona natural y para proveedores empresa (pueden quedar vacíos) y la plantilla
  de correo de la OC.
- Para **cada plantilla de contrato**: guardar de qué variable sale el monto (`precio_numero`,
  `pago_dinero_numero` o «no genera OC») y, si se quiere, un producto propio que reemplaza al de la empresa.
- **Leer desde Odoo** (con la conexión activa) las listas de compañías, productos, impuestos de compra y
  plantillas de correo, para que quien configure las **elija** y no escriba ids a mano.

## 2. Arquitectura

### Migración (nueva; no la corras)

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
- **No crees migraciones de navegación ni ítems de menú** (los hace el arquitecto con la pantalla).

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
  `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**`, `infra/**` ni nada de `frontend/**`.
- **Las migraciones existentes no se editan**: solo se agrega la nueva. **No la corras** ni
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

## 8. Puntos de atención

- `odoo-conexion` ya dejó el permiso `OdooIntegration`, `createOdooClient`, `OdooError` y `odooConnectionService.getActiveClient()`: reutilízalos, no los dupliques.
- `getSettings` no debe fallar si Odoo está desactivado: las listas de Odoo se cargan por separado, solo
  los nombres ya guardados se muestran.
- Prueba del perfil: `cd backend && env -u DATABASE_URL npm test`, en verde. Como no se toca el frontend, no hace falta correrlo.
