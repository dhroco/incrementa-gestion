## Why

Para generar una orden de compra, Gestión tiene que saber con qué compañía, producto, impuestos y plantilla de correo de Odoo trabajar, y de qué variable de la plantilla de contrato sale el monto. Sin esos datos guardados, los recortes que crean la OC no tienen de dónde leer el mapeo. La pantalla «Parámetros de OC» llega después; este cambio deja la API y las tablas.

## What Changes

- Por cada empresa de Gestión se puede guardar la compañía de Odoo, el producto por omisión, los impuestos de compra para proveedores persona natural y para proveedores empresa (pueden quedar vacíos) y la plantilla de correo de la OC.
- Por cada plantilla de contrato con proveedor se puede guardar de qué variable sale el monto (`precio_numero`, `pago_dinero_numero` o `none`) y, si se quiere, un producto propio que reemplaza al de la empresa. Borrar la regla deja la plantilla sin regla.
- Listas de solo lectura desde la conexión activa de Odoo (compañías, productos de compra tipo servicio, impuestos de compra y plantillas de correo de `purchase.order`) para elegir referencias en vez de escribir ids a mano. Al guardar se persisten los nombres que devuelve Odoo.
- Sugerencia de origen del monto a partir del JSON TipTap de la plantilla: `pago_dinero_numero` si esa variable está, `none` si no hay variables de precio, y sin sugerencia si solo está `precio_numero`.
- La v1 solo admite una regla distinta de `none` en plantillas de Chile (`CL`) y moneda `CLP`.
- Migración nueva de `purchase_order_company_setting` y `purchase_order_template_rule`. Este cambio no la ejecuta.
- Se reutiliza el permiso `OdooIntegration` (`read` / `update`) y `getActiveClient()` de `odoo-conexion`. No se crean ítems de menú ni se toca el catálogo de permisos.

**Fuera de este recorte:** la pantalla «Parámetros de OC» y su ítem de menú, la creación de órdenes de compra, las herramientas MCP y cualquier archivo de `frontend/**` o `infra/**`.

## Capabilities

### New Capabilities

- `odoo-reference-lookup`: Lectura, con la conexión activa, de compañías, productos, impuestos de compra y plantillas de correo de Odoo, y verificación de que los ids elegidos existen. Solo `search_read` y `read`.
- `purchase-order-settings`: Parámetros de OC por empresa de Gestión y regla de monto por plantilla de contrato, con la sugerencia de origen del monto y la restricción Chile/CLP.

### Modified Capabilities

Ninguna. El subject `OdooIntegration` y la conexión de `odoo-connection` no cambian de requisito: este cambio los reutiliza.

## Impact

- **Backend:** migración `202612150001_purchase_order_settings.js` (reversible, tablas nuevas, compatible con el código anterior); `utils/suggestAmountSource.js`, `utils/odooErrors.js`, `services/odooLookupService.js`, `services/purchaseOrderSettingsService.js`, `services/purchaseOrderSettingsRepository.js` y el controlador de las rutas; cableado en `app.js` con servicios inyectables.
- **API:** `GET /api/admin/odoo/options/companies`, `/products`, `/taxes`, `/mail-templates`; `GET /api/admin/odoo/purchase-settings`; `PUT` de empresa y de plantilla; `DELETE` de la regla de plantilla. Autorización `read` en los GET y `update` en las escrituras, subject `OdooIntegration`.
- **Frontend:** ninguno. La validación de este recorte es solo de backend; la pantalla la hace el arquitecto sobre esta API.
- **Dependencias:** ninguna nueva. Sin llamadas reales a Odoo, a la base ni a Azure. La migración no se corre.
- **Pruebas:** solo archivos nuevos (`suggestAmountSource`, `odooLookupService`, `purchaseOrderSettingsService`, `purchaseOrderSettingsApi`). Ninguna prueba existente se modifica.
- **Validación:** ids enteros positivos; listas de impuestos de enteros (vacío es válido); `amount_source` solo en los tres valores; plantilla que no sea Chile/CLP solo admite `none`. Mensajes de error en español (`es-CL`). Los nombres guardados son los de Odoo, no los que mande el cliente. Leer los parámetros guardados no consulta Odoo: si la integración está desactivada, `getSettings` igual responde y las listas se piden aparte.

## Consideraciones de seguridad

- Las rutas exigen el permiso `OdooIntegration` ya existente. Sin permiso, 403. `read` no alcanza para escribir.
- Este recorte solo lee Odoo (`search_read` y `read`). No hay `create`, `write`, `unlink` ni `button_*`.
- Con la integración desactivada no se guarda nada (`409 ODOO_NOT_ACTIVE`). Un id que Odoo no reconoce se rechaza (`400 ODOO_REFERENCE_NOT_FOUND`) y no se persiste el nombre enviado por el cliente.
- Los errores de Odoo se traducen en un solo lugar a código y mensaje en español. El traceback (`debug`) no se reenvía ni se guarda. No se manejan secretos: la clave de API sigue en la conexión ya cifrada.
