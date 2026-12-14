#!/usr/bin/env bash
# Genera la clave maestra con la que el backend cifra la clave de API de Odoo (AES-256-GCM, 32 bytes en base64)
# y la guarda en el Key Vault del entorno como ODOO-CLAVE-CIFRADO. La clave NUNCA se muestra ni queda en el historial.
# Si el secreto ya existe, se NIEGA a sobrescribirlo: reemplazarlo dejaría ilegibles las claves ya cifradas en la
# base. (Para rotarla hay otro procedimiento, con ODOO_CLAVE_CIFRADO_ANTERIOR; no se hace con este script.)
# Usa la suscripción de cada entorno de forma explícita: no cambia la suscripción activa de az.
#
#   ./infra/azure/scripts/cargar-clave-cifrado-odoo.sh preprod
#   ./infra/azure/scripts/cargar-clave-cifrado-odoo.sh prod
#
# Después: poner `usarClaveOdoo = true` en el .bicepparam del entorno y aplicar la infraestructura.
set -euo pipefail

ENTORNO="${1:?Falta el entorno. Ejemplo: ./infra/azure/scripts/cargar-clave-cifrado-odoo.sh preprod}"
case "$ENTORNO" in
  prod)    SUB="2fdd7c0a-664d-46ea-863d-73f96627f217" ;;
  preprod) SUB="8460e93a-bbda-4707-8b6c-a5fb5d1c2d80" ;;
  *) echo "Entorno desconocido: $ENTORNO (prod o preprod)." >&2; exit 1 ;;
esac
KV="kv-incrementa-$ENTORNO"
NOMBRE="ODOO-CLAVE-CIFRADO"

if az keyvault secret show --subscription "$SUB" --vault-name "$KV" -n "$NOMBRE" --query id -o tsv >/dev/null 2>&1; then
  echo "$NOMBRE ya existe en $KV: no se sobrescribe (dejaría ilegibles las claves de Odoo ya cifradas)." >&2
  exit 1
fi

umask 077
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
chmod 700 "$TMP"

openssl rand -base64 32 | tr -d '\n' > "$TMP/clave"
# 32 bytes en base64 = 44 caracteres; se comprueba sin mostrar el valor.
[ "$(base64 -d < "$TMP/clave" 2>/dev/null | wc -c | tr -d ' ')" = "32" ] \
  || { echo "No se pudo generar una clave de 32 bytes." >&2; exit 1; }

guardar() {
  # El permiso de Key Vault recién asignado puede tardar unos minutos en propagarse: se reintenta.
  for intento in 1 2 3 4 5 6; do
    if az keyvault secret set --subscription "$SUB" --vault-name "$KV" -n "$NOMBRE" --file "$TMP/clave" --encoding utf-8 --output none 2>"$TMP/error"; then
      echo "Clave guardada en $KV ($NOMBRE)."; return 0
    fi
    echo "  Intento $intento: Key Vault todavía no acepta. Reintento en 30 s…"; sleep 30
  done
  cat "$TMP/error" >&2; return 1
}
guardar
echo "Siguiente paso: usarClaveOdoo = true en $ENTORNO.bicepparam y aplicar la infraestructura."
