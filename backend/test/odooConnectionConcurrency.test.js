const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createOdooConnectionService } = require('../services/odooConnectionService')
const { createOdooConnectionRepository } = require('../services/odooConnectionRepository')
const { createSecretBox } = require('../lib/secretBox')

const API_KEY = 'llave-api-plana-9f3a'
const OTHER_KEY = 'otra-clave-distinta'
const ACTOR = 'profile-1'
const NOW = new Date('2026-03-01T15:00:00.000Z')

function masterKey() {
  return crypto.randomBytes(32).toString('base64')
}

function sameCredentials(row, expected) {
  return (
    !!expected &&
    row.base_url === expected.base_url &&
    row.database_name === expected.database_name &&
    row.login === expected.login &&
    row.api_key_encrypted === expected.api_key_encrypted
  )
}

function createRacingRepo() {
  let row = null
  let onLoad = null
  return {
    armLoad(fn) {
      onLoad = fn
    },
    async load() {
      const snapshot = row ? { ...row } : null
      const pending = onLoad
      onLoad = null
      if (pending) await pending()
      return snapshot
    },
    async save(next) {
      if (row) {
        row = { ...row, ...next, id: row.id, created_at: row.created_at }
      } else {
        row = {
          id: 'odoo-1',
          is_active: false,
          last_test_at: null,
          last_test_ok: null,
          last_test_message: null,
          ...next
        }
      }
      return { ...row }
    },
    async saveTestResult(patch, expected) {
      if (!row || !sameCredentials(row, expected)) return null
      row = {
        ...row,
        last_test_at: patch.last_test_at ?? null,
        last_test_ok: patch.last_test_ok ?? null,
        last_test_message: patch.last_test_message ?? null,
        updated_at: patch.updated_at,
        updated_by: patch.updated_by ?? null
      }
      return { ...row }
    },
    async setActive(patch) {
      if (!row) return null
      if (patch.is_active === true && row.last_test_ok !== true) return null
      row = {
        ...row,
        is_active: patch.is_active === true,
        updated_at: patch.updated_at,
        updated_by: patch.updated_by ?? null
      }
      return { ...row }
    }
  }
}

function createKnexDouble(resultRows = []) {
  const calls = []
  function knex(table) {
    const call = {
      table,
      wheres: [],
      insert: null,
      conflict: null,
      merge: null,
      update: null
    }
    calls.push(call)
    const builder = {
      where(condition) {
        call.wheres.push(condition)
        return builder
      },
      first() {
        return Promise.resolve(null)
      },
      insert(next) {
        call.insert = next
        return builder
      },
      onConflict(column) {
        call.conflict = column
        return builder
      },
      merge(next) {
        call.merge = next
        return builder
      },
      update(patch) {
        call.update = patch
        return builder
      },
      returning() {
        return Promise.resolve(resultRows)
      }
    }
    return builder
  }
  return { knex, calls }
}

function serviceWith(repo, extra = {}) {
  return createOdooConnectionService({
    repo,
    secretBox: createSecretBox({ env: { ODOO_CLAVE_CIFRADO: masterKey() } }),
    environment: 'dev',
    now: () => NOW,
    createClient: () => ({
      async call() {
        return [{ name: 'Ada', company_ids: [] }]
      }
    }),
    ...extra
  })
}

function payload(overrides = {}) {
  return {
    base_url: 'https://odoo.example.com/',
    database_name: 'odoo_preprod',
    login: 'tech',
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

test('a stable test is recorded when the credentials do not change', async () => {
  const repo = createRacingRepo()
  const service = serviceWith(repo)
  await service.saveConnection(payload(), ACTOR)
  const tested = await service.testConnection(ACTOR)
  assert.equal(tested.data.test.ok, true)
  assert.equal(tested.data.last_test_ok, true)
  const activated = await service.setActive(true, ACTOR)
  assert.equal(activated.ok, true)
  assert.equal(activated.data.is_active, true)
})

test('a save during the Odoo call does not mark the new credentials as tested', async () => {
  const repo = createRacingRepo()
  const service = serviceWith(repo, {
    createClient: () => ({
      async call() {
        await service.saveConnection(
          payload({ base_url: 'https://otro.example.com', api_key: OTHER_KEY }),
          ACTOR
        )
        return [{ name: 'Ada', company_ids: [] }]
      }
    })
  })
  await service.saveConnection(payload(), ACTOR)
  const tested = await service.testConnection(ACTOR)
  assert.equal(tested.ok, true)
  assert.equal(tested.data.test.ok, false)
  assert.equal(tested.data.test.message, 'La conexión cambió durante la prueba')
  assert.equal(tested.data.base_url, 'https://otro.example.com')
  assert.equal(tested.data.last_test_ok, null)
  assert.equal(tested.data.last_test_at, null)
  assert.equal(tested.data.is_active, false)
  const values = collectValues(tested.data)
  assert.equal(values.includes(API_KEY), false)
  assert.equal(values.includes(OTHER_KEY), false)

  const stored = await repo.load()
  assert.equal(stored.last_test_ok, null)
  assert.equal(stored.base_url, 'https://otro.example.com')
  assert.equal(stored.is_active, false)

  const blocked = await service.setActive(true, ACTOR)
  assert.equal(blocked.ok, false)
  assert.equal(blocked.status, 409)
  assert.equal(blocked.code, 'ODOO_TEST_REQUIRED')
  assert.equal((await repo.load()).is_active, false)
})

test('an expiry-only save does not restore activity cleared during the read', async () => {
  const repo = createRacingRepo()
  const service = serviceWith(repo)
  await service.saveConnection(payload(), ACTOR)
  await service.testConnection(ACTOR)
  await service.setActive(true, ACTOR)

  repo.armLoad(() => service.setActive(false, ACTOR))
  const saved = await service.saveConnection(
    payload({ api_key: undefined, api_key_expires_at: '2027-06-01' }),
    ACTOR
  )
  assert.equal(saved.ok, true)
  assert.equal(saved.data.api_key_expires_at, '2027-06-01')
  assert.equal(saved.data.is_active, false)
  assert.equal(saved.data.last_test_ok, true)
  const stored = await repo.load()
  assert.equal(stored.is_active, false)
  assert.equal(stored.last_test_ok, true)
  assert.equal(stored.api_key_expires_at, '2027-06-01')
})

test('activation does not commit credentials saved while the check was in flight', async () => {
  const repo = createRacingRepo()
  const service = serviceWith(repo)
  await service.saveConnection(payload(), ACTOR)
  await service.testConnection(ACTOR)

  repo.armLoad(() =>
    service.saveConnection(
      payload({ base_url: 'https://otro.example.com', api_key: undefined }),
      ACTOR
    )
  )
  const activated = await service.setActive(true, ACTOR)
  assert.equal(activated.ok, false)
  assert.equal(activated.status, 409)
  assert.equal(activated.code, 'ODOO_TEST_REQUIRED')
  assert.equal(activated.message, 'Prueba la conexión antes de activarla')
  const stored = await repo.load()
  assert.equal(stored.is_active, false)
  assert.equal(stored.last_test_ok, null)
  assert.equal(stored.base_url, 'https://otro.example.com')
})

test('a Date expiry uses the local calendar day', async () => {
  const repo = createRacingRepo()
  await repo.save({
    base_url: 'https://odoo.example.com',
    database_name: 'odoo_preprod',
    login: 'tech',
    api_key_encrypted: 'token-cifrado',
    api_key_expires_at: new Date(2027, 0, 15),
    is_active: false,
    updated_at: NOW,
    updated_by: null,
    created_at: NOW
  })
  const service = serviceWith(repo)
  const view = await service.getConnection()
  assert.equal(view.data.api_key_expires_at, '2027-01-15')
})

test('the repository update keeps activity out of an expiry-only merge', async () => {
  const { knex, calls } = createKnexDouble([{ id: 'odoo-1' }])
  const repo = createOdooConnectionRepository({ db: knex })
  await repo.save({
    base_url: 'https://odoo.example.com',
    database_name: 'odoo_preprod',
    login: 'tech',
    api_key_encrypted: 'token',
    api_key_expires_at: '2027-06-01',
    updated_at: NOW,
    updated_by: ACTOR,
    created_at: NOW
  })
  const merge = calls[0].merge
  assert.equal(Object.prototype.hasOwnProperty.call(merge, 'is_active'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(merge, 'last_test_at'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(merge, 'last_test_ok'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(merge, 'last_test_message'), false)
  assert.equal(merge.api_key_expires_at, '2027-06-01')
  assert.equal(calls[0].insert.is_active, false)
})

test('the repository update clears activity when the save says so', async () => {
  const { knex, calls } = createKnexDouble([{ id: 'odoo-1' }])
  const repo = createOdooConnectionRepository({ db: knex })
  await repo.save({
    base_url: 'https://otro.example.com',
    database_name: 'odoo_preprod',
    login: 'tech',
    api_key_encrypted: 'token',
    api_key_expires_at: '2026-12-31',
    is_active: false,
    last_test_at: null,
    last_test_ok: null,
    last_test_message: null,
    updated_at: NOW,
    updated_by: ACTOR,
    created_at: NOW
  })
  assert.equal(calls[0].merge.is_active, false)
  assert.equal(calls[0].merge.last_test_ok, null)
  assert.equal(calls[0].merge.last_test_at, null)
  assert.equal(calls[0].merge.last_test_message, null)
})

test('saveTestResult updates only the credentials that were tested', async () => {
  const missed = createKnexDouble([])
  const repo = createOdooConnectionRepository({ db: missed.knex })
  const expected = {
    base_url: 'https://odoo.example.com',
    database_name: 'odoo_preprod',
    login: 'tech',
    api_key_encrypted: 'token'
  }
  const missedRow = await repo.saveTestResult(
    {
      last_test_at: NOW,
      last_test_ok: false,
      last_test_message: 'El usuario no existe en Odoo',
      updated_at: NOW,
      updated_by: ACTOR
    },
    expected
  )
  assert.equal(missedRow, null)
  assert.deepEqual(missed.calls[0].wheres, [{ singleton: true, ...expected }])
  assert.equal(missed.calls[0].update.last_test_ok, false)

  const skipped = createKnexDouble([])
  const quiet = createOdooConnectionRepository({ db: skipped.knex })
  assert.equal(await quiet.saveTestResult({ last_test_ok: true }, null), null)
  assert.equal(skipped.calls.length, 0)
})

test('setActive(true) updates only a row whose last test succeeded', async () => {
  const blocked = createKnexDouble([])
  const repo = createOdooConnectionRepository({ db: blocked.knex })
  const saved = await repo.setActive({
    is_active: true,
    updated_at: NOW,
    updated_by: ACTOR
  })
  assert.equal(saved, null)
  assert.deepEqual(blocked.calls[0].wheres, [{ singleton: true, last_test_ok: true }])
  assert.equal(blocked.calls[0].update.is_active, true)

  const off = createKnexDouble([{ is_active: false }])
  const closing = createOdooConnectionRepository({ db: off.knex })
  const deactivated = await closing.setActive({
    is_active: false,
    updated_at: NOW,
    updated_by: ACTOR
  })
  assert.equal(deactivated.is_active, false)
  assert.deepEqual(off.calls[0].wheres, [{ singleton: true }])
})
