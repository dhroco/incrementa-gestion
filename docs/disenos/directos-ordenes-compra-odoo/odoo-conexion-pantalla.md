# Recorte · odoo-conexion-pantalla

> **15-dic-2026 (corrección):** la tabla `navigation_node` ya no existe (la eliminó `202605290015`); el menú se arma solo con `MENU_CONFIG` y los permisos CASL. **Este recorte NO lleva migración de navegación**; ignora cualquier mención a ellas en este texto.

> Encargo de Ignacio (arquitecto), 14-dic-2026. **Este texto es el prompt del propose: se usa tal
> cual.** Si algo de aquí no se puede cumplir, se consulta a la mesa; no se reinterpreta. Diseño:
> `docs/disenos/ordenes-compra-odoo.md`. Base: `odoo-conexion` (backend + infra) ya fusionado en `preprod`.

## 1. Objetivo

`odoo-conexion` dejó la conexión a Odoo configurable por API. Este recorte le pone **la pantalla**:
Administración Global → «Integración Odoo», para que un administrador configure, pruebe y active la
conexión desde la web. Solo frontend y una migración de navegación; **no cambia ningún servicio ni endpoint**.

## 2. Arquitectura

### API que ya existe (no la cambies)

- `GET /api/admin/odoo/connection` → vista pública: `configured`, `base_url`, `database_name`, `login`,
  `has_api_key`, `api_key_expires_at`, `key_expires_soon`, `is_active`, `last_test_at`, `last_test_ok`,
  `last_test_message`, `encryption_ready`. **Nunca trae la clave.**
- `PUT /api/admin/odoo/connection` con `base_url`, `database_name`, `login`, `api_key` (opcional si ya hay
  una) y `api_key_expires_at`.
- `POST /api/admin/odoo/connection/test` → la vista pública más `test: { ok, message }`.
- `PUT /api/admin/odoo/connection/active` con `{ "active": true | false }`.
- Permiso `OdooIntegration` con `read` y `update`. Los errores traen `code` y `message` en español.

### Migración (nueva; no la corras)

- `backend/migrations/202612140002_odoo_navigation_nodes.js`: nodos de navegación, **idéntica en forma**
  a `202605290004_insert_proveedores_navigation_nodes.js` (upsert por `code`, hijo de
  `NAV_MENU_ADMIN_GLOBAL`, retorna sin hacer nada si no existe el padre): `NAV_ITEM_ADMIN_GLOBAL_ODOO`
  («Integración Odoo», ruta `/app/admin-global/odoo`, título «Integración Odoo»),
  `NAV_ACTION_ADMIN_GLOBAL_ODOO_READ` («Ver integración Odoo») y `NAV_ACTION_ADMIN_GLOBAL_ODOO_UPDATE`
  («Editar integración Odoo»). `sort_order`: el siguiente libre dentro del grupo (mira los de
  `202604250004_admin_global_submenu_order.js` y la migración de proveedores). `down` borra los tres.


### Frontend

- Página **`frontend/src/pages/OdooConnectionPage.jsx`** en `/app/admin-global/odoo`, con el ítem de menú
  «Integración Odoo» en `MENU_CONFIG` (grupo `admin_global`, `navCode` `NAV_ITEM_ADMIN_GLOBAL_ODOO`,
  `check: { action: 'read', subject: 'OdooIntegration' }`), su ruta y el ícono en `sidebarIconography.jsx`, como las demás páginas de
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


## 3. Reglas

| Caso | Resultado |
|---|---|
| La API devuelve `has_api_key: true` | el campo de clave queda vacío, con el texto «Clave configurada; deja el campo vacío para no cambiarla» |
| Guardar con el campo de clave vacío y ya hay clave | no se envía `api_key` |
| Sin una prueba correcta (`last_test_ok` distinto de `true`) | «Activar» deshabilitado |
| `key_expires_soon` | aviso destacado con la fecha |
| `encryption_ready: false` | aviso y formulario deshabilitado |
| Solo permiso `read` | todo visible, sin botones de edición |
| Error de la API | se muestra su `message`, sin tecnicismos |

## 4. Recomendaciones

- Sigue la forma de las páginas de administración existentes (por ejemplo `CompaniesEditPage`) para las
  llamadas a la API, los avisos y el manejo de carga y error.
- Tras guardar, la API deja la conexión desactivada y sin prueba; la pantalla refleja eso recargando la
  vista pública (cambiar un campo y no probar no debe habilitar «Activar»).

## 5. Restricciones

- **No toques** `openspec/config.yaml`, `CLAUDE.md`, `.cursor/rules/**`, `docs/**`, `backend/config.js`,
  `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**`, `infra/**`, ni nada del
  backend fuera de la migración de navegación.
- **Las migraciones existentes no se editan**: solo se agrega la nueva. **No la corras** ni ejecutes nada que
  se conecte a la base, a Odoo o a Azure.
- Sin dependencias nuevas. Mensajes, documentación y commits, en español.

## 6. Pruebas existentes

Ninguna prueba existente cambia. **No modifiques ningún archivo de prueba existente, ni para agregarle
pruebas.** Si una falla (por ejemplo una que cuente los ítems del menú), **no la ajustes: consulta a la mesa.**

## 7. Pruebas nuevas

**Todas en archivos nuevos**, ejecutando el comportamiento; ninguna se conecta a la base, a Odoo o a Azure.

- **`frontend/src/pages/OdooConnectionPage.test.jsx`** (vitest): muestra el estado y la última prueba; el
  campo de clave nunca trae un valor; «Activar» deshabilitado sin prueba correcta; aviso de vencimiento;
  aviso y formulario deshabilitado sin `encryption_ready`; con solo `read` los botones no aparecen.
- **`frontend/src/navigation/menuOdooConexion.test.js`**: el ítem «Integración Odoo» aparece solo con `read`
  sobre `OdooIntegration`.

## 8. Puntos de atención

- El campo de clave no debe poder mostrar un valor ni conservarlo en el estado entre cargas.
- Pruebas del perfil: `cd backend && env -u DATABASE_URL npm test`, `cd frontend && npm test` y
  `cd frontend && npm run lint`. Las tres en verde.
