# Órdenes de compra en Odoo desde contratos — contexto para el arquitecto

> Documento de traspaso (14-dic-2026). Resume lo decidido y lo ya construido, para que el arquitecto
> diseñe el cambio en Incrementa Gestión. **La forma de ejecutarlo (cambio directo o change de OpenSpec)
> la decide el arquitecto.**

## 1. Qué pide Incrementa

Hoy Gestión registra proveedores, genera contratos y los firma en Firme.cl. **Después de la firma** falta un paso
que hoy se hace a mano en Odoo:

1. Buscar al proveedor en Odoo; si no existe, **crearlo como contacto** con los mismos datos de Gestión.
2. **Crear la orden de compra (OC)** con los datos del contrato.
3. **Confirmarla y enviarla** al proveedor desde Odoo (correo con el PDF de la OC).

El usuario (Marcela Fuentes) quiere hacerlo **desde Claude Desktop** con pedidos en lenguaje natural
("genera la OC del contrato 17"). **Regla del proyecto:** todo lo que se puede hacer por MCP también se puede
hacer en la web de Gestión. Por eso la integración con Odoo debe poder **parametrizarse, administrarse y usarse
desde la web**.

## 2. Decisión de arquitectura (ya tomada)

Se evaluaron 4 alternativas. Se eligió la **D**:

- **Gestión es quien habla con Odoo** (no Claude directamente). Un **Servicio de Órdenes de Compra** y un
  **Adaptador Odoo** dentro del backend aplican reglas fijas: mapeo de datos, idempotencia y trazabilidad.
- **Claude solo llama herramientas nuevas del MCP de Gestión** (por ejemplo `generar_orden_compra`), que usan
  el mismo servicio que la web.
- **Opcional, más adelante:** un conector MCP de Odoo **de solo lectura** en Claude, para consultas libres.
  No es parte de este cambio.

Descartadas:
- **A:** Claude con un MCP genérico de Odoo de terceros. El mapeo cambia en cada conversación, puede crear
  contactos duplicados, no deja trazabilidad y da acceso amplio a Odoo.
- **C:** creación automática de la OC al firmar, con cola y worker. Queda como evolución futura de esta misma base.

Nota: Claude no trae una integración oficial con Odoo; los MCP de Odoo que existen son de terceros.

## 3. Odoo de Incrementa (producción)

- **Odoo.sh**, plan **Custom** (tiene API externa), versión **19.0 Enterprise**, con **localización chilena**.
- Antes de salir a producción hay que probar contra una **rama staging** de su Odoo.sh: es una copia
  neutralizada de producción, con el correo saliente atrapado. Todavía no se ha pedido.

## 4. Ambiente de pruebas ya construido (preprod Azure)

En la rama `david/odoo-preprod` (infra probada y desplegada):

| Pieza | Detalle |
|---|---|
| Odoo de prueba | **Odoo 19.0 Community**, Container App `ca-odoo-preprod` en `cae-incrementa-preprod`, 0,5 vCPU / 1 GiB, siempre 1 réplica. |
| URL interna (backend → Odoo) | `http://ca-odoo-preprod` |
| URL externa | `https://ca-odoo-preprod.salmonrock-e249749e.brazilsouth.azurecontainerapps.io`, restringida por IP (más la subred `10.20.0.0/23`). |
| Base de datos | `odoo_preprod` en el mismo PostgreSQL Flexible de preprod, con usuario `odoo` propio. Adjuntos guardados en la BD (`ir_attachment.location = db`). |
| Módulos | `base`, `purchase`, `l10n_cl`. Sin datos de demostración. Sin servidor de correo: los envíos quedan en la cola de Odoo. |
| Usuario técnico | `integracion-gestion@incrementa.la` (Purchase: Administrator; Contact: Creation). |
| Clave de API | En Key Vault `kv-incrementa-preprod` como **`ODOO-API-KEY`**. Validez de 1 año. Probada con JSON-2 (`search_count` y `search_read`). |
| Código | `infra/azure/modulos/odoo.bicep`; `incluirOdoo` y `odooIpPermitidas` en `main.bicep` y `preprod.bicepparam`; `scripts/preparar-odoo.sh`; `scripts/guardar-clave-odoo.sh`. |

**API a usar: JSON-2** (Odoo 19), que no requiere login:
`POST {url}/json/2/{modelo}/{método}` con los headers `Authorization: bearer <api_key>` y
`X-Odoo-Database: <base>`, y el cuerpo en JSON con argumentos por nombre (`domain`, `fields`, `ids`, `vals_list`, …).
XML-RPC y JSON-RPC están obsoletos desde la 19: no usarlos.

## 5. Lo que encontré en el repo y condiciona el diseño

- **Firme se configura por variables de entorno** (`FIRME_API_URL` y `FIRME_API_TOKEN` desde Key Vault).
  Odoo **no puede seguir ese patrón**, porque debe configurarse desde la web.
- **El monto del contrato no es una columna.** Está en `draft_document.contract_overrides.precio_numero`
  (JSONB), **guardado como texto formateado** (`formatPriceNumber`). La moneda viene de la plantilla
  (`template.currency_code`). Contratos de **canje** pueden no tener monto.
- **El contrato firmado** se refleja en `firme_signing.status = 'signed'` (por intento) y en
  `document.signed_at`.
- **Proveedor:** herencia por tablas (`supplier` + `supplier_persona_natural` / `supplier_empresa`), con
  `document_type_code` / `document_number` (RUT o RFC), `country_code` (CL/MX), `email` y partes del nombre.
- **El MCP** (`backend/mcpTools.mjs`) llama a los mismos `services` que la web. Herramientas actuales:
  `listar_plantillas`, `obtener_plantilla`, `listar_clientes`, `crear_cliente`, `actualizar_cliente`,
  `listar_proveedores`, `obtener_proveedor`, `listar_catalogo_redes`, `crear_proveedor`, `actualizar_proveedor`,
  `listar_contratos`, `listar_documentos_pendientes_firma`, `firmar_contrato_electronico`, `estado_firma`,
  `listar_empresas`, `validar_contrato`, `generar_contrato`, `obtener_url_contrato`.
- **Permisos:** CASL por subject/acción en `backend/config/permissionsCatalog.js`; menú en
  `frontend/src/navigation/menuConfig.js`.
- **Infra:** el Storage tiene `allowSharedKeyAccess: false`. El backend ya tiene `azureCredential.js`
  (identidad administrada) para Key Vault, Storage y Graph.

## 6. Alcance funcional propuesto

### Web, en tres partes

| Parte | Dónde | Qué permite | ¿En el MCP? |
|---|---|---|---|
| **Conexión Odoo** | Administración Global | URL, base, usuario técnico, clave de API (solo escritura, nunca se muestra), **Probar conexión**, activar/desactivar. | No |
| **Parámetros de OC** | Administración Global | Por empresa de Gestión: compañía de Odoo, producto por tipo de contrato (boost/canje/eventos), impuestos por tipo de proveedor, plantilla de correo, regla para canje. **Las listas se llenan leyendo Odoo.** | Solo consulta |
| **Órdenes de compra** | Gestión de Contratos | Contratos firmados con el estado de su OC (sin OC / borrador / confirmada / enviada / error). Acciones: previsualizar, generar, confirmar, enviar, reintentar. Link a la OC en Odoo e historial de intentos. | Sí, las mismas acciones |

### Herramientas MCP propuestas (1:1 con la parte 3 de la web)

`listar_contratos_sin_oc`, `previsualizar_orden_compra`, `generar_orden_compra` (idempotente),
`confirmar_orden_compra`, `enviar_orden_compra`, `estado_orden_compra`.

### Permisos nuevos propuestos

`OdooIntegration` (read, update) y `PurchaseOrder` (read, create, confirm, send).

## 7. Mapeo de datos propuesto (Gestión → Odoo)

| Gestión | Odoo | Regla |
|---|---|---|
| Proveedor · RUT / RFC | `res.partner.vat` | **Llave de búsqueda.** Normalizar antes de buscar. |
| Proveedor · nombre / razón social | `res.partner.name` | Solo al crear; no sobrescribir contactos existentes sin confirmación. |
| Proveedor · tipo de persona | `res.partner.is_company` | |
| Proveedor · email, dirección, país | `email`, `street`, `city`, `country_id` | El email es el destino del envío. |
| Empresa del contrato | `purchase.order.company_id` | Vía la tabla de equivalencias de los parámetros. |
| Número de contrato | `purchase.order.partner_ref` y `origin` | |
| Moneda (plantilla) | `currency_id` | |
| Monto | `purchase.order.line.price_unit`, cantidad 1 | Parsear el texto formateado. |
| Tipo de contrato | `order_line.product_id` | Según los parámetros. |
| Tipo de documento del proveedor | `order_line.taxes_id` | Factura con IVA o boleta de honorarios con retención: **a definir con contabilidad**. |

**Reglas:**
- Solo contratos firmados.
- Un contrato tiene como máximo una OC (salvo que se definan cuotas).
- Idempotencia.
- Guardar `odoo_partner_id` y `odoo_po_id` y registrar quién la pidió (web o MCP).
- La OC se crea en borrador; confirmar y enviar son pasos explícitos.
- Errores guardados con su motivo y opción de reintentar.

**Flujo de estados de la OC** (visto desde el contrato):
firmado → OC pendiente → OC en borrador → OC confirmada → OC enviada; y, ante un fallo, Error OC → reintentar.

**Métodos de Odoo a usar:**
- `res.partner.search_read` y `create`;
- `purchase.order.create` (con `order_line`);
- `button_confirm`;
- el envío con la plantilla de correo de Compras (a validar en el diseño: `message_post_with_source`
  o el flujo de `action_rfq_send`).

## 8. Decisiones pendientes (recomendación entre paréntesis)

1. **Dónde guardar la clave de API configurada desde la web** (recomiendo **Key Vault**, escrita por el
   backend con su identidad; en la BD solo la referencia). La alternativa es guardarla cifrada en PostgreSQL.
2. **Una conexión global o una por empresa** (recomiendo **una global**, con la equivalencia
   empresa ↔ compañía de Odoo en los parámetros).
3. **El monto: leerlo del JSONB o crear una columna** (recomiendo **columna numérica** al registrar el
   contrato, con migración que rellene los existentes).

## 9. Preguntas abiertas para Incrementa (no bloquean el diseño)

- Producto de la línea: uno genérico o uno por tipo de contrato.
- Impuestos: IVA o retención según el tipo de proveedor.
- ¿Los contratos de canje generan OC?
- ¿Hay contratos con cuotas?
- ¿La OC requiere aprobación sobre cierto monto?
- Casilla de envío y copias.
- ¿Hay contratos en UF?
- Si Odoo tiene una compañía o varias (Chile y México).

## 10. Qué se espera del arquitecto

- Diseño técnico (backend, frontend, MCP, migraciones, permisos, manejo de la clave), siguiendo las
  reglas de `.cursor/rules`.
- Elegir la forma de ejecución: cambio directo o change de OpenSpec (proposal / design / specs / tasks).
- Plan de pruebas en preprod contra `ca-odoo-preprod` y, después, contra el staging de Odoo.sh.
