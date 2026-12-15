# Directo · odoo-parametros-v2 (backend y pantallas)

> 15-dic-2026. Rediseño pedido por David tras revisar la pantalla de parámetros; mockup aprobado:
> `docs/ordenes-compra-odoo/mockup-parametros-oc-v4.html`. Lo implemento yo (arquitecto) como dos PR directos a
> `preprod`, porque cambia código y pruebas que ya existen (las de #58 y #59) y las corridas de AOD no pueden
> modificarlas. Diseño: `docs/disenos/ordenes-compra-odoo.md` («Decisiones» 7 a 10).

## Qué cambia

- **Backend:** migración `202612150003_purchase_order_document_type.js` (la plantilla gana `document_type`; la
  empresa cambia las dos listas de impuestos por `tax_invoice_*` y `tax_fee_*`, copiando lo que hubiera).
  El `GET` de parámetros devuelve el estado calculado por el servidor (`status`, `missing`) y la sugerencia
  de tipo de documento. Función pura `purchaseOrderSettingsStatus.js` (`companyStatus`, `templateStatus`).
- **Pantallas:** una sola pantalla con «Empresas de Incrementa» (lista con scroll, ~3 filas) y «Plantillas»
  (lista con scroll, ~5 filas); el ⋮ lleva directo al detalle; detalle de empresa y detalle de plantilla con
  Guardar y Volver en el encabezado; simulación del cálculo en el detalle de plantilla.
- **Estados:** empresa «Configurada» con compañía, producto y los dos impuestos (la plantilla de correo es
  opcional hasta el recorte de envío); plantilla «Configurada» con monto y, si genera OC, tipo de documento;
  «Fuera de la v1» si no es de Chile en CLP.

## Orden de fusión y migración

1. PR backend → fusión → **yo aplico la migración en pre-prod** (las tablas están vacías en pre-prod y aún no
   existen en prod: en producción la migración corre junto con las dos anteriores, antes de promover).
2. PR pantallas → fusión.
3. Recién entonces `oc-borrador` (AOD), cuyo prompt asume este esquema.
