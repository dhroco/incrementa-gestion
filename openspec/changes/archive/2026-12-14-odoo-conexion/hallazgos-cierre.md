# Hallazgos de cierre del cambio odoo-conexion

Devoluciones desde «confirmar cierre». El último es el que corrige la fase devolver.

## 2026-12-14T16:20:10.666Z · via

Devuelto a reparar por el Arquitecto (Ignacio). El resto del código está aprobado. Corregir SOLO estos 4 puntos, cada uno con su prueba en los archivos de prueba nuevos que ya figuran en el cambio.

1) Clave de API. En saveConnection, tras el trim() de api_key, validar el contenido con la regex ^[\x21-\x7E]+$. Si no cumple (espacios, saltos de línea, caracteres de control o no ASCII imprimibles): 400 VALIDATION_ERROR «La clave de API no es válida». Si queda vacía la primera vez, se mantiene «Ingresa la clave de API». Pruebas: una clave con \n final se guarda recortada y el cifrado descifra a la versión recortada; una clave con espacio interno da 400.

2) Nombre de la base (database_name). Validar con ^[A-Za-z0-9][A-Za-z0-9_.-]*$ tras el trim; si no cumple: 400 VALIDATION_ERROR «El nombre de la base no es válido» (va en el header X-Odoo-Database). Pruebas con un valor con espacio y otro con salto de línea.

3) createOdooClient: pasar redirect: 'error' a fetch, para no seguir redirecciones a otro destino con la clave. Un redirect cae en ODOO_UNREACHABLE. Prueba: el fetchImpl falso recibe redirect: 'error' en las opciones.

4) saveConnection: si encrypt lanza un error SECRET_KEY_* (por ejemplo ODOO_CLAVE_CIFRADO_ANTERIOR mal formada), responder 503 con código ODOO_ENCRYPTION_NOT_CONFIGURED en vez de dejar que reviente. Prueba que lo cubra.

NO cambiar asYmd a UTC (el repo entrega los DATE como Date a medianoche local; con UTC se rompería). NO reparar la ablación catalogo-permisos-contract-sign (la compuerta completa la caza).

Límites: no tocar nada fuera de lo ya tocado por este cambio. Cero cambios en infra/**, .agent-orchestrator/**, migraciones existentes ni pruebas existentes.
