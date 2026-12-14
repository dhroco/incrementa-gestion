## 1. Migración

No ejecutar la migración ni conectar a PostgreSQL, Odoo o Azure. No editar migraciones existentes, `backend/knexfile.js`, `backend/db/knex.js` ni `backend/config.js`.

- [x] 1.1 Crear `backend/migrations/202612140001_odoo_connection.js` con la tabla `odoo_connection` (una fila): `id` uuid PK `gen_random_uuid()`, `singleton boolean not null default true` con UNIQUE y CHECK que lo obliga a true, `base_url`, `database_name`, `login` y `api_key_encrypted` text not null, `api_key_expires_at` date null, `is_active boolean not null default false`, `last_test_at` timestamptz null, `last_test_ok` boolean null, `last_test_message` text null, `created_at` y `updated_at` timestamptz not null default now(), `updated_by` uuid null → `user_profile(id)` ON DELETE SET NULL. `down` solo borra esa tabla.

## 2. Cifrado de la clave

Sin dependencias nuevas. Los errores no incluyen el texto plano, el token ni las claves.

- [x] 2.1 Crear `backend/lib/secretBox.js`: `createSecretBox({ env = process.env } = {})` → `{ isConfigured, encrypt, decrypt }`. AES-256-GCM. Claves `ODOO_CLAVE_CIFRADO` y, opcional, `ODOO_CLAVE_CIFRADO_ANTERIOR` (base64 de exactamente 32 bytes). Token `v1.<idClave>.<iv>.<tag>.<cifrado>` en base64url; `idClave` = primeros 8 hex del SHA-256 de los 32 bytes; IV de 12 bytes por cifrado. `decrypt` elige la clave por `idClave`. Códigos `SECRET_KEY_MISSING`, `SECRET_KEY_INVALID` y `SECRET_DECRYPT_FAILED`. No leer `config.js`.
- [x] 2.2 Crear `backend/test/secretBox.test.js`: ida y vuelta; dos cifrados del mismo texto dan tokens distintos; un carácter alterado del cifrado, del tag y del IV → `SECRET_DECRYPT_FAILED`; clave equivocada → `SECRET_DECRYPT_FAILED`; token de la clave anterior con `ODOO_CLAVE_CIFRADO_ANTERIOR`; clave de 31 o 33 bytes → `SECRET_KEY_INVALID`; sin clave → `isConfigured()` falso y `SECRET_KEY_MISSING`; ningún mensaje contiene el texto plano.

## 3. Cliente JSON-2

`fetchImpl` y `timeoutMs` entran por parámetro. Ningún mensaje lleva la clave ni el campo `debug`.

- [x] 3.1 Crear `backend/lib/odooClient.js` con `validateOdooBaseUrl(url, { environment })`, `class OdooError` y `createOdooClient({ baseUrl, database, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 20000 })`. `call` hace `POST {baseUrl}/json/2/{model}/{method}` con `Authorization: bearer <apiKey>`, `X-Odoo-Database` y `Content-Type: application/json`. Mapear `ODOO_UNREACHABLE`, `ODOO_TIMEOUT` (AbortController), `ODOO_AUTH` (401/403), `ODOO_NOT_FOUND` (404), `ODOO_BAD_RESPONSE` y `ODOO_API_ERROR` (`odooName`, `odooMessage` recortado a 500, sin `debug`). URL: https, o http solo si `environment` no es `prod`; sin credenciales, consulta, fragmento ni ruta; `value` = origin; rechazar `169.254.*` y `metadata.google.internal`.
- [x] 3.2 Crear `backend/test/odooClient.test.js` con `fetchImpl` falso: URL, tres headers y cuerpo exactos; respuesta correcta; 401 → `ODOO_AUTH`; 404 → `ODOO_NOT_FOUND`; 500 con `{ name, message, debug }` → `ODOO_API_ERROR` sin `debug` en ningún campo ni en el mensaje; no JSON → `ODOO_BAD_RESPONSE`; `fetch` que lanza → `ODOO_UNREACHABLE`; `fetch` que respeta la señal con `timeoutMs` chico → `ODOO_TIMEOUT`; la clave no aparece en ningún mensaje. `validateOdooBaseUrl`: `http://ca-odoo-preprod` según el entorno, `https://usuario:clave@host`, barra final, ruta, consulta y `169.254.169.254`.

## 4. Servicio de conexión

El repositorio no se prueba contra la base. El servicio se prueba con un repo en memoria y un `secretBox` real.

- [x] 4.1 Crear `backend/services/odooConnectionRepository.js`: `load()`, `save(row)` como upsert sobre `singleton` (no inserta otra fila), `saveTestResult(...)` y `setActive(...)`. Los tiempos los pasa el servicio (`now` inyectado); el repositorio no llama a `new Date()`.
- [x] 4.2 Crear `backend/services/odooConnectionService.js`: `createOdooConnectionService({ repo, secretBox, createClient = createOdooClient, environment, now = () => new Date() })`. `toPublicView` sin la clave. `buildClient` único para `testConnection` y `getActiveClient`. Guardar valida URL, base, usuario y fecha `YYYY-MM-DD`; la clave es obligatoria la primera vez y vacía en una actualización conserva el cifrado; sin `encryption_ready` → 503 `ODOO_ENCRYPTION_NOT_CONFIGURED`. Cambiar URL, base, usuario o clave desactiva y limpia la prueba. `key_expires_soon` a 30 días calendario o menos en `America/Santiago`. Probar con `res.users` / `search_read` y `res.company` / `read`; persistir `last_test_*`. Activar solo si `last_test_ok === true` (409 `ODOO_TEST_REQUIRED`). `getActiveClient` lanza `ODOO_NOT_ACTIVE` si no está activa.
- [x] 4.3 Crear `backend/test/odooConnectionService.test.js`: alta; falta la clave; actualizar sin clave conserva el token; la vista pública no contiene la clave ni el token (recorrer todos los valores); `key_expires_soon` a 29, 31 y −1 días con `now` inyectado; cambiar la URL desactiva y limpia la prueba; `testConnection` correcta (usuario y compañías, cliente falso), usuario inexistente y `ODOO_AUTH`; probar sin fila → 409 `ODOO_NOT_CONFIGURED`; activar sin prueba → `ODOO_TEST_REQUIRED`; activar tras una prueba correcta y luego desactivar; `getActiveClient` desactivada → `ODOO_NOT_ACTIVE`; sin `encryption_ready` no guarda.

## 5. API y permiso

No asignar el permiso a ningún rol y no agregar ítem de menú. No modificar pruebas existentes. Si alguna falla porque enumera el catálogo cerrado, parar y consultar a la mesa.

- [x] 5.1 Agregar `OdooIntegration` / «Integración con Odoo» con acciones `read` y `update` al final de `backend/config/permissionsCatalog.js` y de `frontend/src/config/permissionsCatalog.js`, sin reordenar los subjects actuales. Buscar otras listas de subjects (por ejemplo `rolesService`) y agregar el mismo par solo donde el catálogo esté duplicado.
- [x] 5.2 Crear `backend/controllers/odooConnectionController.js` y cablearlo en `createApp({ odooConnectionService })` como los otros controladores. El perfil del actor se resuelve igual que en `clientsController`. Rutas: `GET /api/admin/odoo/connection` con `read`; `PUT /api/admin/odoo/connection`, `POST /api/admin/odoo/connection/test` y `PUT /api/admin/odoo/connection/active` con `update`. Ninguna respuesta incluye `api_key` ni `api_key_encrypted`. Si no inyectan el servicio, construirlo con el repositorio real, `createSecretBox()`, `createOdooClient` y `config.ENVIRONMENT` ya exportado.
- [x] 5.3 Crear `backend/test/odooConnectionApi.test.js` con `createApp` y un servicio falso: sin permiso → 403 en las cuatro rutas; con `read` solo el GET; con `update` las otras tres y el GET en 403. El cuerpo de ninguna respuesta contiene la propiedad `api_key` ni el secreto (no buscar el substring `api_key`: la vista trae `has_api_key`).
- [x] 5.4 Crear `backend/test/permissionsCatalogOdoo.test.js`: `OdooIntegration` acepta `read` y `update` y rechaza `create`.
- [x] 5.5 Crear `frontend/src/config/permissionsCatalogOdoo.test.js` (archivo nuevo, vitest): escenario «Frontend catalog mirrors the subject»: `SUBJECTS` incluye `{ id: 'OdooIntegration', label: 'Integración con Odoo' }` y `ACTIONS_BY_SUBJECT.OdooIntegration` es `['read', 'update']`.

## 6. Verificación

- [x] 6.1 Correr `cd backend && env -u DATABASE_URL npm test` y `cd frontend && npm test`. Las dos en verde. No ejecutar la migración ni abrir conexiones a la base, a Odoo o a Azure. No modificar archivos de prueba existentes.

## 7. Concurrencia y fecha local

Hallazgos de la revisión de diseño. Sin transacción: la condición va en el `UPDATE`.

- [x] 7.1 `saveTestResult` actualiza solo si `base_url`, `database_name`, `login` y `api_key_encrypted` siguen siendo los probados. Si no afecta filas, no persiste y la prueba responde `test: { ok: false, message: 'La conexión cambió durante la prueba' }`.
- [x] 7.2 `setActive(true)` actualiza solo con `last_test_ok = true`; 0 filas → 409 `ODOO_TEST_REQUIRED`. Un guardado que no cambia credenciales no incluye `is_active` ni `last_test_*` en el merge.
- [x] 7.3 `asYmd` formatea un `Date` con el día del calendario local. Pruebas nuevas en `backend/test/odooConnectionConcurrency.test.js`.

## 8. Cierre: clave, base, redirección y cifrado

Hallazgo de «confirmar cierre» (2026-12-14). `asYmd` sigue en día local. Pruebas solo en los archivos nuevos del cambio.

- [x] 8.1 En `saveConnection`, tras el trim de `api_key`, validar `^[\x21-\x7E]+$`. Si no cumple: 400 `VALIDATION_ERROR` «La clave de API no es válida». Vacía la primera vez sigue en «Ingresa la clave de API». Una clave con `\n` final se guarda recortada.
- [x] 8.2 Tras el trim de `database_name`, validar `^[A-Za-z0-9][A-Za-z0-9_.-]*$`. Si no cumple: 400 `VALIDATION_ERROR` «El nombre de la base no es válido».
- [x] 8.3 `createOdooClient` pasa `redirect: 'error'` a `fetch`. Un redirect que lanza queda en `ODOO_UNREACHABLE`.
- [x] 8.4 Si `encrypt` lanza `SECRET_KEY_*` (por ejemplo `ODOO_CLAVE_CIFRADO_ANTERIOR` mal formada), `saveConnection` responde 503 `ODOO_ENCRYPTION_NOT_CONFIGURED` y no escribe.
