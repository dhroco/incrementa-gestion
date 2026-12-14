#!/usr/bin/env bash
# Deja pre-prod listo para aplicar Bicep con incluirOdoo = true (Odoo 19 de prueba):
#   1) copia odoo:19.0 de Docker Hub al ACR (si ya está, no hace nada),
#   2) genera y guarda en Key Vault ODOO-DB-CLAVE y ODOO-ADMIN-CLAVE (si ya existen, no los toca),
#   3) permite las extensiones pg_trgm y unaccent en el servidor, sin quitar las que ya están,
#   4) crea en PostgreSQL el rol odoo y la base odoo_preprod, con esas dos extensiones.
# Se puede correr varias veces: lo que ya existe no se repite.
# Requiere: az con sesión iniciada, psql, postgresql-credenciales-preprod.txt en la raíz del repo
# y tu IP en el firewall de PostgreSQL (./infra/azure/scripts/firewall-mi-ip.sh).
#
#   ./infra/azure/scripts/preparar-odoo.sh
set -euo pipefail

SUB="8460e93a-bbda-4707-8b6c-a5fb5d1c2d80"
RG="rg-incrementa-preprod"
KV="kv-incrementa-preprod"
ACR="acrincrementapreprod"
SERVIDOR="psql-incrementa-preprod"
IMAGEN_ORIGEN="docker.io/library/odoo:19.0"
REPO="odoo"; TAG="19.0"
BASE="odoo_preprod"; ROL="odoo"

RAIZ="$(git rev-parse --show-toplevel)"
CRED="$RAIZ/postgresql-credenciales-preprod.txt"
[ -r "$CRED" ] || { echo "No encuentro $CRED (credenciales del administrador de PostgreSQL)." >&2; exit 1; }
command -v psql >/dev/null || { echo "Falta psql (brew install libpq)." >&2; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
chmod 700 "$TMP"

echo "1/4 Imagen $REPO:$TAG en $ACR"
if az acr repository show-tags --subscription "$SUB" -n "$ACR" --repository "$REPO" -o tsv 2>/dev/null | grep -qx "$TAG"; then
  echo "  Ya está en el ACR."
else
  az acr import --subscription "$SUB" -n "$ACR" --source "$IMAGEN_ORIGEN" --image "$REPO:$TAG" --output none
  echo "  Copiada desde Docker Hub."
fi

echo "2/4 Secretos en $KV"
secreto() {
  if az keyvault secret show --subscription "$SUB" --vault-name "$KV" -n "$1" --query id -o tsv >/dev/null 2>&1; then
    echo "  $1 ya existe: no se toca."
  else
    # 32 letras y números: sin símbolos, para que no rompan odoo.conf.
    openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-32 | tr -d '\n' > "$TMP/valor"
    chmod 600 "$TMP/valor"
    az keyvault secret set --subscription "$SUB" --vault-name "$KV" -n "$1" --file "$TMP/valor" --encoding utf-8 --output none
    echo "  $1 creado."
  fi
}
secreto ODOO-DB-CLAVE
secreto ODOO-ADMIN-CLAVE

echo "3/4 Extensiones permitidas en $SERVIDOR"
ACTUAL="$(az postgres flexible-server parameter show --subscription "$SUB" -g "$RG" -s "$SERVIDOR" -n azure.extensions --query value -o tsv)"
NUEVO="$(printf '%s,PG_TRGM,UNACCENT' "$ACTUAL" | tr '[:lower:]' '[:upper:]' | tr ',' '\n' | sed '/^$/d' | sort -u | paste -sd, -)"
if [ "$(printf '%s' "$ACTUAL" | tr '[:lower:]' '[:upper:]' | tr ',' '\n' | sed '/^$/d' | sort -u | paste -sd, -)" = "$NUEVO" ]; then
  echo "  Ya estaban permitidas: $NUEVO"
else
  echo "  Antes: ${ACTUAL:-(ninguna)}  →  ahora: $NUEVO"
  az postgres flexible-server parameter set --subscription "$SUB" -g "$RG" -s "$SERVIDOR" -n azure.extensions --value "$NUEVO" --output none
fi

echo "4/4 Rol $ROL y base $BASE"
set -a; . "$CRED"; set +a
CLAVE_ODOO="$(az keyvault secret show --subscription "$SUB" --vault-name "$KV" -n ODOO-DB-CLAVE --query value -o tsv)"
export CLAVE_ODOO
# La clave llega a psql por variable de entorno (no aparece en la lista de procesos).
psql -X -q -v ON_ERROR_STOP=1 -v rol="$ROL" -v base="$BASE" -d "$PGDATABASE" <<'SQL'
\set clave `printf '%s' "$CLAVE_ODOO"`
SELECT format('CREATE ROLE %I LOGIN', :'rol') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'rol') \gexec
SELECT format('ALTER ROLE %I PASSWORD %L', :'rol', :'clave') \gexec
-- PG 16: el creador del rol no queda con SET; sin SET no puede crear una base cuyo dueño sea ese rol.
SELECT format('GRANT %I TO %I WITH INHERIT TRUE, SET TRUE', :'rol', current_user) \gexec
SELECT format('CREATE DATABASE %I OWNER %I ENCODING %L LC_COLLATE %L TEMPLATE template0', :'base', :'rol', 'UTF8', 'C')
  WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'base') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'base') \gexec
SQL
# En Azure, el esquema public de una base nueva no queda del dueño de la base: sin esto Odoo
# falla con «permission denied for schema public» al crear su primera tabla.
psql -X -q -v ON_ERROR_STOP=1 -v rol="$ROL" -d "$BASE" <<'SQL'
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
SELECT format('ALTER SCHEMA public OWNER TO %I', :'rol') \gexec
SELECT format('GRANT ALL ON SCHEMA public TO %I', :'rol') \gexec
SQL
echo "  Listo: rol $ROL y base $BASE (con pg_trgm, unaccent y el esquema public a su nombre)."

cat <<'FIN'

Siguiente paso:
  1. En infra/azure/preprod.bicepparam: incluirOdoo = true y odooIpPermitidas = ['<tu IP>/32'].
  2. az deployment group what-if -g rg-incrementa-preprod -f infra/azure/main.bicep -p infra/azure/preprod.bicepparam --parameters imagenBackend=<imagen actual>
  3. Si el what-if se ve bien, lo mismo con «create».
  4. az containerapp job start -g rg-incrementa-preprod -n caj-odoo-init
FIN
