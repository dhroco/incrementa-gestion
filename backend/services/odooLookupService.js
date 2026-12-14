const { OdooError } = require('../lib/odooClient')
const { translateOdooError } = require('../utils/odooErrors')

const REFERENCE_NOT_FOUND = {
  ok: false,
  status: 400,
  code: 'ODOO_REFERENCE_NOT_FOUND',
  message: 'No se encontró en Odoo el identificador indicado'
}

const COMPANY_REQUIRED = {
  ok: false,
  status: 400,
  code: 'VALIDATION_ERROR',
  message: 'Indica la compañía de Odoo'
}

const PASSTHROUGH_CODES = new Set([
  'ODOO_NOT_ACTIVE',
  'ODOO_TIMEOUT',
  'ODOO_UNREACHABLE',
  'ODOO_AUTH',
  'ODOO_NOT_FOUND',
  'ODOO_BAD_RESPONSE'
])

function parsePositiveOdooId(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return null
    return value
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    const parsed = Number(value)
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
  }
  return null
}

function rowsOf(result) {
  return Array.isArray(result) ? result : []
}

function findRow(rows, id) {
  return rowsOf(rows).find((row) => row && row.id === id) || null
}

function createOdooLookupService({ getClient } = {}) {
  async function withClient(run) {
    let client
    try {
      client = await getClient()
    } catch (err) {
      const translated = translateOdooError(err)
      if (translated) return translated
      throw err
    }
    try {
      return await run(client)
    } catch (err) {
      const translated = translateOdooError(err)
      if (translated) return translated
      throw err
    }
  }

  async function searchRead(model, body, mapRow) {
    return withClient(async (client) => {
      const result = await client.call(model, 'search_read', body)
      return { ok: true, data: rowsOf(result).map(mapRow) }
    })
  }

  function listCompanies() {
    return searchRead('res.company', { domain: [], fields: ['name'] }, (row) => ({
      id: row.id,
      name: row.name
    }))
  }

  function listProducts({ odooCompanyId, search } = {}) {
    const companyId = parsePositiveOdooId(odooCompanyId)
    if (companyId == null) return Promise.resolve(COMPANY_REQUIRED)
    const domain = [
      ['purchase_ok', '=', true],
      ['type', '=', 'service'],
      ['company_id', 'in', [false, companyId]]
    ]
    const text = typeof search === 'string' ? search.trim() : ''
    if (text) domain.push(['name', 'ilike', text])
    return searchRead(
      'product.product',
      { domain, fields: ['name'], limit: 50 },
      (row) => ({ id: row.id, name: row.name })
    )
  }

  function listPurchaseTaxes({ odooCompanyId } = {}) {
    const companyId = parsePositiveOdooId(odooCompanyId)
    if (companyId == null) return Promise.resolve(COMPANY_REQUIRED)
    return searchRead(
      'account.tax',
      {
        domain: [
          ['type_tax_use', '=', 'purchase'],
          ['company_id', '=', companyId]
        ],
        fields: ['name', 'amount']
      },
      (row) => ({ id: row.id, name: row.name, amount: row.amount })
    )
  }

  function listMailTemplates() {
    return searchRead(
      'mail.template',
      { domain: [['model', '=', 'purchase.order']], fields: ['name'] },
      (row) => ({ id: row.id, name: row.name })
    )
  }

  async function readOne(client, model, id) {
    const result = await client.call(model, 'read', { ids: [id], fields: ['name'] })
    const row = findRow(result, id)
    if (!row) return null
    return { id: row.id, name: row.name }
  }

  async function verifyReferences({ odooCompanyId, productId, taxIds, mailTemplateId } = {}) {
    let client
    try {
      client = await getClient()
    } catch (err) {
      const translated = translateOdooError(err)
      if (translated) return translated
      throw err
    }

    try {
      const data = {}
      if (odooCompanyId != null) {
        const company = await readOne(client, 'res.company', odooCompanyId)
        if (!company) return REFERENCE_NOT_FOUND
        data.company = company
      }
      if (productId != null) {
        const product = await readOne(client, 'product.product', productId)
        if (!product) return REFERENCE_NOT_FOUND
        data.product = product
      }
      if (Array.isArray(taxIds) && taxIds.length > 0) {
        const result = await client.call('account.tax', 'read', {
          ids: taxIds,
          fields: ['name']
        })
        const taxes = []
        for (const id of taxIds) {
          const row = findRow(result, id)
          if (!row) return REFERENCE_NOT_FOUND
          taxes.push({ id: row.id, name: row.name })
        }
        data.taxes = taxes
      }
      if (mailTemplateId != null) {
        const mailTemplate = await readOne(client, 'mail.template', mailTemplateId)
        if (!mailTemplate) return REFERENCE_NOT_FOUND
        data.mailTemplate = mailTemplate
      }
      return { ok: true, data }
    } catch (err) {
      if (err instanceof OdooError && !PASSTHROUGH_CODES.has(err.code)) {
        return REFERENCE_NOT_FOUND
      }
      const translated = translateOdooError(err)
      if (translated) return translated
      throw err
    }
  }

  return {
    listCompanies,
    listProducts,
    listPurchaseTaxes,
    listMailTemplates,
    verifyReferences
  }
}

module.exports = { createOdooLookupService }
