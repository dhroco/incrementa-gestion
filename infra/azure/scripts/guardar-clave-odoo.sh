#!/usr/bin/env bash
# Prueba la clave de API del usuario técnico de Odoo (integracion-gestion) contra la API JSON-2
# y, si responde bien, la guarda en el Key Vault de pre-prod como ODOO-API-KEY.
# Pide la clave mostrándola al escribir (no queda en el historial de la terminal).
#
#   ./infra/azure/scripts/guardar-clave-odoo.sh
set -euo pipefail

SUB="8460e93a-bbda-4707-8b6c-a5fb5d1c2d80"
KV="kv-incrementa-preprod"
URL="https://ca-odoo-preprod.salmonrock-e249749e.brazilsouth.azurecontainerapps.io"
BASE="odoo_preprod"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
chmod 700 "$TMP"

read -rp "Clave de API de Odoo (integracion-gestion): " CLAVE
[ -n "$CLAVE" ] || { echo "La clave está vacía." >&2; exit 1; }

# La clave va en un archivo de configuración de curl (no aparece en la lista de procesos).
printf 'header = "Authorization: bearer %s"\nheader = "X-Odoo-Database: %s"\nheader = "Content-Type: application/json"\n' "$CLAVE" "$BASE" > "$TMP/curl.cfg"
chmod 600 "$TMP/curl.cfg"

probar() {  # modelo, método, cuerpo JSON
  local http
  http="$(curl -sS -o "$TMP/resp.json" -w '%{http_code}' -K "$TMP/curl.cfg" -X POST "$URL/json/2/$1/$2" --data "$3")"
  if [ "$http" != "200" ]; then
    echo "  $1.$2 → HTTP $http" >&2; head -c 600 "$TMP/resp.json" >&2; echo >&2; return 1
  fi
  echo "  $1.$2 → $(cat "$TMP/resp.json")"
}

echo "Probando la API JSON-2 en $URL"
probar res.partner search_count '{"domain": []}'
probar purchase.order search_count '{"domain": []}'
probar res.users search_read '{"domain": [["login", "=", "integracion-gestion@incrementa.la"]], "fields": ["name", "login"]}'

printf '%s' "$CLAVE" > "$TMP/clave"; chmod 600 "$TMP/clave"
az keyvault secret set --subscription "$SUB" --vault-name "$KV" -n ODOO-API-KEY --file "$TMP/clave" --encoding utf-8 --output none
echo "Listo: la API respondió y la clave quedó en $KV como ODOO-API-KEY."
