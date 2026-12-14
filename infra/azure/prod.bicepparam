using 'main.bicep'

// Prod · tenant de Incrementa "Dynamics Corp. SPA" (9127c9cd-62bb-4118-8374-87e9b7fc8acc)
// Suscripción "Azure subscription 1" (2fdd7c0a-664d-46ea-863d-73f96627f217)
// Resource group: rg-incrementa-gestion-prod · región: brazilsouth
param entorno = 'prod'
param environmentApp = 'prod'

// Login de prod: app registration incrementa-gestion en el tenant de Incrementa.
param tenantLogin = '9127c9cd-62bb-4118-8374-87e9b7fc8acc'
param clientIdLogin = '9976f99a-975a-4f33-8dd8-746a2411adad'

// David (david.roco@incrementa.la) en el tenant de Incrementa.
param objectIdAdministrador = '899f3854-d9fb-41ba-8749-66743f7270d8'

// La clave de PostgreSQL de prod no va aquí: se pasa al aplicar, desde una variable de entorno
// distinta de la de pre-prod, para no mezclarlas.
param postgresAdminClave = readEnvironmentVariable('INCREMENTA_PG_CLAVE_PROD')

param postgresSku = 'Standard_B1ms'
param postgresTier = 'Burstable'

// Sin WORM al nacer: se prueba, se borran los datos de prueba y recién entonces se pasa a true.
param wormFirmados = false

// Correo saliente: Azure Communication Services (se crea en el módulo `correo`, sin parámetros aquí).

// MCP en marcha blanca (opción 2, decisión de David 21-oct): sin login, solo en una ruta secreta
// (MCP-RUTA-SECRETA en Key Vault; crearla antes con scripts/crear-secreto-mcp.sh) y solo desde la
// red de salida de Anthropic. Después: MCP con login de Entra en mcp.incrementa.la (opción 1).
param incluirMcp = true
param mcpRutaSecreta = true
param mcpIpPermitidas = ['160.79.104.0/21']

// Primera aplicación: false (imagen de ejemplo, sin secretos). Después de cargar DATABASE-URL
// en Key Vault y publicar la imagen, se vuelve a aplicar con true y la imagen que corresponda.
param secretosCargados = false
param imagenBackend = ''

// Firma con Firme. ENCENDIDA en producción el 12-nov-2026 (secretos FIRME-API-TOKEN y FIRME-LEGAL-ENTITY-ID cargados en Key Vault)
// (scripts/cargar-secreto-firme.sh); con true crea además el job del barrido (caj-incrementa-barrido).
param usarFirme = true

// Integración con Odoo: clave maestra de cifrado. false hasta cargar ODOO-CLAVE-CIFRADO en Key Vault
// (scripts/cargar-clave-cifrado-odoo.sh prod); con true la reciben el backend y el MCP.
param usarClaveOdoo = false

// Backend siempre encendido: sin arranque en frío (~30 s la primera consulta tras estar sin uso).
param minReplicasBackend = 1
param minReplicasMcp = 1
