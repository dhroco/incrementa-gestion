# Recorte · oc-web-mcp

> **15-dic-2026 (corrección):** la tabla `navigation_node` ya no existe (la eliminó `202605290015`); el menú se arma solo con `MENU_CONFIG` y los permisos CASL. **Este recorte NO lleva migración de navegación**; ignora cualquier mención a ellas en este texto.

> Encargo de Ignacio (arquitecto), 14-dic-2026. **Este texto es el prompt del propose: se usa tal
> cual.** Si algo de aquí no se puede cumplir, se consulta a la mesa; no se reinterpreta. Diseño:
> `docs/disenos/ordenes-compra-odoo.md`. Base: `oc-confirmar-enviar` ya fusionado en `preprod`.

## 1. Objetivo

Los servicios de órdenes de compra ya existen y están probados. Este recorte los expone a las personas:
una pantalla en la web y siete herramientas en el MCP (Claude Desktop). Regla del proyecto: **lo que se
hace por MCP se puede hacer en la web**; las dos vías usan **el mismo servicio**, sin reglas propias.

Al terminar:
- **Web:** «Órdenes de compra», en Gestión de Contratos: contratos firmados con el estado de su OC;
  previsualizar, generar, confirmar, enviar, reintentar; historial de intentos; enlace a Odoo.
- **MCP:** `listar_contratos_sin_oc`, `previsualizar_orden_compra`, `generar_orden_compra`,
  `confirmar_orden_compra`, `enviar_orden_compra`, `estado_orden_compra` y `consultar_parametros_oc`.

## 2. Arquitectura

### Sin migraciones de tablas

Solo una migración de navegación: `backend/migrations/202612170001_purchase_order_navigation_nodes.js`,
igual en forma a las de los recortes anteriores: nodo `NAV_ITEM_CONTRATOS_ORDENES_COMPRA` («Órdenes de
compra», ruta `/app/contratos/ordenes-compra`, título «Órdenes de compra») colgado **del mismo padre** que
`NAV_ITEM_CONTRATOS_CONSULTA` (búscalo en las migraciones y en `menuConfig.js`), con acciones
`NAV_ACTION_CONTRATOS_ORDENES_COMPRA_READ`, `..._CREATE`, `..._CONFIRM` y `..._SEND`. `sort_order`
inmediatamente después de «Consulta contratos». Reversible. No la corras.

### Web

- Ítem en `MENU_CONFIG` (grupo `gestion_contratos`, `check: { action: 'read', subject: 'PurchaseOrder' }`),
  su ruta, y el ícono en `sidebarIconography.jsx`, como los demás.
- **`frontend/src/pages/PurchaseOrdersPage.jsx`**: tabla de contratos firmados (`GET /api/purchase-orders`)
  con proveedor, cliente, plantilla, fecha de firma, monto y una **insignia de estado**: «Sin OC»,
  «Borrador», «Confirmada», «Enviada», «Error» (con el paso que falló). Filtro por estado y búsqueda.
  Acciones por fila según estado y permiso:
  - **Sin OC / Error en generar** → «Previsualizar» (abre un panel con la previsualización: proveedor y si el
    contacto existe en Odoo, compañía, producto, tipo de documento, impuesto y **el cálculo completo**: monto del contrato, monto de la línea, impuesto con su porcentaje y total —en boleta, el total a pagar al proveedor—, más descripción, referencia, bloqueos que dicen qué falta y avisos) y, si no
    hay bloqueos, **«Generar OC en borrador»** (permiso `create`).
  - **Borrador / Error en confirmar** → **«Confirmar OC»** (permiso `confirm`), con un diálogo de
    confirmación que muestra proveedor y monto.
  - **Confirmada / Error en enviar** → **«Enviar al proveedor»** (permiso `send`), con un diálogo que muestra
    la OC, el monto y **el correo del destinatario** y pide confirmarlo (el correo se manda como
    `correoDestino`).
  - **Enviada** → sin acciones; texto «Enviada a Odoo el <fecha>. La entrega del correo se revisa en
    Odoo.» (la v1 no puede saber si el proveedor lo recibió).
  - Siempre: **historial de intentos** (acción, fecha, resultado, canal web/MCP) y, cuando exista, el enlace
    «Ver en Odoo» a `<base_url>/odoo/purchase.order/<odoo_po_id>` (la API del listado entrega la
    `base_url`; el enlace pide sesión en Odoo, es normal).
- Los mensajes de error son los de la API, en español. Los botones que el usuario no puede usar no se
  muestran. Sigue el sistema de diseño de `openspec/config.yaml`.

### MCP (`backend/mcpTools.mjs`)

Sigue el patrón de `firmar_contrato_electronico` y `reenviar_enlace_firma`: las herramientas llaman a
`purchaseOrderService` con `via: 'mcp'` y `userProfileId: null`; **no consultan permisos** (el MCP corre con
el perfil de servicio). El servicio de OC se inyecta como los demás.
- **`listar_contratos_sin_oc({ estado?, busqueda?, pagina? })`** → `listContracts` (por omisión, estado
  `sin_oc`).
- **`previsualizar_orden_compra({ draftDocumentId })`** → `preview`. La respuesta incluye un texto
  `resumen` legible (proveedor, RUT, monto, producto, compañía, si el contacto ya existe en Odoo, bloqueos).
- **`generar_orden_compra({ draftDocumentId })`** → `generate`. La descripción exige: haber previsualizado
  antes; mostrar a la persona proveedor, monto y producto y recibir su confirmación explícita; no repetir
  la llamada si ya existe. La respuesta repite proveedor, monto, producto y nombre de la OC (`P00012`).
- **`confirmar_orden_compra({ draftDocumentId })`** → `confirm`. La descripción exige confirmación explícita
  de la persona y explica que confirmar la deja lista para enviar.
- **`enviar_orden_compra({ draftDocumentId, correoDestino })`** → `send`. **`correoDestino` es obligatorio** y
  debe ser el que la persona acaba de confirmar: la descripción obliga a mostrarle la OC, el monto y el
  correo del destinatario, a pedirle confirmación explícita y a decirle que se enviará un correo real a un
  tercero. La respuesta aclara que «enviada» significa «Odoo aceptó el envío», no «entregada».
- **`estado_orden_compra({ draftDocumentId })`** → `getByContract`, con el último error y los intentos.
- **`consultar_parametros_oc()`** → solo lectura: empresas con su compañía de Odoo, producto e impuestos, y
  las reglas de monto por plantilla (de `purchaseOrderSettingsService.getSettings`). Sin nombres de claves
  ni datos de la conexión.
- Ninguna herramienta puede crear, cambiar o ver la conexión ni los parámetros.
- Si la integración está desactivada o falta un parámetro, la respuesta de la herramienta lo dice en español
  y qué hacer («pídele a un administrador que complete los Parámetros de OC»).
- Añade las herramientas nuevas a la lista de herramientas que documenta `openspec/specs/backend-mcp-server`
  **solo si esa spec forma parte de los artefactos de esta corrida** (no es un archivo de `docs/`).

## 3. Reglas

| Caso | Resultado |
|---|---|
| Usuario sin `send` | no ve «Enviar al proveedor» (y la API da 403 si lo intenta) |
| `enviar_orden_compra` sin `correoDestino` | error de validación de la herramienta |
| `enviar_orden_compra` con correo distinto al del contacto | `OC_CORREO_NO_COINCIDE`, sin envío |
| `generar_orden_compra` sobre un contrato que ya tiene OC | devuelve la existente, sin duplicar |
| Integración desactivada | mensaje claro; ninguna herramienta falla con un error técnico |

## 4. Recomendaciones

- Una función `formatPurchaseOrderForMcp(view)` arma la respuesta de todas las herramientas, para que el
  tono y los campos sean iguales.
- En la web, un solo componente de diálogo de confirmación para confirmar y enviar.

## 5. Restricciones

- **No toques** `openspec/config.yaml`, `CLAUDE.md`, `.cursor/rules/**`, `docs/**`, `backend/config.js`,
  `frontend/config.js`, `backend/knexfile.js`, `backend/db/knex.js`, `.github/**`, `infra/**`.
- **No cambies la lógica de los servicios** de OC, de parámetros ni de conexión: si falta algo en ellos,
  consulta a la mesa. La migración de navegación es la única nueva; **no la corras** ni ejecutes nada que se
  conecte a la base, a Odoo o a Azure.
- Sin dependencias nuevas. Mensajes, documentación y commits, en español.

## 6. Pruebas existentes

Ninguna prueba existente cambia. **No modifiques ningún archivo de prueba existente, ni para agregarle
pruebas.** Si una falla (por ejemplo una que cuente las herramientas del MCP), **no la ajustes: consulta a
la mesa.**

## 7. Pruebas nuevas

**Todas en archivos nuevos**, ejecutando el comportamiento.

- **`backend/test/mcpOrdenCompra.test.js`**, con un servicio de OC falso que registra llamadas: cada
  herramienta llama al método correcto con `via: 'mcp'` y `userProfileId: null`; `enviar_orden_compra` sin
  `correoDestino` falla antes de llamar al servicio; las respuestas de `generar` repiten proveedor, monto,
  producto y nombre de la OC; el error de integración desactivada sale en español; ninguna herramienta
  expone la clave, la conexión ni `request_snapshot`; las descripciones de `generar`, `confirmar` y `enviar`
  contienen la exigencia de confirmación explícita (busca las frases clave, no el texto completo).
- **`backend/test/mcpOrdenCompraParametros.test.js`**: `consultar_parametros_oc` devuelve empresas y reglas y
  **no** contiene ningún campo de la conexión.
- **`frontend/src/pages/PurchaseOrdersPage.test.jsx`** (vitest): la insignia de cada estado; los botones
  visibles por estado y permiso (matriz completa); el diálogo de envío muestra el correo y manda
  `correoDestino`; el panel de previsualización muestra bloqueos y deshabilita «Generar»; el historial; el
  enlace a Odoo; «Enviada» sin acciones.
- **`frontend/src/navigation/menuOrdenesCompra.test.js`**: el ítem aparece solo con `read` sobre
  `PurchaseOrder`.

## 8. Puntos de atención

- Un test existente puede enumerar las herramientas del MCP: si falla por eso, es la señal de consultar a la
  mesa, no de editarlo.
- La web y el MCP deben dar **el mismo resultado** para el mismo contrato: una prueba de cada lado sobre el
  mismo caso lo muestra.
- Pruebas del perfil: `cd backend && env -u DATABASE_URL npm test`, `cd frontend && npm test` y
  `cd frontend && npm run lint`. Las tres en verde.
