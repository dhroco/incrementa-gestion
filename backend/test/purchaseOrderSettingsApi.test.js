const test = require('node:test')
const assert = require('node:assert/strict')
const request = require('supertest')
const { createApp } = require('../app')
const { attachAbilityWithRules } = require('./testAbilityHelpers')

const COMPANY_ID = '11111111-1111-4111-8111-111111111111'
const TEMPLATE_ID = '22222222-2222-4222-8222-222222222222'

function authOk(req, _res, next) {
  req.auth = { userId: 'u1', email: 'a@b.cl' }
  next()
}

function createFakes() {
  const calls = []
  const lookup = {
    async listCompanies() {
      calls.push('companies')
      return { ok: true, data: [] }
    },
    async listProducts() {
      calls.push('products')
      return { ok: true, data: [] }
    },
    async listPurchaseTaxes() {
      calls.push('taxes')
      return { ok: true, data: [] }
    },
    async listMailTemplates() {
      calls.push('mail')
      return { ok: true, data: [] }
    }
  }
  const settings = {
    async getSettings() {
      calls.push('settings')
      return { ok: true, data: { companies: [], templates: [] } }
    },
    async saveCompanySetting(_id, _body, actor) {
      calls.push('save-company')
      assert.equal(actor, 'profile-1')
      return { ok: true, data: { odoo_company_id: 4 } }
    },
    async saveTemplateRule(_id, _body, actor) {
      calls.push('save-template')
      assert.equal(actor, 'profile-1')
      return { ok: true, data: { amount_source: 'none' } }
    },
    async deleteTemplateRule() {
      calls.push('delete-template')
      return { ok: true, data: null }
    }
  }
  return { lookup, settings, calls }
}

function appWith(rules, fakes) {
  return createApp({
    requireAuth: authOk,
    attachAbilityMiddleware: attachAbilityWithRules(rules),
    userProfileIdResolver: async () => 'profile-1',
    odooLookupService: fakes.lookup,
    purchaseOrderSettingsService: fakes.settings
  })
}

async function hitAll(app) {
  return [
    await request(app).get('/api/admin/odoo/options/companies'),
    await request(app).get('/api/admin/odoo/options/products').query({ odooCompanyId: 4 }),
    await request(app).get('/api/admin/odoo/options/taxes').query({ odooCompanyId: 4 }),
    await request(app).get('/api/admin/odoo/options/mail-templates'),
    await request(app).get('/api/admin/odoo/purchase-settings'),
    await request(app).put(`/api/admin/odoo/purchase-settings/companies/${COMPANY_ID}`).send({}),
    await request(app).put(`/api/admin/odoo/purchase-settings/templates/${TEMPLATE_ID}`).send({}),
    await request(app).delete(`/api/admin/odoo/purchase-settings/templates/${TEMPLATE_ID}`)
  ]
}

test('sin permiso las ocho rutas responden 403', async () => {
  const fakes = createFakes()
  const responses = await hitAll(appWith([], fakes))
  for (const res of responses) assert.equal(res.statusCode, 403)
  assert.deepEqual(fakes.calls, [])
})

test('con read responden los cinco GET y las escrituras quedan en 403', async () => {
  const fakes = createFakes()
  const responses = await hitAll(appWith([['read', 'OdooIntegration']], fakes))
  for (const res of responses.slice(0, 5)) {
    assert.equal(res.statusCode, 200)
    assert.ok(res.body.data)
    assert.ok(res.body.meta)
  }
  for (const res of responses.slice(5)) assert.equal(res.statusCode, 403)
  assert.deepEqual(fakes.calls, ['companies', 'products', 'taxes', 'mail', 'settings'])
})

test('con solo update responden las tres escrituras y los GET quedan en 403', async () => {
  const fakes = createFakes()
  const responses = await hitAll(appWith([['update', 'OdooIntegration']], fakes))
  for (const res of responses.slice(0, 5)) assert.equal(res.statusCode, 403)
  for (const res of responses.slice(5)) {
    assert.equal(res.statusCode, 200)
    assert.ok(Object.hasOwn(res.body, 'data'))
    assert.ok(res.body.meta)
  }
  assert.deepEqual(fakes.calls, ['save-company', 'save-template', 'delete-template'])
})
