const test = require('node:test')
const assert = require('node:assert/strict')

const migration = require('../migrations/202612150003_purchase_order_document_type')

function createKnexDouble() {
  const events = []

  function tableBuilder(tableName) {
    const columnChain = (spec) => {
      const chain = {
        nullable() {
          spec.nullable = true
          return chain
        },
        notNullable() {
          spec.nullable = false
          return chain
        },
        defaultTo(value) {
          spec.defaultTo = value
          return chain
        }
      }
      return chain
    }
    const add = (type) => (name, length) => {
      const spec = { name, type, length, nullable: true }
      events.push({ kind: 'add', table: tableName, ...spec, spec })
      return columnChain(spec)
    }
    return {
      integer: add('integer'),
      text: add('text'),
      string: add('varchar'),
      jsonb: add('jsonb'),
      dropColumn(name) {
        events.push({ kind: 'drop', table: tableName, name })
      }
    }
  }

  const knex = {
    raw(sql, bindings) {
      if (/^\s*'\[\]'::jsonb\s*$/.test(sql)) return { sql }
      events.push({ kind: 'raw', sql: sql.replace(/\s+/g, ' ').trim(), bindings })
      return Promise.resolve()
    },
    schema: {
      async alterTable(name, builderFn) {
        builderFn(tableBuilder(name))
      }
    }
  }
  return { knex, events }
}

const COMPANY = 'purchase_order_company_setting'
const RULE = 'purchase_order_template_rule'

function indexOf(events, predicate) {
  return events.findIndex(predicate)
}

test('up agrega las columnas nuevas, copia el primer impuesto y después elimina las listas', async () => {
  const { knex, events } = createKnexDouble()
  await migration.up(knex)

  const added = events.filter((e) => e.kind === 'add').map((e) => `${e.table}.${e.name}:${e.type}`)
  assert.deepEqual(added, [
    `${COMPANY}.tax_invoice_id:integer`,
    `${COMPANY}.tax_invoice_name:text`,
    `${COMPANY}.tax_fee_id:integer`,
    `${COMPANY}.tax_fee_name:text`,
    `${RULE}.document_type:varchar`
  ])
  assert.equal(events.find((e) => e.name === 'document_type').length, 24)
  for (const e of events.filter((x) => x.kind === 'add')) assert.equal(e.spec.nullable, true)

  const copy = events.find((e) => e.kind === 'raw' && /^UPDATE purchase_order_company_setting/.test(e.sql))
  assert.ok(copy)
  assert.match(copy.sql, /tax_invoice_id = \(tax_ids_empresa -> 0 ->> 'id'\)::integer/)
  assert.match(copy.sql, /tax_invoice_name = tax_ids_empresa -> 0 ->> 'name'/)
  assert.match(copy.sql, /tax_fee_id = \(tax_ids_natural -> 0 ->> 'id'\)::integer/)
  assert.match(copy.sql, /tax_fee_name = tax_ids_natural -> 0 ->> 'name'/)

  const lastAddBeforeCopy = indexOf(events, (e) => e.kind === 'add' && e.name === 'tax_fee_name')
  const copyAt = events.indexOf(copy)
  const dropNatural = indexOf(events, (e) => e.kind === 'drop' && e.name === 'tax_ids_natural')
  const dropEmpresa = indexOf(events, (e) => e.kind === 'drop' && e.name === 'tax_ids_empresa')
  assert.ok(lastAddBeforeCopy < copyAt)
  assert.ok(copyAt < dropNatural)
  assert.ok(copyAt < dropEmpresa)
})

test('up agrega los dos CHECK del tipo de documento', async () => {
  const { knex, events } = createKnexDouble()
  await migration.up(knex)
  const raws = events.filter((e) => e.kind === 'raw').map((e) => e.sql)
  assert.ok(
    raws.some(
      (sql) =>
        sql.includes(`ALTER TABLE ${RULE} ADD CONSTRAINT purchase_order_template_rule_document_type_check`) &&
        sql.includes("CHECK (document_type IS NULL OR document_type IN ('factura', 'boleta_honorarios'))")
    )
  )
  assert.ok(
    raws.some(
      (sql) =>
        sql.includes('purchase_order_template_rule_none_without_document_check') &&
        sql.includes("CHECK (NOT (amount_source = 'none' AND document_type IS NOT NULL))")
    )
  )
})

test('con las tablas vacías la copia no falla: una lista vacía da null con el operador ->', async () => {
  const { knex, events } = createKnexDouble()
  await migration.up(knex)
  const copy = events.find((e) => e.kind === 'raw' && /^UPDATE/.test(e.sql))
  // `'[]'::jsonb -> 0` es NULL en Postgres, así que no hay valores ni casos especiales que cubrir.
  assert.doesNotMatch(copy.sql, /WHERE/)
  assert.equal(copy.bindings, undefined)
})

test('down quita los CHECK y la columna, recrea las listas, las rellena y quita lo nuevo', async () => {
  const { knex, events } = createKnexDouble()
  await migration.down(knex)

  const raws = events.filter((e) => e.kind === 'raw')
  assert.ok(raws.some((e) => /DROP CONSTRAINT IF EXISTS purchase_order_template_rule_none_without_document_check/.test(e.sql)))
  assert.ok(raws.some((e) => /DROP CONSTRAINT IF EXISTS purchase_order_template_rule_document_type_check/.test(e.sql)))
  assert.ok(events.some((e) => e.kind === 'drop' && e.table === RULE && e.name === 'document_type'))

  const readded = events.filter((e) => e.kind === 'add').map((e) => `${e.name}:${e.type}:${e.spec.nullable}`)
  assert.deepEqual(readded, ['tax_ids_natural:jsonb:false', 'tax_ids_empresa:jsonb:false'])

  const fill = raws.find((e) => /^UPDATE purchase_order_company_setting/.test(e.sql))
  assert.ok(fill)
  assert.match(fill.sql, /tax_ids_empresa = CASE WHEN tax_invoice_id IS NULL THEN '\[\]'::jsonb/)
  assert.match(fill.sql, /jsonb_build_array\(jsonb_build_object\('id', tax_invoice_id, 'name', tax_invoice_name\)\)/)
  assert.match(fill.sql, /tax_ids_natural = CASE WHEN tax_fee_id IS NULL THEN '\[\]'::jsonb/)
  assert.match(fill.sql, /jsonb_build_array\(jsonb_build_object\('id', tax_fee_id, 'name', tax_fee_name\)\)/)

  const fillAt = events.indexOf(fill)
  const dropNew = events.filter((e) => e.kind === 'drop' && e.table === COMPANY).map((e) => e.name)
  assert.deepEqual(dropNew, ['tax_invoice_id', 'tax_invoice_name', 'tax_fee_id', 'tax_fee_name'])
  for (const name of dropNew) {
    assert.ok(fillAt < indexOf(events, (e) => e.kind === 'drop' && e.name === name))
  }
  assert.ok(indexOf(events, (e) => e.kind === 'add' && e.name === 'tax_ids_natural') < fillAt)
})

test('ninguna instrucción pasa arreglos de JavaScript a columnas jsonb', async () => {
  const { knex, events } = createKnexDouble()
  await migration.up(knex)
  await migration.down(knex)
  for (const e of events.filter((x) => x.kind === 'raw')) {
    assert.equal(Array.isArray(e.bindings), false)
    assert.equal(e.bindings === undefined || typeof e.bindings === 'object', true)
  }
  const jsonbDefaults = events.filter((e) => e.kind === 'add' && e.type === 'jsonb')
  for (const col of jsonbDefaults) assert.equal(Array.isArray(col.spec.defaultTo), false)
})
