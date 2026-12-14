const test = require('node:test')
const assert = require('node:assert/strict')
const request = require('supertest')
const { createApp } = require('../app')
const { attachAbilityWithRules } = require('./testAbilityHelpers')

function authOk(req, _res, next) {
  req.auth = { userId: 'u1', email: 'a@b.cl' }
  next()
}

function makeApp(supplierService) {
  return createApp({
    requireAuth: authOk,
    attachAbilityMiddleware: attachAbilityWithRules([
      ['create', 'Supplier'],
      ['update', 'Supplier']
    ]),
    userProfileIdResolver: async () => 'profile-1',
    supplierService
  })
}

function service({ owner = null } = {}) {
  const seen = { find: [], create: 0, update: 0 }
  return {
    seen,
    findEmailOwner: async (email, opts) => {
      seen.find.push({ email, opts })
      return owner
    },
    createSupplier: async () => {
      seen.create += 1
      return { ok: true, data: { id: 's-new' } }
    },
    updateSupplier: async () => {
      seen.update += 1
      return { ok: true, data: { id: 's1' } }
    }
  }
}

const OWNER = { id: 'otro', name: 'Simón Hermosilla' }

test('POST /api/suppliers con el correo de otro proveedor: 409 y no crea', async () => {
  const s = service({ owner: OWNER })
  const res = await request(makeApp(s)).post('/api/suppliers').send({ email: 'simon@x.cl' })
  assert.equal(res.statusCode, 409)
  assert.equal(res.body?.error?.code ?? res.body?.code, 'EMAIL_IN_USE')
  assert.ok(JSON.stringify(res.body).includes('Simón Hermosilla'))
  assert.equal(s.seen.create, 0)
})

test('POST /api/suppliers con correo libre crea', async () => {
  const s = service()
  const res = await request(makeApp(s)).post('/api/suppliers').send({ email: 'libre@x.cl' })
  assert.equal(res.statusCode, 201)
  assert.equal(s.seen.create, 1)
})

test('POST con allow_shared_email: true crea aunque el correo sea de otro', async () => {
  const s = service({ owner: OWNER })
  const res = await request(makeApp(s))
    .post('/api/suppliers')
    .send({ email: 'simon@x.cl', allow_shared_email: true })
  assert.equal(res.statusCode, 201)
  assert.equal(s.seen.create, 1)
  assert.equal(s.seen.find.length, 0)
})

test('PUT /api/suppliers/:id con el correo de otro: 409, no actualiza y excluye al propio', async () => {
  const s = service({ owner: OWNER })
  const res = await request(makeApp(s)).put('/api/suppliers/s1').send({ email: 'simon@x.cl' })
  assert.equal(res.statusCode, 409)
  assert.equal(s.seen.update, 0)
  assert.deepEqual(s.seen.find[0].opts, { excludeId: 's1' })
})

test('PUT sin correo no consulta y actualiza', async () => {
  const s = service({ owner: OWNER })
  const res = await request(makeApp(s)).put('/api/suppliers/s1').send({ phone: '+56911112222' })
  assert.equal(res.statusCode, 200)
  assert.equal(s.seen.update, 1)
  assert.equal(s.seen.find.length, 0)
})
