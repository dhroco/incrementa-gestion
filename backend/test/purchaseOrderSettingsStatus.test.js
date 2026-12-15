const test = require('node:test')
const assert = require('node:assert/strict')
const {
  companyStatus,
  templateStatus,
  suggestDocumentType
} = require('../utils/purchaseOrderSettingsStatus')

const FULL_SETTING = {
  odoo_company_id: 4,
  default_product_id: 8,
  tax_invoice_id: 3,
  tax_fee_id: 7,
  mail_template_id: null
}

const CHILE = { country_code: 'CL', currency_code: 'CLP' }

test('empresa sin parámetros: pendiente y falta todo', () => {
  for (const setting of [null, undefined]) {
    assert.deepEqual(companyStatus(setting), {
      status: 'pending',
      missing: ['odoo_company', 'default_product', 'tax_invoice', 'tax_fee']
    })
  }
})

test('empresa completa está configurada aunque no tenga plantilla de correo', () => {
  assert.deepEqual(companyStatus(FULL_SETTING), { status: 'configured', missing: [] })
  assert.deepEqual(companyStatus({ ...FULL_SETTING, mail_template_id: 12 }), {
    status: 'configured',
    missing: []
  })
})

test('a la empresa le faltan, uno a uno, producto, impuesto de factura o impuesto de boleta', () => {
  assert.deepEqual(companyStatus({ ...FULL_SETTING, default_product_id: null }), {
    status: 'pending',
    missing: ['default_product']
  })
  assert.deepEqual(companyStatus({ ...FULL_SETTING, tax_invoice_id: null }), {
    status: 'pending',
    missing: ['tax_invoice']
  })
  assert.deepEqual(companyStatus({ ...FULL_SETTING, tax_fee_id: null }), {
    status: 'pending',
    missing: ['tax_fee']
  })
  assert.deepEqual(
    companyStatus({ ...FULL_SETTING, tax_invoice_id: null, tax_fee_id: null }).missing,
    ['tax_invoice', 'tax_fee']
  )
})

test('plantilla de Chile en CLP sin regla: pendiente, faltan monto y tipo', () => {
  assert.deepEqual(templateStatus(CHILE, null), {
    status: 'pending',
    missing: ['amount_source', 'document_type']
  })
})

test('precio o pago en dinero sin tipo de documento: pendiente; con tipo: configurada', () => {
  for (const amount_source of ['precio_numero', 'pago_dinero_numero']) {
    assert.deepEqual(templateStatus(CHILE, { amount_source, document_type: null }), {
      status: 'pending',
      missing: ['document_type']
    })
    for (const document_type of ['factura', 'boleta_honorarios']) {
      assert.deepEqual(templateStatus(CHILE, { amount_source, document_type }), {
        status: 'configured',
        missing: []
      })
    }
  }
})

test('un tipo de documento desconocido no cuenta', () => {
  assert.deepEqual(
    templateStatus(CHILE, { amount_source: 'precio_numero', document_type: 'recibo' }),
    { status: 'pending', missing: ['document_type'] }
  )
})

test('«no genera OC» queda configurada sin tipo de documento', () => {
  assert.deepEqual(templateStatus(CHILE, { amount_source: 'none', document_type: null }), {
    status: 'configured',
    missing: []
  })
})

test('México o USD quedan fuera de la v1 aunque tengan regla', () => {
  const outside = [
    { country_code: 'MX', currency_code: 'USD' },
    { country_code: 'MX', currency_code: 'CLP' },
    { country_code: 'CL', currency_code: 'USD' },
    { country_code: null, currency_code: 'CLP' }
  ]
  for (const template of outside) {
    assert.deepEqual(templateStatus(template, null), { status: 'out_of_scope', missing: [] })
    assert.deepEqual(
      templateStatus(template, { amount_source: 'none', document_type: null }),
      { status: 'out_of_scope', missing: [] }
    )
  }
})

test('la sugerencia de tipo de documento sale del tipo de proveedor de la plantilla', () => {
  assert.equal(suggestDocumentType('empresa'), 'factura')
  assert.equal(suggestDocumentType('persona_natural'), 'boleta_honorarios')
  assert.equal(suggestDocumentType(null), null)
  assert.equal(suggestDocumentType('otro'), null)
})
