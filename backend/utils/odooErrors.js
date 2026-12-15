const { OdooError } = require('../lib/odooClient')

/**
 * Traduce un OdooError a la respuesta de la API.
 * El traceback (`debug`) no se reenvía.
 * Si el error no es de Odoo, devuelve null y el llamador lo trata aparte.
 */
function translateOdooError(err) {
  if (!(err instanceof OdooError)) return null
  if (err.code === 'ODOO_NOT_ACTIVE') {
    return { ok: false, status: 409, code: 'ODOO_NOT_ACTIVE', message: err.message }
  }
  return { ok: false, status: 502, code: err.code, message: err.message }
}

module.exports = { translateOdooError }
