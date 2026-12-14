# Recorte · odoo-conexion

> Encargo de Ignacio (arquitecto), 14-dic-2026. **Este texto es el prompt del propose: se usa tal
> cual.** Si algo de aquí no se puede cumplir, se consulta a la mesa; no se reinterpreta. Diseño:
> `docs/disenos/ordenes-compra-odoo.md` (léelo completo: tiene el modelo de datos y lo verificado contra
> Odoo). Prerrequisito: el PR de infra del Odoo de prueba ya está fusionado en `preprod`.

## 1. Objetivo

Gestión va a crear órdenes de compra en Odoo desde los contratos firmados. Este recorte es el cimiento:
la conexión a Odoo, configurable desde la web, con la clave de API cifrada.

Al terminar:
- **Un administrador configura la conexión desde la web** (Administración Global → «Integración Odoo»):
  URL, nombre de la base, usuario técnico, clave de API y fecha de vencimiento de la clave. La clave se
  guarda **cifrada en PostgreSQL** y **nunca** se devuelve ni se muestra.
- **«Probar conexión»** llama a Odoo con lo guardado y dice si funciona. **Activar** solo se permite si
  la última prueba salió bien.
- Existe la **clave maestra de cifrado** `ODOO-CLAVE-CIFRADO`: script para cargarla en Key Vault y
  variable `ODOO_CLAVE_CIFRADO` para el backend y el MCP, en pre-prod y prod.
- Quedan listos, para los recortes siguientes, el **cliente JSON-2 de Odoo** y
  `odooConnectionService.getActiveClient()`.

## 2. Arquitectura

### Migraciones (nuevas; no corras ninguna)

- `backend/migrations/202612140001_odoo_connection.js`: tabla **`odoo_connection`** (una sola fila):
  `id` uuid PK (mismo patrón de las otras tablas), `singleton boolean not null default true` con
  `UNIQUE` y `CHECK (singleton)`, `base_url text not null`, `database_name text not null`,
  `login text not null`, `api_key_encrypted text not null`, `api_key_expires_at date null`,
  `is_active boolean not null default false`, `last_test_at timestamptz null`,
  `last_test_ok boolean null`, `last_test_message text null`, `created_at` y `updated_at`
  (`timestamptz not null default now()`), `updated_by uuid null` → `user_profile(id)` `ON DELETE SET NULL`.
  Reversible (`down` borra la tabla). Es una tabla nueva: compatible con el código anterior.
- `backend/migrations/202612140002_odoo_navigation_nodes.js`: nodos de navegación, **idéntica en forma**
  a `202605290004_insert_proveedores_navigation_nodes.js` (upsert por `code`, hijo de
  `NAV_MENU_ADMIN_GLOBAL`, retorna sin hacer nada si no existe el padre): `NAV_ITEM_ADMIN_GLOBAL_ODOO`
  («Integración Odoo», ruta `/app/admin-global/odoo`, título «Integración Odoo»),
  `NAV_ACTION_ADMIN_GLOBAL_ODOO_READ` («Ver integración Odoo») y `NAV_ACTION_ADMIN_GLOBAL_ODOO_UPDATE`
  («Editar integración Odoo»). `sort_order`: el siguiente libre dentro del grupo (mira los de
  `202604250004_admin_global_submenu_order.js` y la migración de proveedores). `down` borra los tres.

### Backend

- **`backend/lib/secretBox.js`** (módulo puro): `createSecretBox({ env = process.env } = {})` →
  `{ isConfigured(), encrypt(texto), decrypt(token) }`.
  - AES-256-GCM con `node:crypto`. Las claves vienen de `env.ODOO_CLAVE_CIFRADO` (actual) y, opcional,
    `env.ODOO_CLAVE_CIFRADO_ANTERIOR`: base64 de **exactamente 32 bytes**; otra longitud =
    `Error` con `code: 'SECRET_KEY_INVALID'`.
  - Formato del token: `v1.<idClave>.<iv>.<tag>.<cifrado>`, todo en base64url; `idClave` = primeros 8
    caracteres hex del SHA-256 de la clave; IV aleatorio de 12 bytes en cada cifrado.
  - `decrypt` elige la clave por `idClave` (actual o anterior). Sin clave configurada:
    `code: 'SECRET_KEY_MISSING'`. Token alterado, clave equivocada o formato inválido:
    `code: 'SECRET_DECRYPT_FAILED'` con un mensaje genérico. **Ningún mensaje de error incluye el texto
    plano, el token ni las claves.**
  - Se lee `process.env` directo (no se toca `config.js`, que es de solo lectura para las corridas); el
    parámetro `env` existe para las pruebas.
- **`backend/lib/odooClient.js`**:
  - `validateOdooBaseUrl(url, { environment })` (pura) → `{ ok: true, value }` o `{ ok: false, message }`.
    Reglas: texto no vacío; URL válida de protocolo `https:`, o `http:` **solo si `environment` no es
    `prod`**; sin usuario ni contraseña en la URL; sin consulta (`?`) ni fragmento (`#`); el nombre de
    host no puede ser `169.254.*` ni `metadata.google.internal`; `value` es la URL sin barra final y sin
    ruta (`origin`). Mensajes en español.
  - `class OdooError extends Error` con `code`, `status` (HTTP o `null`), `odooName` (p. ej.
    `odoo.exceptions.AccessError`) y `odooMessage` (el `message` de Odoo recortado a 500 caracteres).
  - `createOdooClient({ baseUrl, database, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 20000 })` →
    `{ call(model, method, body = {}) }`. `call` hace `POST {baseUrl}/json/2/{model}/{method}` con
    `Authorization: bearer <apiKey>`, `X-Odoo-Database: <database>`, `Content-Type: application/json` y el
    cuerpo en JSON; devuelve el JSON de la respuesta. Usa `AbortController` para el tiempo máximo.
  - Errores → `OdooError` con estos `code` y mensaje en español: `ODOO_UNREACHABLE` (la petición falla),
    `ODOO_TIMEOUT`, `ODOO_AUTH` (HTTP 401 o 403: «La clave de API o el usuario no son válidos»),
    `ODOO_NOT_FOUND` (404: «La URL o la base de datos no son correctas»), `ODOO_BAD_RESPONSE` (la respuesta
    no es JSON), `ODOO_API_ERROR` (cualquier otro HTTP de error, con `odooName` y `odooMessage` tomados del
    cuerpo `{ name, message, … }`). **Nunca se copia el campo `debug` del cuerpo** (trae el traceback), ni
    se incluye la clave de API en ningún mensaje.
- **`backend/services/odooConnectionService.js`**: `createOdooConnectionService({ repo, secretBox,
  createClient = createOdooClient, environment, now = () => new Date() })`. El acceso a datos va en `repo`
  (inyectable; la implementación real es un módulo delgado `backend/services/odooConnectionRepository.js`
  con knex sobre `odoo_connection`: `load()`, `save(row)`, `saveTestResult(...)`, `setActive(...)`).
  - `getConnection()` → vista **pública**, sin la clave: `{ configured, base_url, database_name, login,
    has_api_key, api_key_expires_at, key_expires_soon, is_active, last_test_at, last_test_ok,
    last_test_message, encryption_ready }`. `key_expires_soon` = faltan 30 días o menos (o ya venció);
    `encryption_ready` = `secretBox.isConfigured()`.
  - `saveConnection(input, actorUserProfileId)`: valida `base_url` con `validateOdooBaseUrl`,
    `database_name` y `login` no vacíos (recortados), `api_key_expires_at` vacío o fecha `YYYY-MM-DD`
    válida. La clave es **obligatoria la primera vez**; en una actualización, vacía = conservar la que
    hay. Si no hay `encryption_ready`: error `ODOO_ENCRYPTION_NOT_CONFIGURED` («Falta la clave de cifrado
    en el servidor»). **Cambiar URL, base, usuario o clave desactiva la conexión y borra el resultado de
    la última prueba** (hay que volver a probar). Devuelve la vista pública.
  - `testConnection(actorUserProfileId)`: arma un cliente con lo guardado y llama
    `res.users` / `search_read` con `domain: [["login", "=", <login>]]`, `fields: ["name", "company_ids"]`,
    `limit: 1`. Sin resultado = falla («El usuario no existe en Odoo»). Con resultado, resuelve los
    nombres de las compañías con `res.company` / `read` (`ids`, `fields: ["name"]`) y el mensaje dice
    «Conexión correcta: usuario <name>; compañías: <nombres>». Guarda `last_test_*` (con el mensaje del
    error si falló) y devuelve la vista pública más `test: { ok, message }`. Sin conexión guardada:
    `ODOO_NOT_CONFIGURED`.
  - `setActive(active, actorUserProfileId)`: activar exige `last_test_ok === true`; si no,
    `ODOO_TEST_REQUIRED` («Prueba la conexión antes de activarla»). Desactivar siempre se puede.
  - `getActiveClient()`: devuelve un cliente listo (descifra la clave) si la conexión existe y está
    activa; si no, lanza `OdooError`-compatible con `code: 'ODOO_NOT_ACTIVE'` («La integración con Odoo
    está desactivada»).
  - Los errores del servicio salen como `{ ok: false, status, code, message }` (mismo estilo que los
    otros services); validaciones = 400.
- **Controlador y rutas** (`backend/controllers/odooConnectionController.js`, cableado en `backend/app.js`
  igual que los otros, con `odooConnectionService` inyectable en `createApp`):
  - `GET /api/admin/odoo/connection` → `authorize('read', 'OdooIntegration')`.
  - `PUT /api/admin/odoo/connection` → `authorize('update', 'OdooIntegration')`. Cuerpo: `base_url`,
    `database_name`, `login`, `api_key` (opcional si ya hay una), `api_key_expires_at`.
  - `POST /api/admin/odoo/connection/test` → `update`.
  - `PUT /api/admin/odoo/connection/active` → `update`. Cuerpo: `{ "active": true|false }`.
  - Ninguna respuesta incluye la clave, cifrada o no. El perfil del actor se resuelve igual que en
    `clientsController`.
- **Permiso:** en `backend/config/permissionsCatalog.js`, subject `{ id: 'OdooIntegration', label:
  'Integración con Odoo' }` con acciones `['read', 'update']`. Busca dónde más se enumeran los subjects
  (por ejemplo en `rolesService` y en el frontend) y agrégalo allí también. No asignes el permiso a
  ningún rol: eso lo hace un administrador desde la pantalla de roles.

### Frontend

- Página **`frontend/src/pages/OdooConnectionPage.jsx`** en `/app/admin-global/odoo`, con el ítem de menú
  «Integración Odoo» en `MENU_CONFIG` (grupo `admin_global`, `navCode` `NAV_ITEM_ADMIN_GLOBAL_ODOO`,
  `check: { action: 'read', subject: 'OdooIntegration' }`) su ruta y el ícono en `sidebarIconography.jsx`, como las demás páginas de
  administración. Sigue el sistema de diseño de `openspec/config.yaml` (sin MUI como componentes; íconos
  de `@mui/icons-material` Outlined). Textos en español.
- Contenido: formulario (URL, base, usuario técnico, clave de API, vencimiento de la clave), con el campo de
  clave tipo contraseña y, si ya hay una, el texto «Clave configurada; deja el campo vacío para no
  cambiarla» (nunca el valor). Botones **Guardar**, **Probar conexión** y **Activar / Desactivar**
  (Activar deshabilitado hasta una prueba correcta). Muestra el resultado de la última prueba (fecha y
  mensaje) y el estado (Activa / Desactivada). Un aviso destacado si `key_expires_soon`: «La clave de API
  vence el <fecha>. Genera una nueva en Odoo y actualízala aquí.». Si `encryption_ready` es falso: aviso
  «Falta configurar la clave de cifrado en el servidor» y el formulario deshabilitado.
- Los botones de edición solo para quien tenga `update` sobre `OdooIntegration`; quien solo tenga `read`
  ve todo en modo lectura.

### Infra (solo estos archivos)

Se permite tocar **únicamente**: `infra/azure/main.bicep`, `infra/azure/modulos/containerapps.bicep`,
`infra/azure/preprod.bicepparam`, `infra/azure/prod.bicepparam` y el archivo nuevo
`infra/azure/scripts/cargar-clave-cifrado-odoo.sh`.
- Parámetro `usarClaveOdoo bool = false` en `main.bicep` y `containerapps.bicep`, con la misma forma y
  descripción que `usarFirme`: «lee ODOO-CLAVE-CIFRADO de Key Vault (tiene que existir antes de aplicar;
  scripts/cargar-clave-cifrado-odoo.sh)».
- En `containerapps.bicep`: cuando `usarClaveOdoo`, `nombresSecretos` suma `ODOO-CLAVE-CIFRADO` y los
  entornos `envBackend` y `envMcp` suman `{ name: 'ODOO_CLAVE_CIFRADO', secretRef: 'odoo-clave-cifrado' }`.
  No crees variables nuevas para el job del barrido; si el job comparte `envBackend`, no importa.
- `preprod.bicepparam` y `prod.bicepparam`: declara `usarClaveOdoo = false` con un comentario («true
  después de cargar ODOO-CLAVE-CIFRADO con scripts/cargar-clave-cifrado-odoo.sh»). Lo cambia a `true` el
  arquitecto, después de cargar el secreto.
- **`cargar-clave-cifrado-odoo.sh <preprod|prod>`**, con el patrón de `cargar-secreto-firme.sh`
  (suscripción explícita por entorno, `set -euo pipefail`, directorio temporal con permisos 700): genera
  32 bytes aleatorios en base64 (`openssl rand -base64 32`) **sin mostrarlos nunca**, y los guarda en el
  Key Vault del entorno como `ODOO-CLAVE-CIFRADO`. **Si el secreto ya existe, se niega y termina con
  error** (sobrescribirlo dejaría ilegibles las claves ya cifradas); no tiene opción para forzar. Imprime
  solo «Clave guardada en <vault>».

## 3. Reglas

| Caso | Resultado |
|---|---|
| Primera vez sin `api_key` | 400, `VALIDATION_ERROR`, «Ingresa la clave de API» |
| Actualizar sin `api_key` | conserva la clave y el cifrado actual |
| Cambiar la URL con la conexión activa | queda desactivada y sin resultado de prueba |
| `http://ca-odoo-preprod` | válida si `environment` ≠ `prod` |
| `http://ca-odoo-preprod` con `environment: 'prod'` | rechazada: «En producción la URL debe ser https» |
| `https://usuario:clave@host` | rechazada |
| Activar sin prueba correcta | 409, `ODOO_TEST_REQUIRED` |
| Odoo responde 401 | `ODOO_AUTH`, sin la clave en el mensaje |

## 4. Recomendaciones

- `validateOdooBaseUrl` con la clase `URL` de Node; compara el host en minúsculas.
- El cliente toma `fetchImpl` y `timeoutMs` por parámetro para que las pruebas no esperen 20 s.
- En el servicio, un solo lugar construye el cliente (`buildClient(row)`), que usan `testConnection` y
  `getActiveClient`.
- La vista pública es una función aparte (`toPublicView(row)`): así no hay forma de que se filtre la clave.

## 5. Restricciones

- **No toques** `openspec/config.yaml`, `CLAUDE.md`, `.cursor/rules/**`, `docs/**`, `backend/config.js`,
  `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**`, ni nada de `infra/**`
  salvo los cinco archivos de la sección 2.
- **Las migraciones existentes no se editan**: solo se agregan las dos nuevas. **No las corras** ni
  ejecutes nada que se conecte a la base (la local es la de pre-producción), a Odoo ni a Azure (`az`).
- Sin dependencias nuevas.
- Los mensajes, la documentación y los commits, en español.

## 6. Pruebas existentes

Ninguna prueba existente cambia. **No modifiques ningún archivo de prueba existente, ni para agregarle
pruebas.** Si una prueba existente falla (por ejemplo una que enumere los subjects o las acciones del
catálogo de permisos), **no la ajustes: consulta a la mesa.**

## 7. Pruebas nuevas

**Todas en archivos nuevos**, y todas ejecutan el comportamiento (ninguna lee el código fuente ni se
conecta a la base, a Odoo o a Azure).

- **`backend/test/secretBox.test.js`**: ida y vuelta; dos cifrados del mismo texto dan tokens distintos;
  token alterado (un carácter del cifrado, del tag y del IV) → `SECRET_DECRYPT_FAILED`; clave equivocada →
  `SECRET_DECRYPT_FAILED`; descifrar un token hecho con la clave anterior cuando hay
  `ODOO_CLAVE_CIFRADO_ANTERIOR`; clave de 31 o 33 bytes → `SECRET_KEY_INVALID`; sin clave → `isConfigured()`
  falso y `SECRET_KEY_MISSING`; ningún mensaje de error contiene el texto plano.
- **`backend/test/odooClient.test.js`**, con un `fetchImpl` falso: la URL, los tres headers y el cuerpo
  exactos; respuesta correcta; 401 → `ODOO_AUTH`; 404 → `ODOO_NOT_FOUND`; 500 con cuerpo
  `{ name, message, debug }` → `ODOO_API_ERROR` con `odooName` y `odooMessage`, **sin `debug` en ningún
  campo ni en el mensaje**; respuesta no JSON → `ODOO_BAD_RESPONSE`; `fetch` que lanza →
  `ODOO_UNREACHABLE`; `fetch` que no responde (respeta la señal) con `timeoutMs` pequeño → `ODOO_TIMEOUT`;
  la clave de API no aparece en ningún mensaje de error. `validateOdooBaseUrl`: cada fila de la sección 3
  y las demás reglas (barra final, ruta, consulta, `169.254.169.254`).
- **`backend/test/odooConnectionService.test.js`**, con un `repo` en memoria y un `secretBox` real con
  clave de prueba: guardar por primera vez; falta la clave; actualizar sin clave conserva el token
  cifrado; la vista pública **no contiene** la clave ni el token (recorre todos los valores);
  `key_expires_soon` con fechas a 29, 31 y −1 días (usa `now` inyectado); cambiar la URL desactiva y
  limpia la prueba; `testConnection` correcta (mensaje con usuario y compañías, con un cliente falso),
  con usuario inexistente y con `ODOO_AUTH`; activar sin prueba → `ODOO_TEST_REQUIRED`; activar tras una
  prueba correcta; `getActiveClient` desactivada → `ODOO_NOT_ACTIVE`; sin `encryption_ready` no guarda.
- **`backend/test/odooConnectionApi.test.js`**: con `createApp` y un servicio falso, como las demás
  pruebas de API: sin permiso → 403 en las cuatro rutas; con `read` solo el `GET`; con `update` las
  demás; el cuerpo de ninguna respuesta contiene `api_key`.
- **`backend/test/permissionsCatalogOdoo.test.js`**: `OdooIntegration` acepta `read` y `update` y rechaza
  `create`.
- **`frontend/src/pages/OdooConnectionPage.test.jsx`** (vitest): muestra el estado y la última prueba; el
  campo de clave nunca trae un valor; «Activar» deshabilitado sin prueba correcta; aviso de vencimiento;
  aviso y formulario deshabilitado sin `encryption_ready`; con solo `read` los botones no aparecen.

## 8. Puntos de atención

- El esquema de `odoo_connection` es de **una fila**: `save` hace upsert sobre ella, no inserta otra.
- La IP del MCP y el backend llegan a `http://ca-odoo-preprod` por la red interna; aquí no se prueba.
- Pruebas del perfil: `cd backend && env -u DATABASE_URL npm test` y `cd frontend && npm test`, más
  `cd frontend && npm run lint`. Las tres en verde.
