# Hallazgos de cierre del cambio odoo-parametros-backend

Devoluciones desde «confirmar cierre». El último es el que corrige la fase devolver.

## 2026-12-14T17:46:47.872Z · via

Reparar tres cosas, sin tocar nada más.

(1) BUG en backend/services/purchaseOrderSettingsRepository.js: upsertCompanySetting pasa tax_ids_natural y tax_ids_empresa como arreglos de JavaScript a columnas jsonb. El driver pg serializa los arreglos como arreglos de Postgres, no como JSON: [] queda como {} (se guardaría un objeto vacío en silencio) y [{"id":1,"name":"IVA"}] queda como un texto que no es JSON válido, así que el primer guardado con impuestos fallaría con error 500. Hay que pasar JSON.stringify(arreglo) en esos dos campos, tanto en el insert como en el merge.

(2) Agregar una prueba en un archivo nuevo (por ejemplo backend/test/purchaseOrderSettingsRepository.test.js) con un knex falso que capture lo que recibe insert y merge. Debe comprobar tres cosas: que tax_ids_natural y tax_ids_empresa llegan como string JSON de un arreglo, tanto con lista vacía como con elementos; que created_at no está en el merge de upsertCompanySetting; y que tampoco está en el merge de upsertTemplateRule.

(3) En el archivo de pruebas nuevo del servicio, agregar una prueba de que saveCompanySetting deduplica los ids de impuestos repetidos entre las dos listas en la llamada a verifyReferences (taxIds sin repeticiones), y de que cada lista guardada conserva sus propios ids.
