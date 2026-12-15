# odoo-reference-lookup Specification

## Purpose
TBD - created by archiving change odoo-parametros-backend. Update Purpose after archive.
## Requirements
### Requirement: Odoo errors translate in one place

`backend/utils/odooErrors.js` SHALL export `translateOdooError(err)`. When `err` is an `OdooError` with `code` `ODOO_NOT_ACTIVE`, it SHALL return `{ ok: false, status: 409, code: 'ODOO_NOT_ACTIVE', message: err.message }`. When `err` is any other `OdooError`, it SHALL return `{ ok: false, status: 502, code: err.code, message: err.message }`. When `err` is not an `OdooError`, it SHALL return `null`. The returned object SHALL NOT include a traceback or a `debug` field. `odooLookupService` SHALL use this function for every `OdooError` thrown by `getClient` or by `call`.

#### Scenario: Inactive integration

- **WHEN** `getClient` throws `OdooError` with `code` `ODOO_NOT_ACTIVE` and message «La integración con Odoo está desactivada»
- **THEN** the lookup method returns status 409, code `ODOO_NOT_ACTIVE`, and that message

#### Scenario: Network failure

- **WHEN** `call` throws `OdooError` with `code` `ODOO_UNREACHABLE` and a Spanish message
- **THEN** the lookup method returns status 502, code `ODOO_UNREACHABLE`, and that message

### Requirement: Read-only catalogs use the active client

`createOdooLookupService({ getClient })` SHALL call `getClient` for each list or verify request that has valid arguments, and SHALL invoke only `search_read` or `read` on the returned client. It SHALL NOT call `create`, `write`, `unlink`, or any `button_*` method.

`listCompanies()` SHALL `search_read` `res.company` with `{ domain: [], fields: ['name'] }` and return `{ ok: true, data }` as `{ id, name }[]`.

`listProducts({ odooCompanyId, search })` SHALL `search_read` `product.product` with `fields: ['name']`, `limit: 50`, and domain `[['purchase_ok', '=', true], ['type', '=', 'service'], ['company_id', 'in', [false, odooCompanyId]]]`. The value `false` SHALL be the JSON boolean. When `search` trims to a non-empty string, the domain SHALL also end with `['name', 'ilike', trimmed]`. When `search` is missing or blank, that clause SHALL be absent.

`listPurchaseTaxes({ odooCompanyId })` SHALL `search_read` `account.tax` with domain `[['type_tax_use', '=', 'purchase'], ['company_id', '=', odooCompanyId]]` and `fields: ['name', 'amount']`. Each item SHALL be `{ id, name, amount }` using the numeric `amount` returned by Odoo, without reformatting.

`listMailTemplates()` SHALL `search_read` `mail.template` with domain `[['model', '=', 'purchase.order']]` and `fields: ['name']`, returning `{ id, name }[]`.

#### Scenario: Product domain includes shared products and optional search

- **WHEN** `listProducts` is called with `odooCompanyId` 7 and `search` `  diseño `
- **THEN** the client is called once with model `product.product`, method `search_read`, `limit` 50, `fields` `['name']`, and domain `[['purchase_ok', '=', true], ['type', '=', 'service'], ['company_id', 'in', [false, 7]], ['name', 'ilike', 'diseño']]`

#### Scenario: Blank search omits ilike

- **WHEN** `listProducts` is called with a positive `odooCompanyId` and a blank `search`
- **THEN** the domain has exactly the three clauses `purchase_ok`, `type` `service`, and `company_id` `in` `[false, odooCompanyId]`

#### Scenario: Companies, purchase taxes, and mail templates

- **WHEN** `listCompanies`, `listPurchaseTaxes({ odooCompanyId: 4 })`, and `listMailTemplates` are called
- **THEN** they `search_read` `res.company` with `fields` `['name']`, `account.tax` with the purchase domain and `fields` `['name', 'amount']`, and `mail.template` with model `purchase.order` and `fields` `['name']`
- **AND** every recorded method is `search_read` or `read`

### Requirement: Company id is a positive integer before any Odoo call

`listProducts` and `listPurchaseTaxes` SHALL reject an `odooCompanyId` that is not a positive safe integer (a number, or a decimal integer string) with `{ ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'Indica la compañía de Odoo' }` and SHALL NOT call `getClient`.

#### Scenario: Invalid company query

- **WHEN** `listProducts` or `listPurchaseTaxes` is called with `odooCompanyId` `0`, `-1`, `1.5`, or `'abc'`
- **THEN** the result is status 400 and code `VALIDATION_ERROR`
- **AND** `getClient` is not called

### Requirement: verifyReferences returns Odoo names or a missing-id error

`verifyReferences({ odooCompanyId, productId, taxIds, mailTemplateId })` SHALL `read` only the ids that were provided: `res.company` and `product.product` and `mail.template` with `fields: ['name']`, and `account.tax` with `fields: ['name']`, each call body `{ ids, fields }`. On success it SHALL return `{ ok: true, data }` whose names are the ones Odoo returned: `company`, `product`, and `mailTemplate` as `{ id, name }` when requested, and `taxes` as `{ id, name }[]` in the same order as `taxIds`.

If any requested id is absent from the `read` result, OR the `read` throws an `OdooError` whose code is not `ODOO_NOT_ACTIVE`, `ODOO_TIMEOUT`, `ODOO_UNREACHABLE`, `ODOO_AUTH`, `ODOO_NOT_FOUND`, or `ODOO_BAD_RESPONSE`, the method SHALL return `{ ok: false, status: 400, code: 'ODOO_REFERENCE_NOT_FOUND', message: 'No se encontró en Odoo el identificador indicado' }`. `ODOO_NOT_ACTIVE` SHALL still be status 409. `ODOO_TIMEOUT`, `ODOO_UNREACHABLE`, `ODOO_AUTH`, `ODOO_NOT_FOUND`, and `ODOO_BAD_RESPONSE` SHALL still be status 502 with their own code and Spanish message.

#### Scenario: Names come from Odoo

- **WHEN** `verifyReferences` is called with a company id, a product id, tax ids, and a mail template id, and each `read` returns those records with names
- **THEN** `data.company.name`, `data.product.name`, each tax `name`, and `data.mailTemplate.name` are the names from those `read` calls
- **AND** every call method is `read`

#### Scenario: Unknown id

- **WHEN** one requested id is missing from the `read` result, or that `read` throws `OdooError` `ODOO_API_ERROR`
- **THEN** the result is status 400 and code `ODOO_REFERENCE_NOT_FOUND`
