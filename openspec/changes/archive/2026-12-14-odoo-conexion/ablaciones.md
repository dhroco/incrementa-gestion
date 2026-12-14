# Ablaciones

Corridas sin IA por agent-orchestrator el 2026-12-14T16:26:52.223Z.

- ! **odoo-conexion.ablaciones/catalogo-permisos-contract-sign** · prueba-mal-elegida: la prueba elegida no la caza, pero la compuerta completa sí: la prueba estaba mal elegida; no se manda a reparar
- ✓ **ablaciones-revisor/repo-credentials-match** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/repo-expected-required** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/repo-activate-needs-test** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/repo-preserve-status-on-expiry-only** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/service-detect-credentials-changed** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/service-activate-detect-conflict** · cazada: la prueba se puso en rojo
- ✗ **ablaciones-revisor/asymd-timezone** · sobrevive (borde): la prueba siguió en verde con «backend/services/odooConnectionService.js» ablacionado: falta una prueba que mida esto (asYmd usa hora local de la máquina en vez de UTC; sin esto, fechas de vencimiento usan UTC y causan desfase en Chile)
- ! **ablaciones-revisor/api-key-no-encrypt** · no-aplica: el texto de «buscar» ("const ciphertext = apiKey ? secretBox.encrypt(apiKey) : existing.api_key_encrypt") aparece 0 veces en backend/services/odooConnectionService.js; tiene que aparecer exactamente 1
- ✓ **ablaciones-revisor/http-no-validation-prod** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/activate-no-test-required** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/credentials-change-keeps-active** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/credentials-change-keeps-test** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/strip-secret-no-redaction** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/redirect-no-error** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/database-name-no-pattern** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/api-key-no-pattern** · cazada: la prueba se puso en rojo
- ✓ **ablaciones-revisor/encryption-error-not-caught** · cazada: la prueba se puso en rojo
