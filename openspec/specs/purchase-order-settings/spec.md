# purchase-order-settings Specification

## Purpose
TBD - created by archiving change odoo-parametros-backend. Update Purpose after archive.
## Requirements
### Requirement: Purchase order settings tables

The backend SHALL add migration `backend/migrations/202612150001_purchase_order_settings.js` and SHALL NOT modify any existing migration. This change SHALL NOT run the migration or connect to PostgreSQL, Odoo, or Azure.

`up` SHALL create only `purchase_order_company_setting` and `purchase_order_template_rule`. `down` SHALL drop `purchase_order_template_rule` and then `purchase_order_company_setting`.

`purchase_order_company_setting` SHALL have: `id` uuid primary key default `gen_random_uuid()`; `company_id` uuid not null unique referencing `company(id)` ON DELETE RESTRICT; `odoo_company_id` integer not null; `odoo_company_name` text not null; `default_product_id` integer null; `default_product_name` text null; `tax_ids_natural` jsonb not null default `[]`; `tax_ids_empresa` jsonb not null default `[]`; `mail_template_id` integer null; `mail_template_name` text null; `created_at` and `updated_at` timestamptz not null default `now()`; `updated_by` uuid null referencing `user_profile(id)` ON DELETE SET NULL.

`purchase_order_template_rule` SHALL have: `id` uuid primary key default `gen_random_uuid()`; `template_id` uuid not null unique referencing `template(id)` ON DELETE CASCADE; `amount_source` varchar(24) not null with CHECK `amount_source IN ('precio_numero', 'pago_dinero_numero', 'none')`; `product_id` integer null; `product_name` text null; `created_at`, `updated_at`, and `updated_by` as on the company table.

Application startup SHALL NOT query these tables. No navigation or menu migration SHALL be added.

#### Scenario: New reversible tables only

- **WHEN** the migration is applied and then rolled back
- **THEN** `up` creates those two tables with the columns, unique keys, foreign keys, jsonb default `[]`, and the `amount_source` CHECK
- **AND** `down` drops only those two tables

### Requirement: Amount source suggestion from template JSON

`suggestAmountSource(contentJson)` in `backend/utils/suggestAmountSource.js` SHALL be a pure function. It SHALL treat as a variable only a node with `type: 'variable'` and `attrs.variableId`, including nodes nested in paragraphs and lists. It SHALL return `'pago_dinero_numero'` when that variable id occurs, even if `precio_numero` also occurs. It SHALL return `'none'` when neither id occurs, including a null or empty document. It SHALL return `null` when `precio_numero` occurs and `pago_dinero_numero` does not.

#### Scenario: Pago dinero takes priority

- **WHEN** the TipTap document contains a `variable` node `pago_dinero_numero` nested in a paragraph and also `precio_numero`
- **THEN** `suggestAmountSource` returns `'pago_dinero_numero'`

#### Scenario: No price variables

- **WHEN** the document is empty or has no `precio_numero` and no `pago_dinero_numero` variable node
- **THEN** `suggestAmountSource` returns `'none'`

#### Scenario: Only precio numero

- **WHEN** the only matching variable, nested in a list item, is `precio_numero`
- **THEN** `suggestAmountSource` returns `null`

### Requirement: Reading settings does not call Odoo

`createPurchaseOrderSettingsService({ repo, lookup, now })` SHALL load settings through `repo` only. `getSettings()` SHALL NOT call `lookup` or `getClient`. It SHALL return `{ companies, templates }`.

`companies` SHALL list every Gestión company as `{ company_id, company_name, setting }`, where `company_name` is `company.business_name` and `setting` is `null` or the stored company row. `templates` SHALL list standard templates (`template` joined to `template_standard`) with `status` `active`, as `{ template_id, code, name, country_code, currency_code, suggested_amount_source, rule }`. `suggested_amount_source` SHALL be `suggestAmountSource(content_json)`. `rule` SHALL be `null` or the stored template rule. Inactive templates SHALL be omitted. A deactivated Odoo integration SHALL NOT make `getSettings` fail.

#### Scenario: Companies, active templates, and suggestions

- **WHEN** `getSettings` runs with companies with and without a setting, an active template whose JSON has `pago_dinero_numero`, an active template with only `precio_numero`, an active template with neither, and an inactive template
- **THEN** every company is present, settings are null only where no row exists, the three active templates carry suggestions `'pago_dinero_numero'`, `null`, and `'none'`, and the inactive template is absent
- **AND** `lookup` is not called

### Requirement: Saving a company setting stores Odoo names

`saveCompanySetting(companyId, input, actor)` SHALL return 404 `COMPANY_NOT_FOUND` with message «La empresa no existe» when the company does not exist, and SHALL NOT call `lookup`.

`odoo_company_id` SHALL be a positive safe integer. `default_product_id` and `mail_template_id` SHALL be a positive safe integer or null. `tax_ids_natural` and `tax_ids_empresa` SHALL be arrays of positive safe integers; omitted arrays SHALL be treated as empty. Empty tax arrays SHALL be valid. JSON strings SHALL NOT count as integers. Otherwise the result SHALL be 400 `VALIDATION_ERROR` with message «Los identificadores de Odoo deben ser enteros positivos», and `lookup` SHALL NOT be called.

Otherwise it SHALL call `lookup.verifyReferences` with the Odoo company id, the product id when present, the tax ids, and the mail template id when present. When that result is not ok, the service SHALL return it unchanged and SHALL NOT write. On success it SHALL upsert one row per `company_id`, storing `odoo_company_name`, `default_product_name`, tax entries `{ id, name }`, and `mail_template_name` from the lookup result, not from the request body. A second save for the same company SHALL update that row and SHALL NOT insert another. `updated_by` SHALL be `actor` and `updated_at` SHALL be `now()`.

#### Scenario: Stored name is the one from Odoo

- **WHEN** the client sends a product id together with a different product name, and `verifyReferences` returns another name for that id
- **THEN** the stored product name is the name from `verifyReferences`
- **AND** reading the setting again returns that stored name

#### Scenario: Second save updates the same row

- **WHEN** `saveCompanySetting` succeeds twice for the same `companyId`
- **THEN** the repository contains one row for that company

#### Scenario: Unknown Odoo id saves nothing

- **WHEN** `verifyReferences` returns 400 `ODOO_REFERENCE_NOT_FOUND`
- **THEN** the service returns that status and code
- **AND** the repository has no new or updated row

#### Scenario: Inactive integration saves nothing

- **WHEN** `verifyReferences` returns 409 `ODOO_NOT_ACTIVE`
- **THEN** the service returns status 409 and code `ODOO_NOT_ACTIVE`
- **AND** the repository is unchanged

#### Scenario: Empty taxes are valid

- **WHEN** both tax lists are empty and the remaining references exist in Odoo
- **THEN** the save succeeds and both stored tax lists are empty

### Requirement: Template amount rules

`saveTemplateRule(templateId, input, actor)` SHALL return 404 `TEMPLATE_NOT_FOUND` with message «La plantilla no existe» when the id is not a standard template. `amount_source` SHALL be `precio_numero`, `pago_dinero_numero`, or `none`. Any other value SHALL yield 400 `VALIDATION_ERROR` with message «El origen del monto no es válido», without calling `lookup`.

When `currency_code` is not `CLP` or `country_code` is not `CL`, an `amount_source` other than `none` SHALL yield 400 `OC_PLANTILLA_NO_SOPORTADA` with message «La v1 solo genera OC para plantillas de Chile en CLP», and SHALL NOT write. `none` SHALL be allowed for those templates.

When `product_id` is a positive safe integer, the service SHALL `verifyReferences({ productId })` and SHALL store `product_name` from Odoo. A failed verify SHALL NOT write. Null `product_id` SHALL be stored as null without a product read. The write SHALL be an upsert on `template_id`.

`deleteTemplateRule(templateId)` SHALL return the same 404 when the standard template does not exist. When it exists, it SHALL delete the rule row if present and return success, leaving the template with no rule.

#### Scenario: The three sources and a rejected fourth

- **WHEN** a Chile CLP template is saved with `precio_numero`, then `pago_dinero_numero`, then `none`
- **THEN** each save succeeds and the stored `amount_source` is that value
- **WHEN** `amount_source` is any other string
- **THEN** the result is 400 `VALIDATION_ERROR` and no row is written

#### Scenario: Mexico or USD only allows none

- **WHEN** the template `country_code` is not `CL` or `currency_code` is not `CLP`, and `amount_source` is `precio_numero`
- **THEN** the result is 400 `OC_PLANTILLA_NO_SOPORTADA` with message «La v1 solo genera OC para plantillas de Chile en CLP»
- **WHEN** that same template is saved with `amount_source` `none`
- **THEN** the save succeeds

#### Scenario: Delete clears the rule

- **WHEN** a template has a rule and `deleteTemplateRule` is called
- **THEN** a following read shows `rule` null

### Requirement: Settings API authorization

The backend SHALL register these routes on `createApp`, with `odooLookupService` and `purchaseOrderSettingsService` injectable:

- `GET /api/admin/odoo/options/companies`
- `GET /api/admin/odoo/options/products`
- `GET /api/admin/odoo/options/taxes`
- `GET /api/admin/odoo/options/mail-templates`
- `GET /api/admin/odoo/purchase-settings`
- `PUT /api/admin/odoo/purchase-settings/companies/:companyId`
- `PUT /api/admin/odoo/purchase-settings/templates/:templateId`
- `DELETE /api/admin/odoo/purchase-settings/templates/:templateId`

Each GET SHALL require `authorize('read', 'OdooIntegration')`. Each PUT and the DELETE SHALL require `authorize('update', 'OdooIntegration')`. A caller without that permission SHALL receive 403. A caller with only `read` SHALL receive 403 on PUT and DELETE. Successful responses SHALL use the existing `{ data, meta }` shape, and errors SHALL use `{ error: { code, message }, meta }` with the Spanish message from the service.

#### Scenario: No permission

- **WHEN** a request to any of these routes is made without `OdooIntegration`
- **THEN** the response status is 403

#### Scenario: Read cannot write

- **WHEN** the caller has only `read` on `OdooIntegration`
- **THEN** the five GET routes are allowed
- **AND** both PUT routes and the DELETE route respond 403

#### Scenario: Update can write

- **WHEN** the caller has only `update` on `OdooIntegration`
- **THEN** both PUT routes and the DELETE route are allowed
- **AND** the five GET routes respond 403
