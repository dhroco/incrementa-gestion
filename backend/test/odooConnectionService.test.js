const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createOdooConnectionService } = require('../services/odooConnectionService')
const { createSecretBox } = require('../lib/secretBox')
const { OdooError } = require('../lib/odooClient')

const API_KEY = 'llave-api-plana-9f3a'
const ACTOR = 'profile-1'
const NOW = new Date('2026-03-01T15:00:00.000Z')

function masterKey() {
  return crypto.randomBytes(32).toString('base64')
}

function createMemoryRepo() {
  let row = null
  return {
    async load() {
      return row ? { ...row } : null
    },
    async save(next) {
      if (row) {
        row = { ...row, ...next, id: row.id, created_at: row.created_at }
      } else {
        row = { id: 'odoo-1', ...next }
      }
      return { ...row }
    },
    async saveTestResult(patch) {
      row = { ...row, ...patch }
      return { ...row }
    },
    async setActive(patch) {
      row = { ...row, ...patch }
      return { ...row }
    }
  }
}

function serviceWith(repo, extra = {}) {
  return createOdooConnectionService({
    repo,
    secretBox: createSecretBox({ env: { ODOO_CLAVE_CIFRADO: masterKey() } }),
    environment: 'dev',
    now: () => NOW,
    createClient: () => ({
      async call() {
        return []
      }
    }),
    ...extra
  })
}

function payload(overrides = {}) {
  return {
    base_url: 'https://odoo.example.com/',
    database_name: ' odoo_preprod ',
    login: ' tech ',
    api_key: API_KEY,
    api_key_expires_at: '2026-12-31',
    ...overrides
  }
}

function collectValues(value, acc = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectValues(item, acc)
    return acc
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectValues(item, acc)
    return acc
  }
  acc.push(value)
  return acc
}

function addDays(ymd, days) {
  const [year, month, day] = ymd.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

test('first save stores an inactive connection and the public view hides the key', async () => {
  const repo = createMemoryRepo()
  const service = serviceWith(repo)
  const empty = await service.getConnection()
  assert.equal(empty.data.configured, false)
  assert.equal(empty.data.has_api_key, false)
  assert.equal(empty.data.is_active, false)
  assert.equal(empty.data.encryption_ready, true)

  const result = await service.saveConnection(payload(), ACTOR)
  assert.equal(result.ok, true)
  assert.equal(result.data.configured, true)
  assert.equal(result.data.has_api_key, true)
  assert.equal(result.data.base_url, 'https://odoo.example.com')
  assert.equal(result.data.database_name, 'odoo_preprod')
  assert.equal(result.data.login, 'tech')
  assert.equal(result.data.is_active, false)
  assert.equal(result.data.last_test_at, null)
  assert.equal(result.data.last_test_ok, null)
  assert.equal(result.data.last_test_message, null)
  assert.equal(result.data.api_key_expires_at, '2026-12-31')

  const stored = await repo.load()
  assert.equal(stored.updated_by, ACTOR)
  assert.equal(stored.is_active, false)
  const values = collectValues(result.data)
  assert.equal(values.includes(API_KEY), false)
  assert.equal(values.includes(stored.api_key_encrypted), false)
})

test('the first save requires an API key and stores nothing', async () => {
  const repo = createMemoryRepo()
  const service = serviceWith(repo)
  for (const apiKey of [undefined, '', '   ']) {
    const result = await service.saveConnection(payload({ api_key: apiKey }), ACTOR)
    assert.equal(result.ok, false)
    assert.equal(result.status, 400)
    assert.equal(result.code, 'VALIDATION_ERROR')
    assert.equal(result.message, 'Ingresa la clave de API')
  }
  assert.equal(await repo.load(), null)
})

test('an update without a key keeps the ciphertext', async () => {
  const repo = createMemoryRepo()
  const service = serviceWith(repo)
  await service.saveConnection(payload(), ACTOR)
  const token = (await repo.load()).api_key_encrypted

  const omitted = await service.saveConnection(payload({ api_key: undefined }), ACTOR)
  assert.equal(omitted.ok, true)
  assert.equal((await repo.load()).api_key_encrypted, token)

  const blank = await service.saveConnection(payload({ api_key: '  ' }), ACTOR)
  assert.equal(blank.ok, true)
  assert.equal((await repo.load()).api_key_encrypted, token)
  assert.equal(collectValues(blank.data).includes(token), false)
  assert.equal(collectValues(blank.data).includes(API_KEY), false)
})

test('key_expires_soon follows the Santiago calendar and the injected clock', async () => {
  const now = new Date('2026-07-16T03:00:00.000Z')
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now)
  assert.equal(today, '2026-07-15')

  const repo = createMemoryRepo()
  const service = createOdooConnectionService({
    repo,
    secretBox: createSecretBox({ env: { ODOO_CLAVE_CIFRADO: masterKey() } }),
    environment: 'dev',
    now: () => now,
    createClient: () => ({ async call() { return [] } })
  })

  const soon = await service.saveConnection(payload({ api_key_expires_at: addDays(today, 29) }), ACTOR)
  assert.equal(soon.data.key_expires_soon, true)

  const boundary = await service.saveConnection(
    payload({ api_key: undefined, api_key_expires_at: addDays(today, 30) }),
    ACTOR
  )
  assert.equal(boundary.data.key_expires_soon, true)

  const later = await service.saveConnection(
    payload({ api_key: undefined, api_key_expires_at: addDays(today, 31) }),
    ACTOR
  )
  assert.equal(later.data.key_expires_soon, false)

  const past = await service.saveConnection(
    payload({ api_key: undefined, api_key_expires_at: addDays(today, -1) }),
    ACTOR
  )
  assert.equal(past.data.key_expires_soon, true)
})

test('changing the URL deactivates the connection and clears the test', async () => {
  const repo = createMemoryRepo()
  const service = serviceWith(repo, {
    createClient: () => ({
      async call(model) {
        if (model === 'res.users') return [{ name: 'Ada', company_ids: [] }]
        return []
      }
    })
  })
  await service.saveConnection(payload(), ACTOR)
  const tested = await service.testConnection(ACTOR)
  assert.equal(tested.data.test.ok, true)
  const activated = await service.setActive(true, ACTOR)
  assert.equal(activated.data.is_active, true)

  const changed = await service.saveConnection(
    payload({ base_url: 'https://otro.example.com', api_key: undefined }),
    ACTOR
  )
  assert.equal(changed.ok, true)
  assert.equal(changed.data.base_url, 'https://otro.example.com')
  assert.equal(changed.data.is_active, false)
  assert.equal(changed.data.last_test_at, null)
  assert.equal(changed.data.last_test_ok, null)
  assert.equal(changed.data.last_test_message, null)
  const stored = await repo.load()
  assert.equal(stored.is_active, false)
  assert.equal(stored.last_test_at, null)
  assert.equal(stored.last_test_ok, null)
  assert.equal(stored.last_test_message, null)
})

test('changing only the expiry keeps the active connection and its test', async () => {
  const repo = createMemoryRepo()
  const service = serviceWith(repo, {
    createClient: () => ({
      async call() {
        return [{ name: 'Ada', company_ids: [] }]
      }
    })
  })
  await service.saveConnection(payload(), ACTOR)
  await service.testConnection(ACTOR)
  await service.setActive(true, ACTOR)
  const kept = await service.saveConnection(
    payload({ api_key: undefined, api_key_expires_at: '2027-01-15' }),
    ACTOR
  )
  assert.equal(kept.data.is_active, true)
  assert.equal(kept.data.last_test_ok, true)
  assert.equal(kept.data.api_key_expires_at, '2027-01-15')
})

test('a successful test names the user and the companies', async () => {
  const calls = []
  const repo = createMemoryRepo()
  const service = serviceWith(repo, {
    createClient(opts) {
      assert.equal(opts.baseUrl, 'https://odoo.example.com')
      assert.equal(opts.database, 'odoo_preprod')
      assert.equal(opts.apiKey, API_KEY)
      return {
        async call(model, method, body) {
          calls.push({ model, method, body })
          if (model === 'res.users') return [{ name: 'Ada', company_ids: [3, 4] }]
          return [{ name: 'Incrementa' }, { name: 'Filial' }]
        }
      }
    }
  })
  await service.saveConnection(payload(), ACTOR)
  const result = await service.testConnection(ACTOR)
  assert.equal(result.ok, true)
  assert.equal(result.data.test.ok, true)
  assert.equal(result.data.test.message, 'Conexión correcta: usuario Ada; compañías: Incrementa, Filial')
  assert.equal(result.data.last_test_ok, true)
  assert.equal(result.data.last_test_message, result.data.test.message)
  assert.equal(result.data.last_test_at, NOW.toISOString())
  assert.deepEqual(calls, [
    {
      model: 'res.users',
      method: 'search_read',
      body: {
        domain: [['login', '=', 'tech']],
        fields: ['name', 'company_ids'],
        limit: 1
      }
    },
    {
      model: 'res.company',
      method: 'read',
      body: { ids: [3, 4], fields: ['name'] }
    }
  ])
  assert.equal(result.data.test.message.includes(API_KEY), false)
  const stored = await repo.load()
  assert.equal(stored.last_test_ok, true)
  assert.equal(stored.last_test_message.includes(API_KEY), false)
  assert.equal(stored.last_test_message.includes(stored.api_key_encrypted), false)
})

test('an unknown user and an auth failure are recorded without the API key', async () => {
  const repo = createMemoryRepo()
  const missing = serviceWith(repo, {
    createClient: () => ({
      async call() {
        return []
      }
    })
  })
  await missing.saveConnection(payload(), ACTOR)
  const unknown = await missing.testConnection(ACTOR)
  assert.equal(unknown.ok, true)
  assert.equal(unknown.data.test.ok, false)
  assert.equal(unknown.data.test.message, 'El usuario no existe en Odoo')
  assert.equal(unknown.data.last_test_ok, false)
  assert.equal(unknown.data.last_test_message, 'El usuario no existe en Odoo')
  assert.equal(unknown.data.last_test_message.includes(API_KEY), false)

  const deniedRepo = createMemoryRepo()
  const denied = serviceWith(deniedRepo, {
    createClient: () => ({
      async call() {
        throw new OdooError('La clave de API o el usuario no son válidos', {
          code: 'ODOO_AUTH',
          status: 401
        })
      }
    })
  })
  await denied.saveConnection(payload(), ACTOR)
  const auth = await denied.testConnection(ACTOR)
  assert.equal(auth.ok, true)
  assert.equal(auth.data.test.ok, false)
  assert.equal(auth.data.test.message, 'La clave de API o el usuario no son válidos')
  assert.equal(auth.data.last_test_message, 'La clave de API o el usuario no son válidos')
  assert.equal(auth.data.last_test_message.includes(API_KEY), false)
  assert.equal((await deniedRepo.load()).last_test_ok, false)
})

test('testing with no row is a conflict', async () => {
  const service = serviceWith(createMemoryRepo())
  const result = await service.testConnection(ACTOR)
  assert.equal(result.ok, false)
  assert.equal(result.status, 409)
  assert.equal(result.code, 'ODOO_NOT_CONFIGURED')
  assert.equal(result.message, 'Configura la conexión antes de probarla')
})

test('activation requires a successful test, then deactivation is allowed', async () => {
  const repo = createMemoryRepo()
  let clients = 0
  const service = serviceWith(repo, {
    createClient() {
      clients += 1
      return {
        async call() {
          return [{ name: 'Ada', company_ids: [] }]
        }
      }
    }
  })
  await service.saveConnection(payload(), ACTOR)
  const blocked = await service.setActive(true, ACTOR)
  assert.equal(blocked.ok, false)
  assert.equal(blocked.status, 409)
  assert.equal(blocked.code, 'ODOO_TEST_REQUIRED')
  assert.equal(blocked.message, 'Prueba la conexión antes de activarla')

  await service.testConnection(ACTOR)
  const activated = await service.setActive(true, ACTOR)
  assert.equal(activated.ok, true)
  assert.equal(activated.data.is_active, true)
  const client = await service.getActiveClient()
  assert.equal(typeof client.call, 'function')
  assert.equal(clients >= 2, true)

  const deactivated = await service.setActive(false, ACTOR)
  assert.equal(deactivated.ok, true)
  assert.equal(deactivated.data.is_active, false)
  const callsAfter = clients
  await assert.rejects(
    () => service.getActiveClient(),
    (err) => {
      assert.ok(err instanceof OdooError)
      assert.equal(err.code, 'ODOO_NOT_ACTIVE')
      assert.equal(err.status, null)
      assert.equal(err.message, 'La integración con Odoo está desactivada')
      return true
    }
  )
  assert.equal(clients, callsAfter)
})

test('getActiveClient refuses a missing connection', async () => {
  const service = serviceWith(createMemoryRepo())
  await assert.rejects(
    () => service.getActiveClient(),
    (err) => {
      assert.equal(err.code, 'ODOO_NOT_ACTIVE')
      assert.equal(err.message, 'La integración con Odoo está desactivada')
      return true
    }
  )
})

test('save does not write when encryption is not ready', async () => {
  const repo = createMemoryRepo()
  let writes = 0
  const guarded = {
    load: () => repo.load(),
    save: async (row) => {
      writes += 1
      return repo.save(row)
    },
    saveTestResult: (patch) => repo.saveTestResult(patch),
    setActive: (patch) => repo.setActive(patch)
  }
  const service = createOdooConnectionService({
    repo: guarded,
    secretBox: createSecretBox({ env: {} }),
    environment: 'dev',
    now: () => NOW
  })
  const result = await service.saveConnection(payload(), ACTOR)
  assert.equal(result.ok, false)
  assert.equal(result.status, 503)
  assert.equal(result.code, 'ODOO_ENCRYPTION_NOT_CONFIGURED')
  assert.equal(result.message, 'Falta la clave de cifrado en el servidor')
  assert.equal(writes, 0)
  assert.equal(await repo.load(), null)
  const view = await service.getConnection()
  assert.equal(view.data.encryption_ready, false)
})

test('a trailing newline on the API key is stored trimmed', async () => {
  const repo = createMemoryRepo()
  const box = createSecretBox({ env: { ODOO_CLAVE_CIFRADO: masterKey() } })
  const service = createOdooConnectionService({
    repo,
    secretBox: box,
    environment: 'dev',
    now: () => NOW
  })
  const result = await service.saveConnection(payload({ api_key: `${API_KEY}\n` }), ACTOR)
  assert.equal(result.ok, true)
  const stored = await repo.load()
  assert.equal(box.decrypt(stored.api_key_encrypted), API_KEY)
})

test('an API key with an internal space is rejected', async () => {
  const repo = createMemoryRepo()
  const service = serviceWith(repo)
  const result = await service.saveConnection(payload({ api_key: 'llave con espacio' }), ACTOR)
  assert.equal(result.ok, false)
  assert.equal(result.status, 400)
  assert.equal(result.code, 'VALIDATION_ERROR')
  assert.equal(result.message, 'La clave de API no es válida')
  assert.equal(await repo.load(), null)
})

test('a database name with a space or a newline is rejected', async () => {
  const repo = createMemoryRepo()
  const service = serviceWith(repo)
  for (const databaseName of ['odoo preprod', 'odoo\npreprod']) {
    const result = await service.saveConnection(payload({ database_name: databaseName }), ACTOR)
    assert.equal(result.ok, false)
    assert.equal(result.status, 400)
    assert.equal(result.code, 'VALIDATION_ERROR')
    assert.equal(result.message, 'El nombre de la base no es válido')
  }
  assert.equal(await repo.load(), null)
})

test('a malformed previous encryption key answers 503 and stores nothing', async () => {
  const repo = createMemoryRepo()
  const service = createOdooConnectionService({
    repo,
    secretBox: createSecretBox({
      env: {
        ODOO_CLAVE_CIFRADO: masterKey(),
        ODOO_CLAVE_CIFRADO_ANTERIOR: Buffer.from('corta').toString('base64')
      }
    }),
    environment: 'dev',
    now: () => NOW
  })
  const result = await service.saveConnection(payload(), ACTOR)
  assert.equal(result.ok, false)
  assert.equal(result.status, 503)
  assert.equal(result.code, 'ODOO_ENCRYPTION_NOT_CONFIGURED')
  assert.equal(result.message, 'Falta la clave de cifrado en el servidor')
  assert.equal(await repo.load(), null)
})
