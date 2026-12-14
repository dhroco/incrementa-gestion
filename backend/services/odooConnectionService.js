const { createOdooClient, OdooError, validateOdooBaseUrl } = require('../lib/odooClient')

const SANTIAGO = 'America/Santiago'
const API_KEY_PATTERN = /^[\x21-\x7E]+$/
const DATABASE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

function validation(message) {
  return { ok: false, status: 400, code: 'VALIDATION_ERROR', message }
}

function encryptionNotConfigured() {
  return {
    ok: false,
    status: 503,
    code: 'ODOO_ENCRYPTION_NOT_CONFIGURED',
    message: 'Falta la clave de cifrado en el servidor'
  }
}

function notConfigured() {
  return {
    ok: false,
    status: 409,
    code: 'ODOO_NOT_CONFIGURED',
    message: 'Configura la conexión antes de probarla'
  }
}

function trimmedText(value) {
  if (typeof value !== 'string') return ''
  return value.trim()
}

function parseExpiry(value) {
  if (value == null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false }
  const trimmed = value.trim()
  if (trimmed === '') return { ok: true, value: null }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return { ok: false }
  const [year, month, day] = trimmed.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return { ok: false }
  }
  return { ok: true, value: trimmed }
}

function santiagoYmd(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SANTIAGO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date)
}

function calendarDaysUntil(expiryYmd, now) {
  const today = santiagoYmd(now)
  const [y1, m1, d1] = today.split('-').map(Number)
  const [y2, m2, d2] = expiryYmd.split('-').map(Number)
  const start = Date.UTC(y1, m1 - 1, d1)
  const end = Date.UTC(y2, m2 - 1, d2)
  return Math.round((end - start) / 86400000)
}

function asYmd(value) {
  if (value == null || value === '') return null
  if (typeof value === 'string') {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value)
    return match ? match[1] : null
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear()
    const month = String(value.getMonth() + 1).padStart(2, '0')
    const day = String(value.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }
  return null
}

function asIso(value) {
  if (value == null || value === '') return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function asBoolOrNull(value) {
  if (value === true || value === false) return value
  return null
}

function companyNames(records) {
  if (!Array.isArray(records)) return []
  return records
    .map((record) => (record && typeof record.name === 'string' ? record.name.trim() : ''))
    .filter((name) => name !== '')
}

function successMessage(userName, names) {
  const companies = names.length > 0 ? names.join(', ') : 'ninguna'
  return `Conexión correcta: usuario ${userName}; compañías: ${companies}`
}

function failureMessage(err) {
  if (err instanceof OdooError && typeof err.message === 'string' && err.message) return err.message
  if (
    err &&
    typeof err.code === 'string' &&
    err.code.startsWith('SECRET_') &&
    typeof err.message === 'string' &&
    err.message
  ) {
    return err.message
  }
  return 'No se pudo conectar con Odoo'
}

function redact(message, secrets) {
  let out = typeof message === 'string' ? message : ''
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) out = out.split(secret).join('')
  }
  return out
}

function createOdooConnectionService({
  repo,
  secretBox,
  createClient = createOdooClient,
  environment,
  now = () => new Date()
}) {
  function toPublicView(row) {
    const encryptionReady = secretBox.isConfigured()
    if (!row) {
      return {
        configured: false,
        base_url: null,
        database_name: null,
        login: null,
        has_api_key: false,
        api_key_expires_at: null,
        key_expires_soon: false,
        is_active: false,
        last_test_at: null,
        last_test_ok: null,
        last_test_message: null,
        encryption_ready: encryptionReady
      }
    }

    const expiry = asYmd(row.api_key_expires_at)
    const daysLeft = expiry ? calendarDaysUntil(expiry, now()) : null
    return {
      configured: true,
      base_url: row.base_url ?? null,
      database_name: row.database_name ?? null,
      login: row.login ?? null,
      has_api_key: typeof row.api_key_encrypted === 'string' && row.api_key_encrypted.length > 0,
      api_key_expires_at: expiry,
      key_expires_soon: daysLeft != null && daysLeft <= 30,
      is_active: row.is_active === true,
      last_test_at: asIso(row.last_test_at),
      last_test_ok: asBoolOrNull(row.last_test_ok),
      last_test_message: typeof row.last_test_message === 'string' ? row.last_test_message : null,
      encryption_ready: encryptionReady
    }
  }

  function buildClient(row) {
    const apiKey = secretBox.decrypt(row.api_key_encrypted)
    return createClient({
      baseUrl: row.base_url,
      database: row.database_name,
      apiKey
    })
  }

  async function getConnection() {
    const row = await repo.load()
    return { ok: true, data: toPublicView(row) }
  }

  async function saveConnection(input, actorUserProfileId) {
    if (!secretBox.isConfigured()) return encryptionNotConfigured()

    const body = input && typeof input === 'object' ? input : {}
    const urlResult = validateOdooBaseUrl(body.base_url, { environment })
    if (!urlResult.ok) return validation(urlResult.message)

    const databaseName = trimmedText(body.database_name)
    if (!databaseName) return validation('Ingresa el nombre de la base')
    if (!DATABASE_NAME_PATTERN.test(databaseName)) {
      return validation('El nombre de la base no es válido')
    }

    const login = trimmedText(body.login)
    if (!login) return validation('Ingresa el usuario')

    const expiry = parseExpiry(body.api_key_expires_at)
    if (!expiry.ok) return validation('La fecha de vencimiento no es válida')

    const apiKey = trimmedText(body.api_key)
    const existing = await repo.load()
    if (!existing && !apiKey) return validation('Ingresa la clave de API')
    if (apiKey && !API_KEY_PATTERN.test(apiKey)) {
      return validation('La clave de API no es válida')
    }

    let ciphertext = existing ? existing.api_key_encrypted : null
    if (apiKey) {
      try {
        ciphertext = secretBox.encrypt(apiKey)
      } catch (err) {
        if (err && typeof err.code === 'string' && err.code.startsWith('SECRET_KEY_')) {
          return encryptionNotConfigured()
        }
        throw err
      }
    }
    const credentialsChanged =
      !existing ||
      existing.base_url !== urlResult.value ||
      existing.database_name !== databaseName ||
      existing.login !== login ||
      apiKey !== ''

    const timestamp = now()
    const saved = await repo.save({
      singleton: true,
      base_url: urlResult.value,
      database_name: databaseName,
      login,
      api_key_encrypted: ciphertext,
      api_key_expires_at: expiry.value,
      ...(credentialsChanged
        ? {
            is_active: false,
            last_test_at: null,
            last_test_ok: null,
            last_test_message: null
          }
        : {}),
      updated_at: timestamp,
      updated_by: actorUserProfileId ?? null,
      created_at: existing?.created_at ?? timestamp
    })

    return { ok: true, data: toPublicView(saved) }
  }

  async function testConnection(actorUserProfileId) {
    const row = await repo.load()
    if (!row) return notConfigured()

    const timestamp = now()
    let testOk = false
    let message = 'No se pudo conectar con Odoo'
    let plaintext = null
    try {
      plaintext = secretBox.decrypt(row.api_key_encrypted)
      const client = buildClient(row)
      const users = await client.call('res.users', 'search_read', {
        domain: [['login', '=', row.login]],
        fields: ['name', 'company_ids'],
        limit: 1
      })
      const user = Array.isArray(users) ? users[0] : null
      const userName = user && typeof user.name === 'string' ? user.name.trim() : ''
      if (!userName) {
        message = 'El usuario no existe en Odoo'
      } else {
        const ids = Array.isArray(user.company_ids) ? user.company_ids : []
        let names = []
        if (ids.length > 0) {
          const companies = await client.call('res.company', 'read', {
            ids,
            fields: ['name']
          })
          names = companyNames(companies)
        }
        testOk = true
        message = successMessage(userName, names)
      }
    } catch (err) {
      testOk = false
      message = failureMessage(err)
    }

    message = redact(message, [plaintext, row.api_key_encrypted])
    const saved = await repo.saveTestResult(
      {
        last_test_at: timestamp,
        last_test_ok: testOk,
        last_test_message: message,
        updated_at: timestamp,
        updated_by: actorUserProfileId ?? null
      },
      {
        base_url: row.base_url,
        database_name: row.database_name,
        login: row.login,
        api_key_encrypted: row.api_key_encrypted
      }
    )
    if (!saved) {
      const current = await repo.load()
      return {
        ok: true,
        data: {
          ...toPublicView(current),
          test: { ok: false, message: 'La conexión cambió durante la prueba' }
        }
      }
    }

    return {
      ok: true,
      data: {
        ...toPublicView(saved),
        test: { ok: testOk, message }
      }
    }
  }

  async function setActive(active, actorUserProfileId) {
    if (typeof active !== 'boolean') return validation('Indica si la conexión queda activa')
    const row = await repo.load()
    if (!row) return notConfigured()
    if (active === true && row.last_test_ok !== true) {
      return {
        ok: false,
        status: 409,
        code: 'ODOO_TEST_REQUIRED',
        message: 'Prueba la conexión antes de activarla'
      }
    }

    const timestamp = now()
    const saved = await repo.setActive({
      is_active: active,
      updated_at: timestamp,
      updated_by: actorUserProfileId ?? null
    })
    if (!saved) {
      if (active === true) {
        return {
          ok: false,
          status: 409,
          code: 'ODOO_TEST_REQUIRED',
          message: 'Prueba la conexión antes de activarla'
        }
      }
      return notConfigured()
    }
    return { ok: true, data: toPublicView(saved) }
  }

  async function getActiveClient() {
    const row = await repo.load()
    if (!row || row.is_active !== true) {
      throw new OdooError('La integración con Odoo está desactivada', {
        code: 'ODOO_NOT_ACTIVE',
        status: null
      })
    }
    return buildClient(row)
  }

  return {
    getConnection,
    saveConnection,
    testConnection,
    setActive,
    getActiveClient
  }
}

module.exports = { createOdooConnectionService }
