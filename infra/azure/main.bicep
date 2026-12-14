// incrementa-gestion · infraestructura de un entorno en Azure (pre-prod o prod).
// Se aplica sobre un resource group que ya existe:
//   az deployment group what-if -g rg-incrementa-preprod -f main.bicep -p preprod.bicepparam
//   az deployment group create  -g rg-incrementa-preprod -f main.bicep -p preprod.bicepparam
//   (prod: -g rg-incrementa-gestion-prod -p prod.bicepparam, en la suscripción de Incrementa)
// Arquitectura: docs/arquitectura-azure-iconos-oficiales.html · Plan: docs/plan-migracion-azure.html
targetScope = 'resourceGroup'

@description('Nombre corto del entorno: preprod o prod.')
@allowed(['preprod', 'prod'])
param entorno string

@description('Valor de ENVIRONMENT para el backend: dev en pre-prod, prod en prod.')
@allowed(['dev', 'prod'])
param environmentApp string

param location string = resourceGroup().location

@description('Static Web Apps no existe en todas las regiones; el contenido igual se sirve desde su CDN global.')
param locationStaticWebApp string = 'eastus2'

@description('Tenant de Entra ID del login de este entorno.')
param tenantLogin string

@description('Client id de la app registration del login (es también la audiencia del API).')
param clientIdLogin string

@description('Object id del administrador en Entra: recibe permisos para cargar secretos y copiar archivos.')
param objectIdAdministrador string

@description('Usuario administrador de PostgreSQL.')
param postgresAdminUsuario string = 'incrementa_admin'

@description('Clave del administrador de PostgreSQL. Se pasa al aplicar; nunca va en un archivo.')
@secure()
param postgresAdminClave string

param postgresSku string = 'Standard_B1ms'
@allowed(['Burstable', 'GeneralPurpose', 'MemoryOptimized'])
param postgresTier string = 'Burstable'
param postgresStorageGb int = 32
param postgresBackupDias int = 7

@description('Días de retención WORM de los PDF firmados (5 años).')
param retencionFirmadosDias int = 1825

@description('Política WORM en `firmados`. En prod nace en false para poder probar y borrar los datos de prueba; se activa después.')
param wormFirmados bool = true

@description('Primera aplicación: false. Las Container Apps nacen con una imagen de ejemplo y sin secretos. Después de cargar los secretos en Key Vault y publicar la imagen, se vuelve a aplicar con true.')
param secretosCargados bool = false

@description('Imagen del backend y del MCP. Con secretosCargados=false se ignora. Al volver a aplicar, pasar la imagen que esté corriendo, para no pisar el último despliegue.')
param imagenBackend string = ''

@description('Ubicación de los datos de Azure Communication Services (correo saliente).')
param correoDataLocation string = 'Brazil'

@description('Firma con Firme: lee FIRME-API-TOKEN y FIRME-LEGAL-ENTITY-ID de Key Vault (tienen que existir antes de aplicar; scripts/cargar-secreto-firme.sh) y crea el job del barrido. false: sin Firme, la firma queda bloqueada.')
param usarFirme bool = false

@description('Integración con Odoo: lee ODOO-CLAVE-CIFRADO de Key Vault (tiene que existir antes de aplicar; scripts/cargar-clave-cifrado-odoo.sh) y la pasa al backend y al MCP como ODOO_CLAVE_CIFRADO. Con ella se cifra la clave de API de Odoo guardada en PostgreSQL. false: sin la variable (la integración no puede guardar claves).')
param usarClaveOdoo bool = false

@description('Réplicas mínimas del backend. 0: se apaga tras unos minutos sin uso y la primera consulta espera ~30 s (arranque en frío). 1: siempre encendido (prod).')
@minValue(0)
@maxValue(1)
param minReplicasBackend int = 0

@description('Réplicas mínimas del MCP (0: se apaga sin uso; 1: siempre encendido).')
@minValue(0)
@maxValue(1)
param minReplicasMcp int = 0

@description('URL base de la API de Firme. Prod: https://api.documentos.firme.cl. Pre-prod: staging.')
param firmeApiUrl string = 'https://api.documentos.firme.cl'

@description('ARN del topic SNS de Firme (opcional). Sale de la SubscriptionConfirmation del webhook; con él, el webhook solo acepta mensajes de ese topic.')
param firmeSnsTopicArn string = ''

@description('Cron (UTC) del barrido de firmas pendientes en Firme.')
param firmeBarridoCron string = '*/20 * * * *'

@description('MCP HTTP sin login. En pre-prod, abierto en /mcp. En prod (marcha blanca, 21-oct) solo con mcpRutaSecreta=true y mcpIpPermitidas: con ENVIRONMENT=prod no arranca sin la ruta secreta.')
param incluirMcp bool = entorno == 'preprod'

@description('El MCP atiende solo en /mcp/<MCP-RUTA-SECRETA> (secreto en Key Vault, creado antes de aplicar).')
param mcpRutaSecreta bool = false

@description('Rangos de IP que pueden llegar al MCP; vacío: sin restricción.')
param mcpIpPermitidas array = []

@description('Odoo 19 Community de prueba (solo pre-prod). Antes de aplicar con true: scripts/preparar-odoo.sh.')
param incluirOdoo bool = false

@description('IP o rangos (CIDR) que pueden abrir la web de Odoo, además de la subred de las apps.')
param odooIpPermitidas array = []

param odooCpu string = '0.5'
param odooMemoria string = '1Gi'

param tags object = {
  sistema: 'incrementa-gestion'
  entorno: entorno
}

// ── nombres ──────────────────────────────────────────────
var sufijo = 'incrementa-${entorno}'
var nombres = {
  vnet: 'vnet-${sufijo}'
  logs: 'log-${sufijo}'
  idBackend: 'id-incrementa-backend-${entorno}'
  idMcp: 'id-incrementa-mcp-${entorno}'
  keyVault: 'kv-${sufijo}'
  acr: 'acrincrementa${entorno}'
  storage: 'stincrementa${entorno}'
  postgres: 'psql-${sufijo}'
  caEnv: 'cae-${sufijo}'
  backend: 'ca-incrementa-backend'
  mcp: 'ca-incrementa-mcp'
  barrido: 'caj-incrementa-barrido'
  swa: 'swa-${sufijo}'
  correo: 'acs-${sufijo}'
  idOdoo: 'id-odoo-${entorno}'
  odoo: 'ca-odoo-${entorno}'
  odooInit: 'caj-odoo-init'
}

module red 'modulos/red.bicep' = {
  name: 'red'
  params: { nombre: nombres.vnet, location: location, tags: tags }
}

module logs 'modulos/logs.bicep' = {
  name: 'logs'
  params: { nombre: nombres.logs, location: location, tags: tags }
}

module identidades 'modulos/identidades.bicep' = {
  name: 'identidades'
  params: {
    nombreBackend: nombres.idBackend
    nombreMcp: nombres.idMcp
    incluirOdoo: incluirOdoo
    nombreOdoo: nombres.idOdoo
    location: location
    tags: tags
  }
}

module registro 'modulos/registro.bicep' = {
  name: 'registro'
  params: {
    nombre: nombres.acr
    location: location
    tags: tags
    principalesPull: concat(
      [identidades.outputs.backendPrincipalId, identidades.outputs.mcpPrincipalId],
      incluirOdoo ? [identidades.outputs.odooPrincipalId] : []
    )
  }
}

module keyVault 'modulos/keyvault.bicep' = {
  name: 'keyvault'
  params: {
    nombre: nombres.keyVault
    location: location
    tags: tags
    principalesLectura: concat(
      [identidades.outputs.backendPrincipalId, identidades.outputs.mcpPrincipalId],
      incluirOdoo ? [identidades.outputs.odooPrincipalId] : []
    )
    objectIdAdministrador: objectIdAdministrador
  }
}

module storage 'modulos/storage.bicep' = {
  name: 'storage'
  params: {
    nombre: nombres.storage
    location: location
    tags: tags
    retencionFirmadosDias: retencionFirmadosDias
    wormFirmados: wormFirmados
    principalesDatos: [identidades.outputs.backendPrincipalId, identidades.outputs.mcpPrincipalId]
    objectIdAdministrador: objectIdAdministrador
  }
}

module correo 'modulos/correo.bicep' = {
  name: 'correo'
  params: {
    nombre: nombres.correo
    tags: tags
    dataLocation: correoDataLocation
    principalesEnvio: [identidades.outputs.backendPrincipalId, identidades.outputs.mcpPrincipalId]
  }
}

module postgres 'modulos/postgres.bicep' = {
  name: 'postgres'
  params: {
    nombre: nombres.postgres
    location: location
    tags: tags
    adminUsuario: postgresAdminUsuario
    adminClave: postgresAdminClave
    sku: postgresSku
    tier: postgresTier
    storageGb: postgresStorageGb
    backupDias: postgresBackupDias
    vnetId: red.outputs.vnetId
    subnetEndpointsId: red.outputs.subnetEndpointsId
  }
}

module staticWebApp 'modulos/staticwebapp.bicep' = {
  name: 'staticwebapp'
  params: { nombre: nombres.swa, location: locationStaticWebApp, tags: tags }
}

module apps 'modulos/containerapps.bicep' = {
  name: 'containerapps'
  params: {
    nombreEntorno: nombres.caEnv
    nombreBackend: nombres.backend
    nombreMcp: nombres.mcp
    location: location
    tags: tags
    subnetAppsId: red.outputs.subnetAppsId
    logsCustomerId: logs.outputs.customerId
    logsNombre: nombres.logs
    acrLoginServer: registro.outputs.loginServer
    idBackendId: identidades.outputs.backendId
    idBackendClientId: identidades.outputs.backendClientId
    idMcpId: identidades.outputs.mcpId
    idMcpClientId: identidades.outputs.mcpClientId
    keyVaultUri: keyVault.outputs.uri
    secretosCargados: secretosCargados
    imagen: imagenBackend
    environmentApp: environmentApp
    oidcIssuer: '${environment().authentication.loginEndpoint}${tenantLogin}/v2.0'
    oidcAudience: clientIdLogin
    storageAccount: nombres.storage
    corsOrigin: 'https://${staticWebApp.outputs.hostname}'
    correoEndpoint: correo.outputs.endpoint
    correoRemitente: correo.outputs.remitente
    incluirMcp: incluirMcp
    mcpRutaSecreta: mcpRutaSecreta
    mcpIpPermitidas: mcpIpPermitidas
    usarFirme: usarFirme
    usarClaveOdoo: usarClaveOdoo
    minReplicasBackend: minReplicasBackend
    minReplicasMcp: minReplicasMcp
    firmeApiUrl: firmeApiUrl
    firmeSnsTopicArn: firmeSnsTopicArn
    firmeBarridoCron: firmeBarridoCron
    nombreBarrido: nombres.barrido
  }
  // storage no se usa por salida: se espera explícitamente a que existan los roles de datos.
  dependsOn: [storage]
}

module odoo 'modulos/odoo.bicep' = if (incluirOdoo) {
  name: 'odoo'
  params: {
    nombreApp: nombres.odoo
    nombreJob: nombres.odooInit
    location: location
    tags: tags
    entornoId: apps.outputs.entornoId
    acrLoginServer: registro.outputs.loginServer
    idOdooId: identidades.outputs.odooId
    keyVaultUri: keyVault.outputs.uri
    postgresFqdn: postgres.outputs.fqdn
    cpu: odooCpu
    memoria: odooMemoria
    ipPermitidas: odooIpPermitidas
  }
}

output backendUrl string = 'https://${apps.outputs.backendFqdn}'
output mcpUrl string = incluirMcp ? 'https://${apps.outputs.mcpFqdn}/mcp${mcpRutaSecreta ? '/<MCP-RUTA-SECRETA de Key Vault>' : ''}' : ''
output frontendUrl string = 'https://${staticWebApp.outputs.hostname}'
output postgresFqdn string = postgres.outputs.fqdn
output acrLoginServer string = registro.outputs.loginServer
output keyVaultNombre string = nombres.keyVault
output storageNombre string = nombres.storage
output idBackendPrincipalId string = identidades.outputs.backendPrincipalId
output idMcpPrincipalId string = identidades.outputs.mcpPrincipalId
output odooUrl string = incluirOdoo ? 'https://${odoo!.outputs.fqdn}' : ''
output odooUrlInterna string = incluirOdoo ? 'http://${nombres.odoo}' : ''
