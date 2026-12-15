const test = require('node:test')
const assert = require('node:assert/strict')
const { createPurchaseOrderSettingsService } = require('../services/purchaseOrderSettingsService')

const COMPANY_A = '11111111-1111-4111-8111-111111111111'
const COMPANY_B = '22222222-2222-4222-8222-222222222222'
const T_PAGO = '33333333-3333-4333-8333-333333333333'
const T_PRECIO = '44444444-4444-4444-8444-444444444444'
const T_NONE = '55555555-5555-4555-8555-555555555555'
const T_OFF = '66666666-6666-4666-8666-666666666666'
const T_CL = '77777777-7777-4777-8777-777777777777'
const T_MX = '88888888-8888-4888-8888-888888888888'
const T_USD = '99999999-9999-4999-8999-999999999999'
const ACTOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function variable(variableId) {
  return { type: 'variable', attrs: { variableId } }
}

function docWith(variableId) {
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content: [variable(variableId)] }]
  }
}

function createMemoryRepo({ companies = [], templates = [] } = {}) {
  const settings = new Map()
  const rules = new Map()

  return {
    settings,
    rules,
    async listCompanies() {
      return companies.map((company) => ({
        id: company.id,
        business_name: company.business_name,
        setting: settings.has(company.id) ? { ...settings.get(company.id) } : null
      }))
    },
    async listActiveTemplates() {
      return templates
        .filter((template) => template.standard && template.status === 'active')
        .map((template) => ({
          id: template.id,
          code: template.code,
          name: template.name,
          country_code: template.country_code,
          currency_code: template.currency_code,
          supplier_type: template.supplier_type ?? null,
          content_json: template.content_json,
          rule: rules.has(template.id) ? { ...rules.get(template.id) } : null
        }))
    },
    async findCompany(companyId) {
      const company = companies.find((item) => item.id === companyId)
      return company ? { id: company.id } : null
    },
    async findStandardTemplate(templateId) {
      const template = templates.find((item) => item.id === templateId && item.standard)
      if (!template) return null
      return {
        id: template.id,
        country_code: template.country_code,
        currency_code: template.currency_code
      }
    },
    async upsertCompanySetting(row) {
      const existing = settings.get(row.company_id)
      const next = existing
        ? { ...existing, ...row, id: existing.id, created_at: existing.created_at }
        : { id: `setting-${settings.size + 1}`, ...row }
      settings.set(row.company_id, next)
      return { ...next }
    },
    async upsertTemplateRule(row) {
      const existing = rules.get(row.template_id)
      const next = existing
        ? { ...existing, ...row, id: existing.id, created_at: existing.created_at }
        : { id: `rule-${rules.size + 1}`, ...row }
      rules.set(row.template_id, next)
      return { ...next }
    },
    async deleteTemplateRule(templateId) {
      rules.delete(templateId)
    }
  }
}

function createLookup(verify) {
  const calls = []
  return {
    calls,
    async verifyReferences(args) {
      calls.push(args)
      return verify(args)
    }
  }
}

function serviceFor({ companies, templates, verify, times }) {
  const repo = createMemoryRepo({ companies, templates })
  const lookup = createLookup(verify)
  let index = 0
  const service = createPurchaseOrderSettingsService({
    repo,
    lookup,
    now: () => {
      const value = times[Math.min(index, times.length - 1)]
      index += 1
      return value
    }
  })
  return { service, repo, lookup }
}

const companies = [
  { id: COMPANY_A, business_name: 'Comercial Uno' },
  { id: COMPANY_B, business_name: 'Comercial Dos' }
]

function chileTemplate(id, code, content) {
  return {
    id,
    code,
    name: code,
    country_code: 'CL',
    currency_code: 'CLP',
    status: 'active',
    standard: true,
    content_json: content
  }
}

const templates = [
  chileTemplate(T_CL, 'CL-01', docWith('nombre')),
  chileTemplate(T_PAGO, 'CL-PAGO', docWith('pago_dinero_numero')),
  {
    ...chileTemplate(T_PRECIO, 'CL-PRECIO', {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [variable('precio_numero')] }]
            }
          ]
        }
      ]
    })
  },
  chileTemplate(T_NONE, 'CL-NONE', { type: 'doc', content: [] }),
  {
    id: T_OFF,
    code: 'CL-OFF',
    name: 'Inactiva',
    country_code: 'CL',
    currency_code: 'CLP',
    status: 'inactive',
    standard: true,
    content_json: docWith('pago_dinero_numero')
  },
  {
    id: T_MX,
    code: 'MX-01',
    name: 'México',
    country_code: 'MX',
    currency_code: 'CLP',
    status: 'active',
    standard: true,
    content_json: docWith('precio_numero')
  },
  {
    id: T_USD,
    code: 'CL-USD',
    name: 'Dólar',
    country_code: 'CL',
    currency_code: 'USD',
    status: 'active',
    standard: true,
    content_json: docWith('precio_numero')
  }
]

function odooNames() {
  return {
    ok: true,
    data: {
      company: { id: 4, name: 'Incrementa SpA' },
      product: { id: 8, name: 'Servicio de diseño' },
      taxes: [
        { id: 3, name: 'IVA 19%' },
        { id: 7, name: 'Retención honorarios 15,25%' }
      ],
      mailTemplate: { id: 12, name: 'OC estándar' }
    }
  }
}

const FIRST = new Date('2026-06-01T12:00:00.000Z')
const SECOND = new Date('2026-06-02T12:00:00.000Z')

function companyBody(overrides = {}) {
  return {
    odoo_company_id: 4,
    odoo_company_name: 'Nombre enviado por el cliente',
    default_product_id: 8,
    default_product_name: 'Producto enviado por el cliente',
    tax_invoice_id: 3,
    tax_invoice_name: 'Impuesto enviado por el cliente',
    tax_fee_id: 7,
    tax_fee_name: 'Retención enviada por el cliente',
    mail_template_id: 12,
    mail_template_name: 'Correo enviado por el cliente',
    ...overrides
  }
}

test('guarda el nombre de Odoo y al releer es ese, no el del cliente', async () => {
  const { service, lookup } = serviceFor({
    companies,
    templates,
    verify: () => odooNames(),
    times: [FIRST]
  })
  const saved = await service.saveCompanySetting(COMPANY_A, companyBody(), ACTOR)
  assert.equal(saved.ok, true)
  assert.equal(saved.data.odoo_company_name, 'Incrementa SpA')
  assert.equal(saved.data.default_product_name, 'Servicio de diseño')
  assert.equal(saved.data.mail_template_name, 'OC estándar')
  assert.equal(saved.data.tax_invoice_id, 3)
  assert.equal(saved.data.tax_invoice_name, 'IVA 19%')
  assert.equal(saved.data.tax_fee_id, 7)
  assert.equal(saved.data.tax_fee_name, 'Retención honorarios 15,25%')
  assert.equal(lookup.calls.length, 1)
  assert.deepEqual(lookup.calls[0], {
    odooCompanyId: 4,
    productId: 8,
    taxIds: [3, 7],
    mailTemplateId: 12
  })

  const read = await service.getSettings()
  const company = read.data.companies.find((item) => item.company_id === COMPANY_A)
  assert.equal(company.company_name, 'Comercial Uno')
  assert.equal(company.setting.default_product_name, 'Servicio de diseño')
  assert.equal(company.setting.odoo_company_name, 'Incrementa SpA')
})

test('el segundo guardado actualiza la misma fila y conserva created_at', async () => {
  const { service, repo } = serviceFor({
    companies,
    templates,
    verify: () => odooNames(),
    times: [FIRST, SECOND]
  })
  await service.saveCompanySetting(COMPANY_A, companyBody(), ACTOR)
  await service.saveCompanySetting(
    COMPANY_A,
    companyBody({ default_product_id: null, mail_template_id: null, tax_invoice_id: null }),
    ACTOR
  )
  assert.equal(repo.settings.size, 1)
  const row = repo.settings.get(COMPANY_A)
  assert.equal(row.created_at, FIRST)
  assert.equal(row.updated_at, SECOND)
  assert.equal(row.updated_by, ACTOR)
  assert.equal(row.default_product_id, null)
  assert.equal(row.default_product_name, null)
})

test('ids inválidos no llaman al lookup ni escriben', async () => {
  const cases = [
    companyBody({ odoo_company_id: '4' }),
    companyBody({ odoo_company_id: 0 }),
    companyBody({ odoo_company_id: 1.5 }),
    companyBody({ default_product_id: '8' }),
    companyBody({ tax_invoice_id: '3' }),
    companyBody({ tax_fee_id: -2 }),
    companyBody({ mail_template_id: true })
  ]
  for (const body of cases) {
    const { service, repo, lookup } = serviceFor({
      companies,
      templates,
      verify: () => odooNames(),
      times: [FIRST]
    })
    const result = await service.saveCompanySetting(COMPANY_A, body, ACTOR)
    assert.equal(result.ok, false)
    assert.equal(result.status, 400)
    assert.equal(result.code, 'VALIDATION_ERROR')
    assert.equal(result.message, 'Los identificadores de Odoo deben ser enteros positivos')
    assert.equal(lookup.calls.length, 0)
    assert.equal(repo.settings.size, 0)
  }
})

test('una empresa inexistente es 404 y no llama al lookup', async () => {
  const { service, lookup } = serviceFor({
    companies,
    templates,
    verify: () => odooNames(),
    times: [FIRST]
  })
  const result = await service.saveCompanySetting(
    '00000000-0000-4000-8000-000000000000',
    companyBody(),
    ACTOR
  )
  assert.equal(result.status, 404)
  assert.equal(result.code, 'COMPANY_NOT_FOUND')
  assert.equal(result.message, 'La empresa no existe')
  assert.equal(lookup.calls.length, 0)
})

test('producto, impuestos y plantilla de correo son opcionales', async () => {
  const { service, lookup, repo } = serviceFor({
    companies,
    templates,
    verify: () => ({ ok: true, data: { company: { id: 4, name: 'Incrementa SpA' } } }),
    times: [FIRST]
  })
  const result = await service.saveCompanySetting(
    COMPANY_A,
    {
      odoo_company_id: 4
    },
    ACTOR
  )
  assert.equal(result.ok, true)
  assert.equal(result.data.tax_invoice_id, null)
  assert.equal(result.data.tax_invoice_name, null)
  assert.equal(result.data.tax_fee_id, null)
  assert.equal(result.data.tax_fee_name, null)
  assert.equal(result.data.default_product_id, null)
  assert.equal(result.data.mail_template_id, null)
  assert.deepEqual(lookup.calls[0], { odooCompanyId: 4 })
  assert.equal(repo.settings.size, 1)
})

test('los tres orígenes se guardan y un cuarto se rechaza', async () => {
  const { service, repo, lookup } = serviceFor({
    companies,
    templates,
    verify: () => ({ ok: true, data: { product: { id: 9, name: 'Producto de la plantilla' } } }),
    times: [FIRST, SECOND, SECOND, SECOND]
  })
  for (const amount_source of ['precio_numero', 'pago_dinero_numero', 'none']) {
    const saved = await service.saveTemplateRule(T_CL, { amount_source }, ACTOR)
    assert.equal(saved.ok, true)
    assert.equal(saved.data.amount_source, amount_source)
  }
  assert.equal(repo.rules.size, 1)
  assert.equal(lookup.calls.length, 0)

  const rejected = await service.saveTemplateRule(T_CL, { amount_source: 'canje' }, ACTOR)
  assert.equal(rejected.status, 400)
  assert.equal(rejected.code, 'VALIDATION_ERROR')
  assert.equal(rejected.message, 'El origen del monto no es válido')
  assert.equal(repo.rules.size, 1)
  assert.equal(repo.rules.get(T_CL).amount_source, 'none')
  assert.equal(lookup.calls.length, 0)
})

test('el producto de la plantilla guarda el nombre de Odoo', async () => {
  const { service, lookup } = serviceFor({
    companies,
    templates,
    verify: () => ({ ok: true, data: { product: { id: 9, name: 'Producto de la plantilla' } } }),
    times: [FIRST]
  })
  const saved = await service.saveTemplateRule(
    T_CL,
    { amount_source: 'precio_numero', product_id: 9, product_name: 'Nombre del cliente' },
    ACTOR
  )
  assert.equal(saved.ok, true)
  assert.equal(saved.data.product_name, 'Producto de la plantilla')
  assert.deepEqual(lookup.calls, [{ productId: 9 }])
})

test('borrar la regla la deja en null', async () => {
  const { service } = serviceFor({
    companies,
    templates,
    verify: () => odooNames(),
    times: [FIRST]
  })
  await service.saveTemplateRule(T_CL, { amount_source: 'none' }, ACTOR)
  const removed = await service.deleteTemplateRule(T_CL)
  assert.equal(removed.ok, true)
  const read = await service.getSettings()
  const template = read.data.templates.find((item) => item.template_id === T_CL)
  assert.equal(template.rule, null)
})

test('México o USD solo admiten none', async () => {
  for (const templateId of [T_MX, T_USD]) {
    const { service, repo, lookup } = serviceFor({
      companies,
      templates,
      verify: () => odooNames(),
      times: [FIRST]
    })
    const rejected = await service.saveTemplateRule(
      templateId,
      { amount_source: 'precio_numero' },
      ACTOR
    )
    assert.equal(rejected.status, 400)
    assert.equal(rejected.code, 'OC_PLANTILLA_NO_SOPORTADA')
    assert.equal(rejected.message, 'La v1 solo genera OC para plantillas de Chile en CLP')
    assert.equal(repo.rules.size, 0)
    assert.equal(lookup.calls.length, 0)

    const saved = await service.saveTemplateRule(templateId, { amount_source: 'none' }, ACTOR)
    assert.equal(saved.ok, true)
    assert.equal(saved.data.amount_source, 'none')
    assert.equal(repo.rules.size, 1)
  }
})

test('con la integración desactivada no se guarda nada', async () => {
  const { service, repo } = serviceFor({
    companies,
    templates,
    verify: () => ({
      ok: false,
      status: 409,
      code: 'ODOO_NOT_ACTIVE',
      message: 'La integración con Odoo está desactivada'
    }),
    times: [FIRST, SECOND]
  })
  await service.saveCompanySetting(COMPANY_A, companyBody({ default_product_id: null, mail_template_id: null, tax_invoice_id: null, tax_fee_id: null }), ACTOR)
  const again = await service.saveCompanySetting(COMPANY_A, companyBody(), ACTOR)
  assert.equal(again.status, 409)
  assert.equal(again.code, 'ODOO_NOT_ACTIVE')
  assert.equal(repo.settings.size, 0)
})

test('un producto inexistente no escribe', async () => {
  const { service, repo } = serviceFor({
    companies,
    templates,
    verify: () => ({
      ok: false,
      status: 400,
      code: 'ODOO_REFERENCE_NOT_FOUND',
      message: 'No se encontró en Odoo el identificador indicado'
    }),
    times: [FIRST]
  })
  const result = await service.saveCompanySetting(COMPANY_A, companyBody(), ACTOR)
  assert.equal(result.status, 400)
  assert.equal(result.code, 'ODOO_REFERENCE_NOT_FOUND')
  assert.equal(repo.settings.size, 0)

  const rule = await service.saveTemplateRule(
    T_CL,
    { amount_source: 'none', product_id: 9 },
    ACTOR
  )
  assert.equal(rule.status, 400)
  assert.equal(rule.code, 'ODOO_REFERENCE_NOT_FOUND')
  assert.equal(repo.rules.size, 0)
})

test('getSettings junta empresas, plantillas activas y las tres sugerencias sin llamar a Odoo', async () => {
  const { service, repo, lookup } = serviceFor({
    companies,
    templates,
    verify: () => {
      throw new Error('getSettings no debe llamar al lookup')
    },
    times: [FIRST]
  })
  repo.settings.set(COMPANY_A, {
    company_id: COMPANY_A,
    odoo_company_id: 4,
    odoo_company_name: 'Incrementa SpA',
    default_product_id: null,
    default_product_name: null,
    tax_invoice_id: 3,
    tax_invoice_name: 'IVA 19%',
    tax_fee_id: null,
    tax_fee_name: null,
    mail_template_id: null,
    mail_template_name: null,
    updated_at: FIRST,
    updated_by: ACTOR
  })

  const result = await service.getSettings()
  assert.equal(result.ok, true)
  assert.equal(lookup.calls.length, 0)
  assert.deepEqual(
    result.data.companies.map((company) => ({
      company_id: company.company_id,
      company_name: company.company_name,
      hasSetting: company.setting != null
    })),
    [
      { company_id: COMPANY_A, company_name: 'Comercial Uno', hasSetting: true },
      { company_id: COMPANY_B, company_name: 'Comercial Dos', hasSetting: false }
    ]
  )
  assert.equal(result.data.companies[0].setting.odoo_company_name, 'Incrementa SpA')
  assert.equal(result.data.companies[1].setting, null)

  const byId = Object.fromEntries(result.data.templates.map((item) => [item.template_id, item]))
  assert.equal(byId[T_PAGO].suggested_amount_source, 'pago_dinero_numero')
  assert.equal(byId[T_PRECIO].suggested_amount_source, null)
  assert.equal(byId[T_NONE].suggested_amount_source, 'none')
  assert.equal(byId[T_OFF], undefined)
  assert.equal(Object.hasOwn(byId[T_PAGO], 'content_json'), false)
})

test('una plantilla que no es estándar no existe', async () => {
  const { service, lookup } = serviceFor({
    companies,
    templates,
    verify: () => odooNames(),
    times: [FIRST]
  })
  const missing = await service.saveTemplateRule(COMPANY_A, { amount_source: 'none' }, ACTOR)
  assert.equal(missing.status, 404)
  assert.equal(missing.code, 'TEMPLATE_NOT_FOUND')
  assert.equal(missing.message, 'La plantilla no existe')
  const removed = await service.deleteTemplateRule(COMPANY_A)
  assert.equal(removed.status, 404)
  assert.equal(removed.code, 'TEMPLATE_NOT_FOUND')
  assert.equal(lookup.calls.length, 0)
})

test('el impuesto de factura y el de boleta se guardan con el nombre de Odoo y deben ser distintos', async () => {
  const { service, lookup, repo } = serviceFor({
    companies,
    templates,
    verify: () => ({
      ok: true,
      data: {
        company: { id: 4, name: 'Incrementa SpA' },
        taxes: [
          { id: 3, name: 'IVA 19%' },
          { id: 7, name: 'Retención' }
        ]
      }
    }),
    times: [FIRST]
  })
  const saved = await service.saveCompanySetting(
    COMPANY_A,
    companyBody({ default_product_id: null, mail_template_id: null }),
    ACTOR
  )
  assert.equal(saved.ok, true)
  assert.deepEqual(lookup.calls[0].taxIds, [3, 7])
  const row = repo.settings.get(COMPANY_A)
  assert.equal(row.tax_invoice_name, 'IVA 19%')
  assert.equal(row.tax_fee_name, 'Retención')
  assert.equal(Object.hasOwn(row, 'tax_ids_natural'), false)
  assert.equal(Object.hasOwn(row, 'tax_ids_empresa'), false)

  const same = await service.saveCompanySetting(
    COMPANY_B,
    companyBody({ tax_invoice_id: 3, tax_fee_id: 3 }),
    ACTOR
  )
  assert.equal(same.status, 400)
  assert.equal(same.code, 'VALIDATION_ERROR')
  assert.equal(same.message, 'El impuesto para factura y el de boleta deben ser distintos')
  assert.equal(lookup.calls.length, 1)
  assert.equal(repo.settings.has(COMPANY_B), false)
})

test('solo el impuesto de boleta: se verifica solo ese id', async () => {
  const { service, lookup } = serviceFor({
    companies,
    templates,
    verify: () => ({
      ok: true,
      data: { company: { id: 4, name: 'Incrementa SpA' }, taxes: [{ id: 7, name: 'Retención' }] }
    }),
    times: [FIRST]
  })
  const saved = await service.saveCompanySetting(
    COMPANY_A,
    { odoo_company_id: 4, tax_fee_id: 7 },
    ACTOR
  )
  assert.equal(saved.ok, true)
  assert.deepEqual(lookup.calls[0], { odooCompanyId: 4, taxIds: [7] })
  assert.equal(saved.data.tax_invoice_id, null)
  assert.equal(saved.data.tax_fee_name, 'Retención')
})

test('el tipo de documento se guarda con precio o pago en dinero y se ignora con none', async () => {
  const { service, repo } = serviceFor({
    companies,
    templates,
    verify: () => odooNames(),
    times: [FIRST]
  })
  const factura = await service.saveTemplateRule(
    T_CL,
    { amount_source: 'precio_numero', document_type: 'factura' },
    ACTOR
  )
  assert.equal(factura.ok, true)
  assert.equal(factura.data.document_type, 'factura')

  const boleta = await service.saveTemplateRule(
    T_CL,
    { amount_source: 'pago_dinero_numero', document_type: 'boleta_honorarios' },
    ACTOR
  )
  assert.equal(boleta.data.document_type, 'boleta_honorarios')

  const sinTipo = await service.saveTemplateRule(T_CL, { amount_source: 'precio_numero' }, ACTOR)
  assert.equal(sinTipo.ok, true)
  assert.equal(sinTipo.data.document_type, null)

  const none = await service.saveTemplateRule(
    T_CL,
    { amount_source: 'none', document_type: 'factura' },
    ACTOR
  )
  assert.equal(none.ok, true)
  assert.equal(none.data.document_type, null)
  assert.equal(repo.rules.get(T_CL).document_type, null)
})

test('un tipo de documento inválido es 400 y no escribe', async () => {
  const { service, repo } = serviceFor({
    companies,
    templates,
    verify: () => odooNames(),
    times: [FIRST]
  })
  for (const document_type of ['recibo', 'FACTURA', 7, true]) {
    const result = await service.saveTemplateRule(
      T_CL,
      { amount_source: 'precio_numero', document_type },
      ACTOR
    )
    assert.equal(result.status, 400)
    assert.equal(result.code, 'VALIDATION_ERROR')
    assert.equal(result.message, 'El tipo de documento no es válido')
  }
  assert.equal(repo.rules.size, 0)
})

test('getSettings trae estado, faltantes y sugerencia de tipo de documento sin aplicarla', async () => {
  const typed = templates.map((template) => {
    if (template.id === T_PRECIO) return { ...template, supplier_type: 'persona_natural' }
    if (template.id === T_PAGO) return { ...template, supplier_type: 'empresa' }
    return template
  })
  const { service, repo } = serviceFor({
    companies,
    templates: typed,
    verify: () => odooNames(),
    times: [FIRST]
  })
  repo.settings.set(COMPANY_A, {
    company_id: COMPANY_A,
    odoo_company_id: 4,
    odoo_company_name: 'Incrementa SpA',
    default_product_id: 8,
    default_product_name: 'Servicio',
    tax_invoice_id: 3,
    tax_invoice_name: 'IVA 19%',
    tax_fee_id: 7,
    tax_fee_name: 'Retención',
    mail_template_id: null,
    mail_template_name: null,
    updated_at: FIRST,
    updated_by: ACTOR
  })
  await service.saveTemplateRule(T_NONE, { amount_source: 'none' }, ACTOR)

  const result = await service.getSettings()
  const [a, b] = result.data.companies
  assert.equal(a.status, 'configured')
  assert.deepEqual(a.missing, [])
  assert.equal(a.setting.tax_invoice_name, 'IVA 19%')
  assert.equal(b.status, 'pending')
  assert.deepEqual(b.missing, ['odoo_company', 'default_product', 'tax_invoice', 'tax_fee'])

  const byId = Object.fromEntries(result.data.templates.map((item) => [item.template_id, item]))
  assert.equal(byId[T_PRECIO].supplier_type, 'persona_natural')
  assert.equal(byId[T_PRECIO].suggested_document_type, 'boleta_honorarios')
  assert.equal(byId[T_PRECIO].status, 'pending')
  assert.deepEqual(byId[T_PRECIO].missing, ['amount_source', 'document_type'])
  assert.equal(byId[T_PRECIO].rule, null)
  assert.equal(byId[T_PAGO].suggested_document_type, 'factura')
  assert.equal(byId[T_CL].suggested_document_type, null)
  assert.equal(byId[T_NONE].status, 'configured')
  assert.equal(byId[T_NONE].rule.document_type, null)
  assert.equal(byId[T_MX].status, 'out_of_scope')
  assert.equal(byId[T_USD].status, 'out_of_scope')
})
