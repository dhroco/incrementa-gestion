const test = require('node:test')
const assert = require('node:assert/strict')
const request = require('supertest')
const { createApp } = require('../app')
const { attachAbilityWithRules } = require('./testAbilityHelpers')

const SECRET = 'llave-odoo-secreta-8f3c1a'

const view = {
  configured: true,
  base_url: 'https://odoo.example.com',
  database_name: 'odoo_preprod',
  login: 'tech',
  has_api_key: true,
  api_key_expires_at: '2026-12-31',
  key_expires_soon: false,
  is_active: false,
  last_test_at: null,
  last_test_ok: null,
  last_test_message: null,
  encryption_ready: true
}

function authOk(req, _res, next) {
  req.auth = { userId: 'u1', email: 'a@b.cl' }
  next()
}

function walk(value, visit) {
  if (Array.isArray(value)) {
    value.forEach((item) => walk(item, visit))
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      visit(key)
      walk(child, visit)
    }
  }
}

function assertNoSecret(body) {
  walk(body, (key) => {
    assert.notEqual(key, 'api_key')
    assert.notEqual(key, 'api_key_encrypted')
  })
  assert.equal(JSON.stringify(body).includes(SECRET), false)
}

function appWith(rules, service) {
  return createApp({
    requireAuth: authOk,
    attachAbilityMiddleware: attachAbilityWithRules(rules),
    userProfileIdResolver: async () => 'profile-1',
    odooConnectionService: service
  })
}

async function hitAll(app, { withSecret = false } = {}) {
  const putBody = {
    base_url: 'https://odoo.example.com',
    database_name: 'odoo_preprod',
    login: 'tech',
    api_key_expires_at: '2026-12-31'
  }
  if (withSecret) putBody.api_key = SECRET
  return [
    await request(app).get('/api/admin/odoo/connection'),
    await request(app).put('/api/admin/odoo/connection').send(putBody),
    await request(app).post('/api/admin/odoo/connection/test'),
    await request(app).put('/api/admin/odoo/connection/active').send({ active: true })
  ]
}

test('the four routes answer 403 without OdooIntegration', async () => {
  const calls = []
  const service = {
    async getConnection() {
      calls.push('get')
      return { ok: true, data: view }
    },
    async saveConnection() {
      calls.push('save')
      return { ok: true, data: view }
    },
    async testConnection() {
      calls.push('test')
      return { ok: true, data: view }
    },
    async setActive() {
      calls.push('active')
      return { ok: true, data: view }
    }
  }
  const responses = await hitAll(appWith([], service), { withSecret: true })
  for (const res of responses) {
    assert.equal(res.statusCode, 403)
    assertNoSecret(res.body)
  }
  assert.deepEqual(calls, [])
})

test('read allows only GET', async () => {
  const calls = []
  const service = {
    async getConnection() {
      calls.push('get')
      return { ok: true, data: view }
    },
    async saveConnection() {
      calls.push('save')
      return { ok: true, data: view }
    },
    async testConnection() {
      calls.push('test')
      return { ok: true, data: view }
    },
    async setActive() {
      calls.push('active')
      return { ok: true, data: view }
    }
  }
  const [getRes, putRes, testRes, activeRes] = await hitAll(appWith([['read', 'OdooIntegration']], service))
  assert.equal(getRes.statusCode, 200)
  assert.equal(getRes.body.data.has_api_key, true)
  assert.equal(putRes.statusCode, 403)
  assert.equal(testRes.statusCode, 403)
  assert.equal(activeRes.statusCode, 403)
  for (const res of [getRes, putRes, testRes, activeRes]) assertNoSecret(res.body)
  assert.deepEqual(calls, ['get'])
})

test('update allows the three write routes and refuses GET', async () => {
  const calls = []
  const service = {
    async getConnection() {
      calls.push('get')
      return { ok: true, data: view }
    },
    async saveConnection(input, actor) {
      calls.push('save')
      assert.equal(actor, 'profile-1')
      assert.equal(input.api_key, SECRET)
      return { ok: true, data: view }
    },
    async testConnection(actor) {
      calls.push('test')
      assert.equal(actor, 'profile-1')
      return { ok: true, data: { ...view, test: { ok: true, message: 'Conexión correcta' } } }
    },
    async setActive(active, actor) {
      calls.push('active')
      assert.equal(active, true)
      assert.equal(actor, 'profile-1')
      return { ok: true, data: { ...view, is_active: true } }
    }
  }
  const [getRes, putRes, testRes, activeRes] = await hitAll(
    appWith([['update', 'OdooIntegration']], service),
    { withSecret: true }
  )
  assert.equal(getRes.statusCode, 403)
  assert.equal(putRes.statusCode, 200)
  assert.equal(testRes.statusCode, 200)
  assert.equal(activeRes.statusCode, 200)
  assert.equal(putRes.body.data.has_api_key, true)
  for (const res of [getRes, putRes, testRes, activeRes]) assertNoSecret(res.body)
  assert.deepEqual(calls, ['save', 'test', 'active'])
})
