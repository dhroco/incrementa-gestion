const test = require('node:test')
const assert = require('node:assert/strict')
const { createPurchaseOrderSettingsRepository } = require('../services/purchaseOrderSettingsRepository')

const COMPANY_ID = '11111111-1111-4111-8111-111111111111'
const TEMPLATE_ID = '33333333-3333-4333-8333-333333333333'
const ACTOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CREATED = new Date('2026-06-01T12:00:00.000Z')
const UPDATED = new Date('2026-06-02T12:00:00.000Z')

function createKnexDouble() {
  const calls = []

  function knex(table) {
    const call = { table, insert: null, merge: null }
    calls.push(call)
    const chain = {
      insert(row) {
        call.insert = row
        return chain
      },
      onConflict() {
        return chain
      },
      merge(row) {
        call.merge = row
        return chain
      },
      returning() {
        return Promise.resolve([{ id: 'saved' }])
      }
    }
    return chain
  }

  return { knex, calls }
}

test('el upsert de empresa escribe los impuestos de factura y boleta, sin listas jsonb, y el merge no toca created_at', async () => {
  const { knex, calls } = createKnexDouble()
  const repo = createPurchaseOrderSettingsRepository({ db: knex })

  await repo.upsertCompanySetting({
    company_id: COMPANY_ID,
    odoo_company_id: 4,
    odoo_company_name: 'Incrementa SpA',
    created_at: CREATED,
    updated_at: CREATED,
    updated_by: ACTOR
  })
  await repo.upsertCompanySetting({
    company_id: COMPANY_ID,
    odoo_company_id: 4,
    odoo_company_name: 'Incrementa SpA',
    tax_invoice_id: 1,
    tax_invoice_name: 'IVA 19%',
    tax_fee_id: 2,
    tax_fee_name: 'Retención 15,25%',
    created_at: CREATED,
    updated_at: UPDATED,
    updated_by: ACTOR
  })

  const [emptyCall, filledCall] = calls
  assert.equal(emptyCall.table, 'purchase_order_company_setting')
  for (const key of ['tax_invoice_id', 'tax_invoice_name', 'tax_fee_id', 'tax_fee_name']) {
    assert.equal(emptyCall.insert[key], null)
    assert.equal(emptyCall.merge[key], null)
  }
  assert.equal(filledCall.insert.tax_invoice_id, 1)
  assert.equal(filledCall.merge.tax_fee_name, 'Retención 15,25%')
  for (const call of calls) {
    assert.equal(Object.hasOwn(call.insert, 'tax_ids_natural'), false)
    assert.equal(Object.hasOwn(call.insert, 'tax_ids_empresa'), false)
    assert.equal(Object.hasOwn(call.merge, 'created_at'), false)
  }
})

test('el upsert de regla guarda el tipo de documento y el merge no toca created_at', async () => {
  const { knex, calls } = createKnexDouble()
  const repo = createPurchaseOrderSettingsRepository({ db: knex })

  await repo.upsertTemplateRule({
    template_id: TEMPLATE_ID,
    amount_source: 'precio_numero',
    document_type: 'boleta_honorarios',
    created_at: CREATED,
    updated_at: UPDATED,
    updated_by: ACTOR
  })
  await repo.upsertTemplateRule({
    template_id: TEMPLATE_ID,
    amount_source: 'none',
    created_at: CREATED,
    updated_at: UPDATED,
    updated_by: ACTOR
  })

  const [typedCall, noneCall] = calls
  assert.equal(typedCall.table, 'purchase_order_template_rule')
  assert.equal(typedCall.insert.document_type, 'boleta_honorarios')
  assert.equal(typedCall.merge.document_type, 'boleta_honorarios')
  assert.equal(noneCall.insert.document_type, null)
  assert.equal(noneCall.merge.document_type, null)
  assert.equal(Object.hasOwn(typedCall.merge, 'created_at'), false)
})
