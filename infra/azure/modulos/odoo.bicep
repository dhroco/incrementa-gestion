// Odoo 19 Community de prueba (solo pre-prod): una Container App siempre encendida y un job manual
// que inicializa la base. Sin volúmenes: los adjuntos se guardan en PostgreSQL, porque el Storage
// no acepta claves compartidas (allowSharedKeyAccess: false) y Azure Files en Container Apps las necesita.
// Antes de aplicar: scripts/preparar-odoo.sh (imagen en el ACR, secretos en Key Vault, rol y base en PostgreSQL).
// Después de aplicar: az containerapp job start -g rg-incrementa-preprod -n caj-odoo-init
param nombreApp string
param nombreJob string
param location string
param tags object
param entornoId string
param acrLoginServer string
param idOdooId string
param keyVaultUri string
param postgresFqdn string

@description('Imagen dentro del ACR (la copia scripts/preparar-odoo.sh desde Docker Hub).')
param imagen string = 'odoo:19.0'
param baseDatos string = 'odoo_preprod'
param usuarioBase string = 'odoo'
param cpu string = '0.5'
param memoria string = '1Gi'

@description('IP o rangos (CIDR) que pueden abrir la web de Odoo. Siempre se agrega la subred de las apps, para que el backend llegue por dentro.')
param ipPermitidas array
param subredApps string = '10.20.0.0/23'

var rangos = union([subredApps], ipPermitidas)
var restricciones = map(range(0, length(rangos)), i => {
  name: 'permitido-${i}'
  ipAddressRange: rangos[i]
  action: 'Allow'
})

var secretos = [
  { name: 'odoo-db-clave', keyVaultUrl: '${keyVaultUri}secrets/ODOO-DB-CLAVE', identity: idOdooId }
  { name: 'odoo-admin-clave', keyVaultUrl: '${keyVaultUri}secrets/ODOO-ADMIN-CLAVE', identity: idOdooId }
]

var env = [
  { name: 'DB_HOST', value: postgresFqdn }
  { name: 'DB_NAME', value: baseDatos }
  { name: 'DB_USER', value: usuarioBase }
  { name: 'DB_PASSWORD', secretRef: 'odoo-db-clave' }
  { name: 'ADMIN_PASSWD', secretRef: 'odoo-admin-clave' }
]

// odoo.conf se arma al arrancar, con los secretos que entrega Container Apps (no queda en la imagen ni aquí).
// list_db = False y dbfilter dejan una sola base y apagan el gestor de bases de la web.
var crearConf = '''
set -e
cat > /tmp/odoo.conf <<CONF
[options]
db_host = ${DB_HOST}
db_port = 5432
db_user = ${DB_USER}
db_password = ${DB_PASSWORD}
db_name = ${DB_NAME}
db_sslmode = require
dbfilter = ^${DB_NAME}$
list_db = False
admin_passwd = ${ADMIN_PASSWD}
proxy_mode = True
workers = 0
max_cron_threads = 1
without_demo = True
data_dir = /var/lib/odoo
log_level = info
CONF
'''

// Inicialización: base primero; luego adjuntos a la base de datos; luego Compras y localización chilena.
var inicializar = '''
odoo -c /tmp/odoo.conf -d "$DB_NAME" -i base --stop-after-init
odoo shell -c /tmp/odoo.conf -d "$DB_NAME" --no-http <<'PY'
env['ir.config_parameter'].sudo().set_param('ir_attachment.location', 'db')
env['ir.attachment'].sudo().force_storage()
env.cr.commit()
print('Adjuntos: ahora se guardan en PostgreSQL')
PY
odoo -c /tmp/odoo.conf -d "$DB_NAME" -i purchase,l10n_cl --stop-after-init
echo 'Odoo inicializado: base, purchase y l10n_cl instalados.'
'''

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: nombreApp
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${idOdooId}': {} }
  }
  properties: {
    environmentId: entornoId
    workloadProfileName: 'Consumption'
    configuration: {
      ingress: {
        external: true
        targetPort: 8069
        transport: 'auto'
        allowInsecure: false
        ipSecurityRestrictions: restricciones
      }
      registries: [{ server: acrLoginServer, identity: idOdooId }]
      secrets: secretos
    }
    template: {
      containers: [
        {
          name: 'odoo'
          image: '${acrLoginServer}/${imagen}'
          command: ['/bin/bash', '-c']
          args: ['${crearConf}\nexec odoo -c /tmp/odoo.conf']
          env: env
          resources: { cpu: json(cpu), memory: memoria }
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/web/health', port: 8069 }
              initialDelaySeconds: 20
              periodSeconds: 15
              failureThreshold: 10
            }
            {
              type: 'Liveness'
              httpGet: { path: '/web/health', port: 8069 }
              periodSeconds: 60
            }
          ]
        }
      ]
      // Siempre una réplica: Odoo tiene tareas programadas y tarda en arrancar.
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

resource init 'Microsoft.App/jobs@2024-03-01' = {
  name: nombreJob
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${idOdooId}': {} }
  }
  properties: {
    environmentId: entornoId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 1800
      replicaRetryLimit: 0
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      registries: [{ server: acrLoginServer, identity: idOdooId }]
      secrets: secretos
    }
    template: {
      containers: [
        {
          name: 'init'
          image: '${acrLoginServer}/${imagen}'
          command: ['/bin/bash', '-c']
          args: ['${crearConf}\n${inicializar}']
          env: env
          resources: { cpu: json('1'), memory: '2Gi' }
        }
      ]
    }
  }
}

output fqdn string = app.properties.configuration.ingress.fqdn
