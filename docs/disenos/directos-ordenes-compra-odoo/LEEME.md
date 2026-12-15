# Recortes que hace el arquitecto directamente

> 14-dic-2026, David aprobó el reparto: por AOD van solo `odoo-conexion` (backend), `oc-borrador` y
> `oc-confirmar-enviar`. Estos tres los implementa Ignacio como PR directo a `preprod`, junto con la infra de
> la clave maestra. Los textos son la **especificación** que sigo (misma forma que los prompts de AOD); no se
> lanzan con `agent-orchestrator`. Diseño: `docs/disenos/ordenes-compra-odoo.md`.

Orden real (la cadena la controlo yo): `odoo-conexion` (AOD) → infra de la clave → `odoo-conexion-pantalla` →
`odoo-parametros-oc` → **`odoo-parametros-v2` (15-dic, rediseño: ver su archivo)** → `oc-borrador` (AOD, reescrito) → `oc-confirmar-enviar` (AOD) → `oc-web-mcp`.
