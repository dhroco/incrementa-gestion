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

function assertJsonArray(value, expected) {
  assert.equal(typeof value, 'string')
  const parsed = JSON.parse(value)
  assert.equal(Array.isArray(parsed), true)
  assert.deepEqual(parsed, expected)
}

test('los impuestos se escriben como JSON y el merge no toca created_at', async () => {
  const { knex, calls } = createKnexDouble()
  const repo = createPurchaseOrderSettingsRepository({ db: knex })
  const empty = []
  const natural = [{ id: 1, name: 'IVA' }]
  const empresa = [{ id: 2, name: 'Exento' }]

  await repo.upsertCompanySetting({
    company_id: COMPANY_ID,
    odoo_company_id: 4,
    odoo_company_name: 'Incrementa SpA',
    tax_ids_natural: empty,
    tax_ids_empresa: empty,
    created_at: CREATED,
    updated_at: CREATED,
    updated_by: ACTOR
  })
  await repo.upsertCompanySetting({
    company_id: COMPANY_ID,
    odoo_company_id: 4,
    odoo_company_name: 'Incrementa SpA',
    tax_ids_natural: natural,
    tax_ids_empresa: empresa,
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

  const [emptyCall, filledCall, ruleCall] = calls
  assert.equal(emptyCall.table, 'purchase_order_company_setting')
  assertJsonArray(emptyCall.insert.tax_ids_natural, [])
  assertJsonArray(emptyCall.insert.tax_ids_empresa, [])
  assertJsonArray(emptyCall.merge.tax_ids_natural, [])
  assertJsonArray(emptyCall.merge.tax_ids_empresa, [])
  assert.equal(Object.hasOwn(emptyCall.merge, 'created_at'), false)

  assertJsonArray(filledCall.insert.tax_ids_natural, natural)
  assertJsonArray(filledCall.insert.tax_ids_empresa, empresa)
  assertJsonArray(filledCall.merge.tax_ids_natural, natural)
  assertJsonArray(filledCall.merge.tax_ids_empresa, empresa)
  assert.equal(Object.hasOwn(filledCall.merge, 'created_at'), false)

  assert.equal(ruleCall.table, 'purchase_order_template_rule')
  assert.equal(Object.hasOwn(ruleCall.merge, 'created_at'), false)
})
