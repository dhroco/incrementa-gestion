const BLOCKED_HOST = 'metadata.google.internal'

class OdooError extends Error {
  /**
   * @param {string} message
   * @param {{ code: string, status?: number | null, odooName?: string | null, odooMessage?: string | null }} opts
   */
  constructor(message, opts) {
    super(message)
    this.name = 'OdooError'
    this.code = opts.code
    this.status = opts.status ?? null
    this.odooName = opts.odooName ?? null
    this.odooMessage = opts.odooMessage ?? null
  }
}

function failUrl(message) {
  return { ok: false, message }
}

function validateOdooBaseUrl(url, { environment } = {}) {
  if (typeof url !== 'string' || url.trim() === '') {
    return failUrl('Ingresa la URL de Odoo')
  }

  let parsed
  try {
    parsed = new URL(url.trim())
  } catch {
    return failUrl('La URL de Odoo no es válida')
  }

  if (parsed.username || parsed.password) {
    return failUrl('La URL no debe incluir usuario ni contraseña')
  }
  if (parsed.search || parsed.hash) {
    return failUrl('La URL no debe incluir parámetros ni fragmento')
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return failUrl('La URL no debe incluir una ruta')
  }

  const host = parsed.hostname.toLowerCase()
  if (host === BLOCKED_HOST || host.startsWith('169.254.')) {
    return failUrl('La URL apunta a un destino no permitido')
  }

  if (parsed.protocol === 'http:') {
    if (environment === 'prod') {
      return failUrl('En producción la URL debe ser https')
    }
  } else if (parsed.protocol !== 'https:') {
    return failUrl('La URL de Odoo no es válida')
  }

  return { ok: true, value: parsed.origin }
}

function stripSecret(value, apiKey) {
  if (typeof value !== 'string') return null
  const stripped = apiKey ? value.split(apiKey).join('') : value
  return stripped
}

function clipMessage(value) {
  if (value == null || value === '') return null
  return value.length > 500 ? value.slice(0, 500) : value
}

function createOdooClient({
  baseUrl,
  database,
  apiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000
} = {}) {
  function makeError(message, opts) {
    const odooName = stripSecret(opts.odooName, apiKey)
    const odooMessage = clipMessage(stripSecret(opts.odooMessage, apiKey))
    const cleanName = odooName === '' ? null : odooName
    const cleanMessage = odooMessage === '' ? null : odooMessage
    let text = stripSecret(message, apiKey) || ''
    if (cleanName == null && cleanMessage == null && opts.code === 'ODOO_API_ERROR') {
      text = 'Odoo rechazó la operación'
    } else if (opts.code === 'ODOO_API_ERROR' && cleanName && cleanMessage) {
      text = `Odoo respondió con error (${cleanName}): ${cleanMessage}`
    } else if (opts.code === 'ODOO_API_ERROR') {
      text = 'Odoo rechazó la operación'
    }
    if (!text) text = 'Odoo rechazó la operación'
    return new OdooError(text, {
      code: opts.code,
      status: opts.status ?? null,
      odooName: cleanName,
      odooMessage: cleanMessage
    })
  }

  async function readBody(response) {
    try {
      const text = await response.text()
      if (text == null || text === '') return { parsed: false, value: null }
      return { parsed: true, value: JSON.parse(text) }
    } catch {
      return { parsed: false, value: null }
    }
  }

  async function call(model, method, body = {}) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response
    try {
      try {
        response = await fetchImpl(`${baseUrl}/json/2/${model}/${method}`, {
          method: 'POST',
          redirect: 'error',
          headers: {
            Authorization: `bearer ${apiKey}`,
            'X-Odoo-Database': database,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body ?? {}),
          signal: controller.signal
        })
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          throw makeError('Odoo no respondió a tiempo', { code: 'ODOO_TIMEOUT', status: null })
        }
        throw makeError('No se pudo conectar con Odoo', { code: 'ODOO_UNREACHABLE', status: null })
      }

      const status = response?.status
      if (status === 401 || status === 403) {
        throw makeError('La clave de API o el usuario no son válidos', {
          code: 'ODOO_AUTH',
          status
        })
      }
      if (status === 404) {
        throw makeError('La URL o la base de datos no son correctas', {
          code: 'ODOO_NOT_FOUND',
          status
        })
      }

      const payload = await readBody(response)
      if (!payload.parsed) {
        throw makeError('Odoo devolvió una respuesta que no es JSON', {
          code: 'ODOO_BAD_RESPONSE',
          status: status ?? null
        })
      }

      if (typeof status === 'number' && status >= 400) {
        const record = payload.value && typeof payload.value === 'object' ? payload.value : {}
        const name = typeof record.name === 'string' ? record.name : null
        const message = typeof record.message === 'string' ? record.message : null
        throw makeError('Odoo rechazó la operación', {
          code: 'ODOO_API_ERROR',
          status,
          odooName: name,
          odooMessage: message
        })
      }

      if (typeof status === 'number' && status >= 200 && status < 300) {
        return payload.value
      }

      throw makeError('Odoo devolvió una respuesta que no es JSON', {
        code: 'ODOO_BAD_RESPONSE',
        status: status ?? null
      })
    } finally {
      clearTimeout(timer)
    }
  }

  return { call }
}

module.exports = {
  OdooError,
  validateOdooBaseUrl,
  createOdooClient
}
