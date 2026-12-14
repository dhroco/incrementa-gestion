# odoo-connection Specification

## Purpose
TBD - created by archiving change odoo-conexion. Update Purpose after archive.
## Requirements
### Requirement: Singleton odoo_connection table

The backend SHALL add migration `backend/migrations/202612140001_odoo_connection.js` creating table `odoo_connection` and no other table. The migration SHALL be reversible: `down` drops only that table. Existing migration files SHALL NOT be modified. The table SHALL have: `id` uuid primary key default `gen_random_uuid()`; `singleton` boolean not null default true with a UNIQUE constraint and a CHECK that forces it true; `base_url` text not null; `database_name` text not null; `login` text not null; `api_key_encrypted` text not null; `api_key_expires_at` date null; `is_active` boolean not null default false; `last_test_at` timestamptz null; `last_test_ok` boolean null; `last_test_message` text null; `created_at` and `updated_at` timestamptz not null default `now()`; `updated_by` uuid null referencing `user_profile(id)` ON DELETE SET NULL. Application code SHALL NOT query this table during process startup. This change SHALL NOT run the migration.

#### Scenario: Schema is a new reversible table

- **WHEN** the migration file is inspected
- **THEN** `up` creates `odoo_connection` with the columns, the singleton UNIQUE and CHECK, and the `updated_by` foreign key
- **AND** `down` drops `odoo_connection`

### Requirement: API key encryption with a master key from the environment

`backend/lib/secretBox.js` SHALL export `createSecretBox({ env = process.env } = {})` returning `{ isConfigured, encrypt, decrypt }` implemented with AES-256-GCM from `node:crypto`. It SHALL read `env.ODOO_CLAVE_CIFRADO` and, when present, `env.ODOO_CLAVE_CIFRADO_ANTERIOR`. It SHALL NOT read `backend/config.js`. Each configured key SHALL be standard base64 decoding to exactly 32 bytes. `isConfigured()` SHALL return true only when the current key decodes to 32 bytes, and false when it is missing, empty, or any other length. `encrypt` and `decrypt` SHALL throw `Error` with `code: 'SECRET_KEY_MISSING'` when the current key is missing or empty, and `code: 'SECRET_KEY_INVALID'` when a present current or previous key does not decode to 32 bytes. The token SHALL be `v1.<idClave>.<iv>.<tag>.<cifrado>` with base64url parts and no padding. `idClave` SHALL be the first 8 lowercase hex characters of the SHA-256 of the raw 32 key bytes. The IV SHALL be 12 random bytes per encryption and the GCM tag SHALL be 16 bytes. `decrypt` SHALL select the current or previous key whose `idClave` matches. A wrong key, an unknown id, a tampered IV, tag, or ciphertext, or an invalid token format SHALL throw `code: 'SECRET_DECRYPT_FAILED'` with a generic message. No error message SHALL include the plaintext, the token, or either key.

#### Scenario: Round trip and unique tokens

- **WHEN** the same plaintext is encrypted twice with a valid 32-byte current key
- **THEN** both tokens decrypt back to that plaintext
- **AND** the two tokens differ

#### Scenario: Tampered token or wrong key fails closed

- **WHEN** one character of the ciphertext, of the tag, or of the IV is changed, or the token was produced with a key that is neither the current nor the previous key
- **THEN** `decrypt` throws `code: 'SECRET_DECRYPT_FAILED'`
- **AND** the error message does not contain the plaintext

#### Scenario: Previous key still decrypts

- **WHEN** a token was encrypted with a key that is now `ODOO_CLAVE_CIFRADO_ANTERIOR` and a different valid key is `ODOO_CLAVE_CIFRADO`
- **THEN** `decrypt` returns the original plaintext

#### Scenario: Missing or wrong-length key

- **WHEN** `ODOO_CLAVE_CIFRADO` is absent
- **THEN** `isConfigured()` returns false and `encrypt` throws `code: 'SECRET_KEY_MISSING'`
- **WHEN** the current key decodes to 31 or 33 bytes
- **THEN** `encrypt` throws `code: 'SECRET_KEY_INVALID'`

### Requirement: Odoo base URL validation

`validateOdooBaseUrl(url, { environment })` SHALL be a pure function returning `{ ok: true, value }` or `{ ok: false, message }`. It SHALL accept a non-empty URL with protocol `https:`, and protocol `http:` only when `environment` is not `prod`. It SHALL reject a username or password, a query, a fragment, and a path other than `/`. A trailing slash SHALL be removed. `value` SHALL be the URL origin. Host comparison SHALL be lowercase. It SHALL reject hosts matching `169.254.*` and the host `metadata.google.internal`. Messages SHALL be Spanish: empty → «Ingresa la URL de Odoo»; `http:` in `prod` → «En producción la URL debe ser https»; credentials → «La URL no debe incluir usuario ni contraseña»; query or fragment → «La URL no debe incluir parámetros ni fragmento»; path → «La URL no debe incluir una ruta»; blocked host → «La URL apunta a un destino no permitido»; any other invalid URL → «La URL de Odoo no es válida».

#### Scenario: Pre-prod HTTP host is accepted outside production

- **WHEN** `validateOdooBaseUrl('http://ca-odoo-preprod', { environment: 'dev' })` is called
- **THEN** the result is `{ ok: true, value: 'http://ca-odoo-preprod' }`

#### Scenario: HTTP is rejected in production

- **WHEN** `validateOdooBaseUrl('http://ca-odoo-preprod', { environment: 'prod' })` is called
- **THEN** `ok` is false and `message` is «En producción la URL debe ser https»

#### Scenario: Credentials, path, query, and metadata are rejected

- **WHEN** the URL is `https://usuario:clave@host`, or has a path other than `/`, or has a query or fragment, or the host is `169.254.169.254` or `metadata.google.internal`
- **THEN** `ok` is false and `message` is the Spanish message for that case

#### Scenario: Trailing slash normalizes to the origin

- **WHEN** the URL is `https://odoo.example.com/`
- **THEN** `ok` is true and `value` is `https://odoo.example.com`

### Requirement: JSON-2 client hides secrets and tracebacks

`backend/lib/odooClient.js` SHALL export `OdooError` and `createOdooClient({ baseUrl, database, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 20000 })`. `OdooError` SHALL extend `Error` and carry `code`, `status` (HTTP status or `null`), `odooName`, and `odooMessage`. `call(model, method, body = {})` SHALL `POST` `{baseUrl}/json/2/{model}/{method}` with header `Authorization` equal to `bearer <apiKey>`, header `X-Odoo-Database` equal to `database`, header `Content-Type` equal to `application/json`, and a JSON body. A 2xx JSON body SHALL be returned as parsed. HTTP 401 or 403 SHALL throw `ODOO_AUTH` with message «La clave de API o el usuario no son válidos». HTTP 404 SHALL throw `ODOO_NOT_FOUND` with message «La URL o la base de datos no son correctas». Any other HTTP status of 400 or greater SHALL throw `ODOO_API_ERROR` with `odooName` and `odooMessage` taken from JSON fields `name` and `message`; `odooMessage` SHALL be at most 500 characters. A non-JSON body SHALL throw `ODOO_BAD_RESPONSE`. A `fetch` rejection that is not an abort SHALL throw `ODOO_UNREACHABLE`. An aborted request SHALL throw `ODOO_TIMEOUT`. The client SHALL pass an `AbortSignal` that aborts at `timeoutMs`. No error message, `odooName`, or `odooMessage` SHALL contain `debug` or the API key. The client SHALL NOT copy the `debug` field.

#### Scenario: Successful call sends the exact request

- **WHEN** `call('res.users', 'search_read', { domain: [['login', '=', 'tech']], limit: 1 })` runs against a fake `fetchImpl` that returns JSON
- **THEN** the request is `POST {baseUrl}/json/2/res.users/search_read` with the three headers and that JSON body
- **AND** `call` resolves to the parsed JSON

#### Scenario: HTTP errors map without debug or the API key

- **WHEN** the fake response is HTTP 401, HTTP 404, HTTP 500 with body `{ name, message, debug }`, or a non-JSON body
- **THEN** the thrown codes are `ODOO_AUTH`, `ODOO_NOT_FOUND`, `ODOO_API_ERROR`, and `ODOO_BAD_RESPONSE` respectively
- **AND** the 500 error carries `odooName` and `odooMessage` from `name` and `message`
- **AND** no error field or message contains `debug` or the API key

#### Scenario: Network failure and timeout

- **WHEN** `fetchImpl` throws, or it waits on the abort signal and `timeoutMs` is short
- **THEN** the codes are `ODOO_UNREACHABLE` and `ODOO_TIMEOUT` respectively
- **AND** neither message contains the API key

### Requirement: Public connection view never exposes the key

`createOdooConnectionService({ repo, secretBox, createClient, environment, now })` SHALL expose `getConnection`, `saveConnection`, `testConnection`, `setActive`, and `getActiveClient`. `toPublicView` SHALL be the only builder of the external view. The view SHALL include `configured`, `base_url`, `database_name`, `login`, `has_api_key`, `api_key_expires_at`, `key_expires_soon`, `is_active`, `last_test_at`, `last_test_ok`, `last_test_message`, and `encryption_ready`. It SHALL NOT include `api_key` or `api_key_encrypted`. `encryption_ready` SHALL equal `secretBox.isConfigured()`. `key_expires_soon` SHALL be true when `api_key_expires_at` is set and the Santiago calendar-day distance from `now` is 30 or fewer, including dates already past, and false when the date is null or more than 30 days ahead. With no row, `configured`, `has_api_key`, and `is_active` SHALL be false, `key_expires_soon` SHALL be false, and the other nullable fields SHALL be null. Walking every value of a view after a save SHALL NOT find the plaintext API key nor the ciphertext.

#### Scenario: Expiry window uses the injected clock

- **WHEN** `now` is fixed and `api_key_expires_at` is 29 days ahead, 31 days ahead, or 1 day in the past, measured in `America/Santiago`
- **THEN** `key_expires_soon` is true, false, and true respectively

#### Scenario: Saved key is absent from the view

- **WHEN** a connection is saved with an API key
- **THEN** no value in the public view equals that key or its ciphertext
- **AND** `has_api_key` is true

### Requirement: Saving a connection

`saveConnection(input, actorUserProfileId)` SHALL validate `base_url` with `validateOdooBaseUrl` and the service `environment`. Trimmed `database_name` and `login` SHALL be non-empty. `api_key_expires_at` SHALL be empty or a real `YYYY-MM-DD` date. The first save SHALL require a non-empty `api_key` and SHALL persist `is_active` false with null test fields. An update with an empty or omitted `api_key` SHALL keep the existing ciphertext. A non-empty `api_key` SHALL be encrypted and SHALL count as a key change. Changing the normalized URL, database name, login, or key SHALL set `is_active` false and clear `last_test_at`, `last_test_ok`, and `last_test_message`. Changing only `api_key_expires_at` SHALL NOT clear them. When `encryption_ready` is false, the method SHALL NOT write and SHALL return `{ ok: false, status: 503, code: 'ODOO_ENCRYPTION_NOT_CONFIGURED', message: 'Falta la clave de cifrado en el servidor' }`. Input failures SHALL return status 400 and code `VALIDATION_ERROR` with «Ingresa la clave de API», «Ingresa el nombre de la base», «Ingresa el usuario», «La fecha de vencimiento no es válida», or the URL message. Success SHALL return `{ ok: true, data }` as the public view and SHALL store `updated_by` as the actor profile id. The repository save SHALL upsert the single `singleton` row.

#### Scenario: First save without a key is rejected

- **WHEN** there is no row and `api_key` is missing or blank
- **THEN** the result is status 400, code `VALIDATION_ERROR`, message «Ingresa la clave de API»
- **AND** nothing is stored

#### Scenario: Update without a key keeps the ciphertext

- **WHEN** a row exists and the update omits `api_key` but keeps the same URL, database, and login
- **THEN** the stored ciphertext is unchanged
- **AND** the public view is returned

#### Scenario: Changing the URL deactivates and clears the test

- **WHEN** the stored connection is active with `last_test_ok` true and the saved URL changes
- **THEN** the stored row has `is_active` false and null `last_test_at`, `last_test_ok`, and `last_test_message`

#### Scenario: Save without a master key does not write

- **WHEN** `secretBox.isConfigured()` is false
- **THEN** the result is status 503, code `ODOO_ENCRYPTION_NOT_CONFIGURED`, message «Falta la clave de cifrado en el servidor»
- **AND** the repository is not written

### Requirement: Testing the saved connection

`testConnection(actorUserProfileId)` SHALL return status 409, code `ODOO_NOT_CONFIGURED`, message «Configura la conexión antes de probarla» when no row exists. Otherwise it SHALL build one client with `buildClient` and call `res.users` / `search_read` with `domain: [["login", "=", <stored login>]]`, `fields: ["name", "company_ids"]`, and `limit: 1`. If the result is not a non-empty list whose first record has a non-empty `name`, the test message SHALL be «El usuario no existe en Odoo». If `company_ids` is non-empty, it SHALL call `res.company` / `read` with `{ ids, fields: ["name"] }`. On success the message SHALL be «Conexión correcta: usuario <name>; compañías: <nombres>», with returned names joined by `, `, or `ninguna` when there are none. Odoo failures SHALL use the `OdooError` message. The method SHALL persist `last_test_at` from `now`, `last_test_ok`, and `last_test_message`, then return the public view plus `test: { ok, message }` with HTTP success semantics (`ok: true` on the service result). `last_test_message` SHALL NOT contain the API key or the ciphertext.

#### Scenario: Successful test names the user and companies

- **WHEN** `search_read` returns one user and `read` returns company names
- **THEN** `test.ok` is true
- **AND** `test.message` is «Conexión correcta: usuario <name>; compañías: <nombres>»
- **AND** `last_test_ok` is stored true

#### Scenario: Unknown user and auth failure are recorded

- **WHEN** `search_read` returns no user, or the client throws `ODOO_AUTH`
- **THEN** `test.ok` is false
- **AND** the message is «El usuario no existe en Odoo» or «La clave de API o el usuario no son válidos»
- **AND** that message is stored in `last_test_message` without the API key

#### Scenario: Nothing saved cannot be tested

- **WHEN** `testConnection` is called with no row
- **THEN** the result is status 409 and code `ODOO_NOT_CONFIGURED`

### Requirement: Activation requires a successful test

`setActive(true, actorUserProfileId)` SHALL return status 409, code `ODOO_TEST_REQUIRED`, message «Prueba la conexión antes de activarla» unless `last_test_ok === true`. `setActive(false, actorUserProfileId)` SHALL succeed whenever a row exists. With no row, `setActive` SHALL return status 409 and code `ODOO_NOT_CONFIGURED`. A non-boolean `active` value SHALL return status 400 and code `VALIDATION_ERROR` with message «Indica si la conexión queda activa». `getActiveClient()` SHALL return a client built from the stored row only when the row exists and `is_active` is true. Otherwise it SHALL throw `OdooError` with `code: 'ODOO_NOT_ACTIVE'`, `status: null`, and message «La integración con Odoo está desactivada».

#### Scenario: Activate before a successful test

- **WHEN** `setActive(true)` is called and `last_test_ok` is not true
- **THEN** the result is status 409, code `ODOO_TEST_REQUIRED`, message «Prueba la conexión antes de activarla»

#### Scenario: Activate after a successful test and then deactivate

- **WHEN** `last_test_ok` is true and `setActive(true)` is called
- **THEN** the connection is active
- **WHEN** `setActive(false)` is called afterwards
- **THEN** the connection is inactive

#### Scenario: Inactive connection has no client

- **WHEN** `getActiveClient()` is called and the connection is missing or inactive
- **THEN** it throws `OdooError` with code `ODOO_NOT_ACTIVE` and message «La integración con Odoo está desactivada»

### Requirement: Admin connection API

`createApp` SHALL accept `odooConnectionService` and, when omitted, build the real service with the knex repository, `createSecretBox()`, `createOdooClient`, and the existing `config.ENVIRONMENT` value. The controller SHALL resolve the actor profile the same way as `clientsController`. Routes SHALL be `GET /api/admin/odoo/connection` authorized with `read` on `OdooIntegration`; `PUT /api/admin/odoo/connection` authorized with `update` and body fields `base_url`, `database_name`, `login`, optional `api_key`, and `api_key_expires_at`; `POST /api/admin/odoo/connection/test` authorized with `update`; `PUT /api/admin/odoo/connection/active` authorized with `update` and body `{ active: true|false }`. No response body SHALL include the property `api_key` or `api_key_encrypted`, or the plaintext key. `read` alone SHALL allow only GET. `update` alone SHALL allow the three write routes and SHALL NOT allow GET. Missing permission SHALL yield HTTP 403 on all four routes.

#### Scenario: Permission gates the four routes

- **WHEN** a caller with no `OdooIntegration` permission requests each of the four routes
- **THEN** each response is HTTP 403
- **WHEN** the caller has only `read`
- **THEN** GET succeeds and the other three respond 403
- **WHEN** the caller has only `update`
- **THEN** PUT, POST test, and PUT active succeed and GET responds 403

#### Scenario: Responses omit the API key

- **WHEN** any of the four routes responds, including a PUT body that sent `api_key`
- **THEN** the JSON body has no `api_key` or `api_key_encrypted` property and does not contain the plaintext key
