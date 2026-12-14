## Context

Gestión no habla hoy con Odoo. El diseño `docs/disenos/ordenes-compra-odoo.md` (14-dic-2026) fija una conexión global, la clave de API cifrada en PostgreSQL y un adaptador JSON-2. Este recorte es solo el cimiento de backend: guardar la conexión, probarla, activarla y dejar el cliente listo. La pantalla es `odoo-conexion-pantalla`. La variable `ODOO_CLAVE_CIFRADO` la pone el arquitecto en la infra; esta corrida no toca `infra/**` ni `backend/config.js`.

La API ya cifra nada parecido. El patrón a seguir es el de los otros módulos: fábrica con dependencias inyectadas (`createApp`), servicio que devuelve `{ ok, data | status, code, message }`, controlador delgado y `authorize` de CASL. El perfil del actor se resuelve como en `clientsController` (`getUserProfileIdByUserId`).

Pre-prod va a llamar a `http://ca-odoo-preprod` (base `odoo_preprod`) por la red interna. En producción la URL tiene que ser `https`. Mientras `is_active` sea false, este código puede desplegarse sin efecto.

## Goals / Non-Goals

**Goals:**

- Un administrador con permiso configura por API la única conexión: URL, base, usuario técnico, clave de API y vencimiento. La clave se guarda cifrada y no vuelve en ninguna respuesta.
- Probar usa lo guardado contra JSON-2. Activar solo si la última prueba fue correcta. Cambiar URL, base, usuario o clave apaga la conexión y borra esa prueba.
- `secretBox`, `createOdooClient` y `getActiveClient()` quedan listos para los recortes de órdenes de compra.
- El catálogo de permisos (backend y frontend) ofrece `OdooIntegration` con `read` y `update`, sin asignarlo a ningún rol.

**Non-Goals:**

- Pantalla, menú, parámetros de OC, borrador, confirmación, envío y herramientas MCP.
- Infra, Key Vault, `config.js`, `knexfile.js`, `db/knex.js` y ejecutar la migración.
- Dependencias npm nuevas, llamadas reales a Odoo, a PostgreSQL o a Azure, y modificar pruebas que ya existen.
- Escribir la clave maestra, rotarla en el vault, o avisar por correo el vencimiento (el aviso de 30 días queda en los datos; el banner es del recorte de pantalla).

## Decisions

### D1 — Una fila, upsert por `singleton`

Tabla nueva `odoo_connection` en `backend/migrations/202612140001_odoo_connection.js`. `id` uuid PK con `gen_random_uuid()`, igual que el resto. `singleton boolean not null default true` con `UNIQUE` y `CHECK (singleton)`: solo puede existir el valor true, y solo una vez. `down` hace `dropTable`. No se editan migraciones viejas.

El repositorio (`odooConnectionRepository.js`) hace upsert sobre esa fila (`INSERT … ON CONFLICT (singleton) DO UPDATE`), no un segundo insert. `load()` devuelve la fila o `null`. No hay prueba contra la base: el servicio se prueba con un `repo` en memoria. El proceso no consulta la tabla al arrancar.

`updated_by` apunta a `user_profile(id)` con `ON DELETE SET NULL`. `created_at` y `updated_at` son `timestamptz not null default now()`. Quien marca los tiempos de negocio es el `now` inyectado en el servicio; el repositorio no llama a `new Date()`.

**Alternativa:** varias conexiones por empresa. Se descarta: David fijó una conexión global; la empresa de Odoo va en los parámetros, otro recorte.

### D2 — Cifrado en `secretBox`, clave maestra fuera de `config.js`

`createSecretBox({ env = process.env } = {})` en `backend/lib/secretBox.js`. AES-256-GCM (`node:crypto`), sin dependencias.

- Clave actual: `env.ODOO_CLAVE_CIFRADO`. Anterior, opcional: `env.ODOO_CLAVE_CIFRADO_ANTERIOR`. Cada una es base64 estándar de exactamente 32 bytes. Otra longitud → `Error` `code: 'SECRET_KEY_INVALID'`. Ausente o vacía la actual → `isConfigured()` false y `encrypt`/`decrypt` lanzan `SECRET_KEY_MISSING`.
- `isConfigured()` es true solo si la clave actual decodifica a 32 bytes.
- Token: `v1.<idClave>.<iv>.<tag>.<cifrado>`, partes en base64url sin padding. `idClave` = primeros 8 hex (minúsculas) del SHA-256 de los 32 bytes de la clave, no del texto base64. IV aleatorio de 12 bytes por cifrado. Tag GCM de 16 bytes. Sin AAD.
- `decrypt` elige la clave cuyo `idClave` coincida (actual o anterior). Id desconocido, token alterado o formato inválido → `SECRET_DECRYPT_FAILED` y un mensaje genérico. Ningún mensaje incluye el texto plano, el token ni las claves.

No se lee ni se escribe `backend/config.js`: el archivo es de solo lectura para la corrida, y el parámetro `env` existe para las pruebas.

**Alternativa:** guardar la clave de API en Key Vault desde la app. Se descartó en el diseño: el backend y el MCP necesitarían escribir en el vault que guarda todos los secretos, y cambiar la clave de Odoo exigiría un redeploy.

### D3 — URL: `origin`, https, y http solo fuera de prod

`validateOdooBaseUrl(url, { environment })` es pura y usa `URL`. Compara el host en minúsculas.

Acepta texto no vacío, protocolo `https:`, o `http:` solo si `environment !== 'prod'`. Rechaza usuario o contraseña en la URL, consulta, fragmento, y una ruta distinta de `/`. Una barra final se normaliza: `value` es el `origin` (sin barra final y sin ruta). Rechaza host `169.254.*` y `metadata.google.internal`.

Mensajes, en español: vacío → «Ingresa la URL de Odoo»; http en prod → «En producción la URL debe ser https»; credenciales → «La URL no debe incluir usuario ni contraseña»; consulta o fragmento → «La URL no debe incluir parámetros ni fragmento»; ruta → «La URL no debe incluir una ruta»; metadata → «La URL apunta a un destino no permitido»; el resto de las inválidas → «La URL de Odoo no es válida».

`http://ca-odoo-preprod` es válida con `environment` `local` o `dev`. El servicio recibe `environment` por construcción (el valor ya exportado por `config.js`); las pruebas no dependen del entorno real.

### D4 — Cliente JSON-2 sin `debug` y sin la clave en los errores

`createOdooClient({ baseUrl, database, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 20000 })` devuelve `{ call(model, method, body = {}) }`.

`call` hace `POST {baseUrl}/json/2/{model}/{method}` con:

- `Authorization: bearer <apiKey>` (la palabra `bearer` en minúsculas, como el encargo)
- `X-Odoo-Database: <database>`
- `Content-Type: application/json`
- cuerpo `JSON.stringify(body)`

`AbortController` corta a `timeoutMs`. La señal abortada → `ODOO_TIMEOUT` («Odoo no respondió a tiempo»). Cualquier otra falla de `fetch` → `ODOO_UNREACHABLE` («No se pudo conectar con Odoo»). Esos `status` quedan `null`.

`OdooError` lleva `code`, `status` (HTTP o `null`), `odooName` y `odooMessage` (`message` de Odoo, recortado a 500 caracteres, o `null`). Mapeo:

| HTTP / caso | code | Mensaje |
|---|---|---|
| 401 o 403 | `ODOO_AUTH` | «La clave de API o el usuario no son válidos» |
| 404 | `ODOO_NOT_FOUND` | «La URL o la base de datos no son correctas» |
| otro status ≥ 400 | `ODOO_API_ERROR` | «Odoo respondió con error ({name}): {message}», o «Odoo rechazó la operación» si faltan |
| cuerpo que no es JSON | `ODOO_BAD_RESPONSE` | «Odoo devolvió una respuesta que no es JSON» |

2xx devuelve el JSON tal cual. No se copia `debug`. Antes de armar `odooMessage` y `Error.message` se elimina toda aparición de `apiKey`. No hay reintentos.

### D5 — Una vista pública y un solo `buildClient`

`toPublicView(row)` es la única función que arma la respuesta. Campos: `configured`, `base_url`, `database_name`, `login`, `has_api_key`, `api_key_expires_at` (`YYYY-MM-DD` o `null`), `key_expires_soon`, `is_active`, `last_test_at` (ISO-8601 o `null`), `last_test_ok`, `last_test_message`, `encryption_ready`. Sin fila: `configured` y `has_api_key` e `is_active` en false, `encryption_ready` según el box, `key_expires_soon` false, el resto `null`.

`key_expires_soon` es true si hay fecha y faltan 30 días calendario o menos en `America/Santiago`, o si ya venció. 29 → true, 30 → true, 31 → false, −1 → true. Sin fecha → false. El día de `now` se toma con `en-CA` en esa zona.

`encryption_ready` es `secretBox.isConfigured()`, también cuando no hay fila.

`buildClient(row)` descifra y llama a `createOdooClient`. Lo usan `testConnection` y `getActiveClient`. El cliente inyectado (`createClient`) permite un falso en las pruebas del servicio.

Errores de servicio: `{ ok: false, status, code, message }`. Éxito: `{ ok: true, data }` con la vista. Validación de entrada → 400 `VALIDATION_ERROR`. Códigos de estado que el encargo no numera:

| code | HTTP | Cuándo |
|---|---|---|
| `ODOO_ENCRYPTION_NOT_CONFIGURED` | 503 | guardar sin clave maestra válida. Mensaje: «Falta la clave de cifrado en el servidor» |
| `ODOO_NOT_CONFIGURED` | 409 | probar o activar sin fila. Mensaje: «Configura la conexión antes de probarla» |
| `ODOO_TEST_REQUIRED` | 409 | activar con `last_test_ok !== true`. Mensaje: «Prueba la conexión antes de activarla» |

`getActiveClient` no usa esa forma: lanza `OdooError` `ODOO_NOT_ACTIVE` («La integración con Odoo está desactivada», `status: null`) si no hay fila o no está activa.

### D6 — Guardar, probar, activar

`saveConnection` recorta `database_name` y `login` y exige que no queden vacíos («Ingresa el nombre de la base», «Ingresa el usuario»). `api_key_expires_at` vacío se guarda `null`; si viene, tiene que ser un `YYYY-MM-DD` de calendario («La fecha de vencimiento no es válida»). La clave es obligatoria la primera vez («Ingresa la clave de API»). En una actualización, vacía o ausente conserva el ciphertext. Una clave nueva (texto no vacío) se cifra de nuevo.

Cambiar la URL normalizada, la base, el usuario o la clave pone `is_active` false y `last_test_at` / `last_test_ok` / `last_test_message` en `null`. Cambiar solo el vencimiento no toca el estado ni la prueba. El alta nace desactivada y sin prueba. Sin `encryption_ready` no se escribe nada.

`testConnection` arma el cliente con lo guardado y llama `res.users` / `search_read` con `domain: [["login", "=", login]]`, `fields: ["name", "company_ids"]`, `limit: 1`. Sin un primer registro con `name` no vacío → falla «El usuario no existe en Odoo». Si hay `company_ids`, llama `res.company` / `read` con `{ ids, fields: ["name"] }`. El mensaje de éxito es «Conexión correcta: usuario <name>; compañías: <nombres>»; los nombres que vuelvan, unidos por `, `; si no hay ninguno, `ninguna`.

Esa llamada, salga bien o mal, persiste `last_test_*` (el mensaje de error si falló, nunca `debug` ni la clave) y la ruta responde 200 con la vista más `test: { ok, message }`. `ODOO_NOT_CONFIGURED` es la excepción: no hay fila que actualizar y la ruta responde 409.

`setActive(true)` exige `last_test_ok === true`. `setActive(false)` se permite con fila, haya prueba o no. El cuerpo HTTP exige un booleano; si no, 400 «Indica si la conexión queda activa».

### D7 — Rutas, permiso y catálogos espejo

En `createApp({ odooConnectionService })`. Si no viene, se construye el servicio real con el repositorio knex, `createSecretBox()`, `createOdooClient` y `config.ENVIRONMENT` (leído, no editado).

| Ruta | Autorización |
|---|---|
| `GET /api/admin/odoo/connection` | `authorize('read', 'OdooIntegration')` |
| `PUT /api/admin/odoo/connection` | `authorize('update', 'OdooIntegration')` |
| `POST /api/admin/odoo/connection/test` | `update` |
| `PUT /api/admin/odoo/connection/active` | `update` |

`read` no autoriza las tres de escritura. `update` no autoriza el GET. Sin permiso, las cuatro responden 403. El controlador no registra el cuerpo. Ninguna respuesta lleva `api_key` ni `api_key_encrypted`; `has_api_key` sí. La prueba de API no puede buscar el substring `api_key`, porque ese nombre está dentro de `has_api_key`: afirma que no exista la propiedad `api_key` ni el secreto.

Catálogo, al final de las listas y sin reordenar lo que ya está, en `backend/config/permissionsCatalog.js` y en `frontend/src/config/permissionsCatalog.js`:

```js
{ id: 'OdooIntegration', label: 'Integración con Odoo' }
// ACTIONS_BY_SUBJECT.OdooIntegration = ['read', 'update']
```

La matriz de roles arma la fila sola desde `SUBJECTS`. No hay ítem de menú (no hay pantalla). No se inserta `role_permissions`. Si al buscar aparecen otras listas cerradas de subjects, se agrega ahí el mismo par. Si una prueba que ya existía enumera el catálogo y falla, no se toca: se consulta a la mesa.

### D8 — Pruebas nuevas, sin red

Archivos nuevos, todos con comportamiento ejecutado (no leen el fuente ni abren base, Odoo ni Azure):

- `backend/test/secretBox.test.js`
- `backend/test/odooClient.test.js` (`fetchImpl` falso; `timeoutMs` chico para el cuelgue)
- `backend/test/odooConnectionService.test.js` (repo en memoria, `secretBox` real, `now` inyectado)
- `backend/test/odooConnectionApi.test.js` (`createApp` y servicio falso, como el resto de pruebas de API)
- `backend/test/permissionsCatalogOdoo.test.js`

Suite: `cd backend && env -u DATABASE_URL npm test`. Como el frontend gana un subject, también `cd frontend && npm test`. Ningún archivo de prueba previo se modifica.

## Risks / Trade-offs

- [La clave maestra todavía no está en el Container App] → Guardar responde 503 con un mensaje fijo. El GET sigue funcionando (`encryption_ready: false`). Activar sigue exigiendo una prueba, así que el despliegue no llama a Odoo solo.
- [El upsert SQL no se ejecuta en la suite] → El repositorio queda delgado y el conflicto es sobre `singleton`. Las pruebas del servicio cubren la regla de una sola fila en memoria. No se agrega un test que abra la base de pre-prod.
- [Un mensaje de Odoo podría repetir la clave] → Se borra `apiKey` de `odooMessage` y del `Error.message` antes de guardarlo en `last_test_message`. `debug` no se lee.
- [`http` fuera de prod permite un destino interno] → Es el camino aprobado hacia `ca-odoo-preprod`. Se rechazan credenciales embebidas y los hosts de metadatos listados. No se amplía esa lista en este recorte.
- [Dos altas simultáneas] → `ON CONFLICT (singleton)` deja una fila. No hay reintento extra.
- [Una prueba existente enumera los subjects] → No se edita. Se para y se consulta a la mesa.
- [Rotar la clave maestra invalida los tokens] → `ODOO_CLAVE_CIFRADO_ANTERIOR` descifra los viejos. Cargar esa variable es infra, no este recorte.

## Migration Plan

1. Entra el archivo `backend/migrations/202612140001_odoo_connection.js`. Esta corrida no lo ejecuta ni corre `knex`.
2. La tabla es nueva: el código anterior arranca igual. El código nuevo la necesita antes de que alguien use los endpoints; el arranque no la consulta. La aplica el arquitecto, primero en pre-prod y después en prod, antes de promover el código que la usa. Es reversible (`down` borra la tabla). Nada más la referencia.
3. Después de este recorte, y aparte, el arquitecto publica `ODOO_CLAVE_CIFRADO` al backend y al MCP. Hasta entonces no se puede guardar la clave.
4. Revertir el código y, si la tabla ya se aplicó y sigue vacía de uso, `down`. No hay datos de OC que dependan de ella.

## Open Questions

Ninguna. Los HTTP que el encargo no numeró quedan en D5. Si una prueba previa falla porque el catálogo creció, no es una pregunta de diseño: se consulta a la mesa y no se ajusta esa prueba.
