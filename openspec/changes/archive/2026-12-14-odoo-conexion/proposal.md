## Why

Después de firmar un contrato, hoy alguien crea a mano la orden de compra en Odoo. Gestión va a hacerlo desde la web y desde el MCP, y el primer paso es una conexión global configurable: sin ella los recortes de órdenes de compra no tienen a quién llamar. La clave de API tiene que poder cambiarse sin redeploy y sin darle al backend permiso de escritura sobre Key Vault.

## What Changes

- Conexión global a Odoo (una sola fila), configurable por API: URL, base, usuario técnico, clave de API y fecha de vencimiento. La pantalla queda para el recorte `odoo-conexion-pantalla`.
- La clave de API se guarda cifrada (AES-256-GCM) y ninguna respuesta la devuelve, ni en claro ni cifrada.
- «Probar conexión» llama a Odoo con lo guardado. Activar solo se permite si la última prueba salió bien. Cambiar URL, base, usuario o clave desactiva la conexión y obliga a probar de nuevo.
- Cliente JSON-2 de Odoo y `getActiveClient()` listos para los recortes siguientes. Con la conexión desactivada, el código puede desplegarse sin efecto.
- Subject `OdooIntegration` (`read`, `update`) en el catálogo de permisos. No se asigna a ningún rol: lo hace un administrador desde la pantalla de roles.
- Migración nueva de la tabla `odoo_connection`. Este cambio no la ejecuta.

**Fuera de este recorte:** pantalla, parámetros de OC, creación de órdenes, herramientas MCP, infra de la clave maestra (`ODOO_CLAVE_CIFRADO` llega por el arquitecto) y cualquier archivo de `infra/**`.

## Capabilities

### New Capabilities

- `odoo-connection`: Conexión global a Odoo configurable por API, cifrado de la clave, prueba y activación, y cliente JSON-2 reutilizable por los recortes de órdenes de compra.

### Modified Capabilities

- `casl-authorization`: El catálogo de permisos incluye el subject `OdooIntegration` (etiqueta «Integración con Odoo») con acciones `read` y `update`, en backend y en el catálogo espejo del frontend. No se siembran filas en `role_permissions`.

## Impact

- **Backend:** migración `202612140001_odoo_connection.js` (reversible, tabla nueva, compatible con el código anterior); `lib/secretBox.js`, `lib/odooClient.js`, `services/odooConnectionService.js`, `services/odooConnectionRepository.js`, `controllers/odooConnectionController.js`; rutas en `app.js`; subject nuevo en `config/permissionsCatalog.js` y donde más se enumeren los subjects (p. ej. `rolesService` y el frontend).
- **API:** `GET` y `PUT /api/admin/odoo/connection`, `POST /api/admin/odoo/connection/test`, `PUT /api/admin/odoo/connection/active`. Autorización `read` / `update` sobre `OdooIntegration`.
- **Config:** se lee `process.env.ODOO_CLAVE_CIFRADO` (y, opcional, `ODOO_CLAVE_CIFRADO_ANTERIOR`) directo. No se modifica `backend/config.js` ni `frontend/config.js`.
- **Frontend:** sin pantalla. Solo se toca si enumera los subjects del catálogo, para mantenerlo idéntico al backend.
- **Dependencias:** ninguna nueva. Sin llamadas reales a Odoo, a la base ni a Azure en las pruebas.
- **Pruebas:** solo archivos nuevos. Ninguna prueba existente se modifica; si alguna falla porque enumera el catálogo cerrado, se consulta a la mesa y no se ajusta.
- **Validación:** solo en backend (la pantalla del recorte siguiente no existe todavía). URL, base, usuario y fecha de vencimiento se validan al guardar; mensajes de error en español (`es-CL`); la fecha de vencimiento es `YYYY-MM-DD`.

## Consideraciones de seguridad

- La clave de API no se devuelve, no se registra y no aparece en mensajes de error. El campo `debug` de Odoo (traceback) no se reenvía ni se guarda.
- Cifrado AES-256-GCM. La clave maestra es `ODOO_CLAVE_CIFRADO` (base64 de exactamente 32 bytes). La aplicación no la escribe en Key Vault. `ODOO_CLAVE_CIFRADO_ANTERIOR` permite descifrar tokens emitidos con la clave previa.
- En producción la URL debe ser `https`. Fuera de producción se admite `http` (pre-prod usa `http://ca-odoo-preprod`). Se rechazan URLs con usuario o contraseña, con consulta o fragmento, y destinos de metadatos (`169.254.*`, `metadata.google.internal`).
- Activar exige una prueba correcta previa. Sin clave de cifrado configurada no se puede guardar.
- El permiso nuevo no se otorga a ningún rol en este cambio.
