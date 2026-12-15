const test = require('node:test')
const assert = require('node:assert/strict')
const { OdooError } = require('../lib/odooClient')
const { createOdooLookupService } = require('../services/odooLookupService')

function createHarness(callImpl) {
  const calls = []
  let getClientCalls = 0
  const service = createOdooLookupService({
    async getClient() {
      getClientCalls += 1
      return {
        async call(model, method, body) {
          calls.push({ model, method, body })
          if (callImpl) return callImpl({ model, method, body })
          return []
        }
      }
    }
  })
  return { service, calls, getClientCalls: () => getClientCalls }
}

function assertOdooResponse(result, { status, code, message }) {
  assert.equal(result.ok, false)
  assert.equal(result.status, status)
  assert.equal(result.code, code)
  if (message !== undefined) assert.equal(result.message, message)
  assert.equal(Object.hasOwn(result, 'debug'), false)
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok', 'status'])
}

test('listProducts usa el domain de compra, el booleano false y el ilike recortado', async () => {
  const { service, calls, getClientCalls } = createHarness(async () => [{ id: 9, name: 'Diseño' }])
  const result = await service.listProducts({ odooCompanyId: 7, search: '  diseño ' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.data, [{ id: 9, name: 'Diseño' }])
  assert.equal(getClientCalls(), 1)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], {
    model: 'product.product',
    method: 'search_read',
    body: {
      domain: [
        ['purchase_ok', '=', true],
        ['type', '=', 'service'],
        ['company_id', 'in', [false, 7]],
        ['name', 'ilike', 'diseño']
      ],
      fields: ['name'],
      limit: 50
    }
  })
  assert.equal(calls[0].body.domain[2][2][0], false)
  assert.equal(typeof calls[0].body.domain[2][2][0], 'boolean')
})

test('una búsqueda en blanco no agrega ilike', async () => {
  for (const search of ['   ', '', undefined]) {
    const { service, calls } = createHarness()
    const result = await service.listProducts({ odooCompanyId: '4', search })
    assert.equal(result.ok, true)
    assert.deepEqual(calls[0].body.domain, [
      ['purchase_ok', '=', true],
      ['type', '=', 'service'],
      ['company_id', 'in', [false, 4]]
    ])
    assert.equal(
      calls[0].body.domain.some((clause) => clause[1] === 'ilike'),
      false
    )
  }
})

test('compañías, impuestos de compra y plantillas de correo', async () => {
  const { service, calls } = createHarness(async ({ model }) => {
    if (model === 'account.tax') return [{ id: 3, name: 'IVA', amount: 19 }]
    if (model === 'mail.template') return [{ id: 12, name: 'OC' }]
    return [{ id: 1, name: 'Incrementa' }]
  })

  const companies = await service.listCompanies()
  const taxes = await service.listPurchaseTaxes({ odooCompanyId: 4 })
  const mail = await service.listMailTemplates()

  assert.deepEqual(companies.data, [{ id: 1, name: 'Incrementa' }])
  assert.deepEqual(taxes.data, [{ id: 3, name: 'IVA', amount: 19 }])
  assert.equal(typeof taxes.data[0].amount, 'number')
  assert.deepEqual(mail.data, [{ id: 12, name: 'OC' }])
  assert.deepEqual(calls[0], {
    model: 'res.company',
    method: 'search_read',
    body: { domain: [], fields: ['name'] }
  })
  assert.deepEqual(calls[1], {
    model: 'account.tax',
    method: 'search_read',
    body: {
      domain: [
        ['type_tax_use', '=', 'purchase'],
        ['company_id', '=', 4]
      ],
      fields: ['name', 'amount']
    }
  })
  assert.deepEqual(calls[2], {
    model: 'mail.template',
    method: 'search_read',
    body: { domain: [['model', '=', 'purchase.order']], fields: ['name'] }
  })
  assert.ok(calls.every((call) => call.method === 'search_read' || call.method === 'read'))
})

test('odooCompanyId inválido no llama a getClient', async () => {
  for (const odooCompanyId of [0, -1, 1.5, 'abc']) {
    for (const method of ['listProducts', 'listPurchaseTaxes']) {
      const { service, calls, getClientCalls } = createHarness()
      const result = await service[method]({ odooCompanyId })
      assertOdooResponse(result, {
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Indica la compañía de Odoo'
      })
      assert.equal(getClientCalls(), 0)
      assert.equal(calls.length, 0)
    }
  }
})

test('ODOO_NOT_ACTIVE es 409 y un error de red es 502', async () => {
  const inactive = createOdooLookupService({
    async getClient() {
      throw new OdooError('La integración con Odoo está desactivada', { code: 'ODOO_NOT_ACTIVE' })
    }
  })
  assertOdooResponse(await inactive.listCompanies(), {
    status: 409,
    code: 'ODOO_NOT_ACTIVE',
    message: 'La integración con Odoo está desactivada'
  })

  const unreachable = createOdooLookupService({
    async getClient() {
      return {
        async call() {
          throw new OdooError('No se pudo conectar con Odoo', { code: 'ODOO_UNREACHABLE' })
        }
      }
    }
  })
  assertOdooResponse(await unreachable.listMailTemplates(), {
    status: 502,
    code: 'ODOO_UNREACHABLE',
    message: 'No se pudo conectar con Odoo'
  })
})

test('verifyReferences devuelve los nombres de Odoo en el orden pedido', async () => {
  const { service, calls } = createHarness(async ({ model, body }) => {
    const names = {
      'res.company': { 4: 'Incrementa SpA' },
      'product.product': { 8: 'Servicio de diseño' },
      'account.tax': { 11: 'IVA', 22: 'Retención' },
      'mail.template': { 12: 'OC estándar' }
    }
    return body.ids.map((id) => ({ id, name: names[model][id] })).reverse()
  })

  const result = await service.verifyReferences({
    odooCompanyId: 4,
    productId: 8,
    taxIds: [11, 22],
    mailTemplateId: 12
  })

  assert.equal(result.ok, true)
  assert.equal(result.data.company.name, 'Incrementa SpA')
  assert.equal(result.data.product.name, 'Servicio de diseño')
  assert.deepEqual(result.data.taxes, [
    { id: 11, name: 'IVA' },
    { id: 22, name: 'Retención' }
  ])
  assert.equal(result.data.mailTemplate.name, 'OC estándar')
  assert.deepEqual(
    calls.map((call) => call.method),
    ['read', 'read', 'read', 'read']
  )
  assert.deepEqual(calls[0], {
    model: 'res.company',
    method: 'read',
    body: { ids: [4], fields: ['name'] }
  })
  assert.deepEqual(calls[1], {
    model: 'product.product',
    method: 'read',
    body: { ids: [8], fields: ['name'] }
  })
  assert.deepEqual(calls[2], {
    model: 'account.tax',
    method: 'read',
    body: { ids: [11, 22], fields: ['name'] }
  })
  assert.deepEqual(calls[3], {
    model: 'mail.template',
    method: 'read',
    body: { ids: [12], fields: ['name'] }
  })
})

test('un id que Odoo no devuelve es ODOO_REFERENCE_NOT_FOUND', async () => {
  const { service } = createHarness(async () => [{ id: 99, name: 'Otra' }])
  const result = await service.verifyReferences({ productId: 8 })
  assertOdooResponse(result, {
    status: 400,
    code: 'ODOO_REFERENCE_NOT_FOUND',
    message: 'No se encontró en Odoo el identificador indicado'
  })
})

test('ODOO_API_ERROR en read es referencia inexistente y la red sigue en 502', async () => {
  const missing = createOdooLookupService({
    async getClient() {
      return {
        async call() {
          throw new OdooError('Odoo rechazó la operación', { code: 'ODOO_API_ERROR' })
        }
      }
    }
  })
  assertOdooResponse(await missing.verifyReferences({ odooCompanyId: 4 }), {
    status: 400,
    code: 'ODOO_REFERENCE_NOT_FOUND',
    message: 'No se encontró en Odoo el identificador indicado'
  })

  const down = createOdooLookupService({
    async getClient() {
      return {
        async call() {
          throw new OdooError('Odoo no respondió a tiempo', { code: 'ODOO_TIMEOUT' })
        }
      }
    }
  })
  assertOdooResponse(await down.verifyReferences({ productId: 8 }), {
    status: 502,
    code: 'ODOO_TIMEOUT',
    message: 'Odoo no respondió a tiempo'
  })

  const inactive = createOdooLookupService({
    async getClient() {
      throw new OdooError('La integración con Odoo está desactivada', { code: 'ODOO_NOT_ACTIVE' })
    }
  })
  assertOdooResponse(await inactive.verifyReferences({ productId: 8 }), {
    status: 409,
    code: 'ODOO_NOT_ACTIVE',
    message: 'La integración con Odoo está desactivada'
  })
})
